import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { AUDIT_EXCLUDED_USERNAMES, FULL_ACCESS_SYSTEM_ADMIN_USERNAMES, isAuditExcludedUsername, isFullAccessSystemAdmin } from "../../server/lib/privileged-system-admins.js";
import { auditedActorVisibilityWhere, createActivityAudit } from "../../server/services/audit.js";

function fixture(username: string | null, failure?: "lookup" | "insert") {
  const lookups: unknown[] = [], inserts: Prisma.ActivityLogUncheckedCreateInput[] = [];
  const client = {
    user: { async findUnique(input: unknown) { lookups.push(input); if (failure === "lookup") throw new Error("lookup unavailable"); return username === null ? null : { username }; } },
    activityLog: { async create({ data }: { data: Prisma.ActivityLogUncheckedCreateInput }) { inserts.push(data); if (failure === "insert") throw new Error("audit insert unavailable"); return { id: randomUUID(), ...data }; } },
  } as unknown as Prisma.TransactionClient;
  return { client, lookups, inserts };
}

test("existing privileged policy uses exact names; audit exclusion never depends on actor role/status", () => {
  assert.equal(AUDIT_EXCLUDED_USERNAMES, FULL_ACCESS_SYSTEM_ADMIN_USERNAMES);
  assert.deepEqual([...AUDIT_EXCLUDED_USERNAMES], ["fyodor.dostoyevski", "bugra.korucu", "volkankara", "sila.cakmak"]);
  for (const username of AUDIT_EXCLUDED_USERNAMES) {
    assert.equal(isAuditExcludedUsername(username), true);
    assert.equal(isFullAccessSystemAdmin(username, "SYSTEM_ADMIN"), true);
    assert.equal(isFullAccessSystemAdmin(username, "USER"), false);
    assert.equal(isAuditExcludedUsername(username.toUpperCase()), false);
    assert.equal(isAuditExcludedUsername(` ${username}`), false);
  }
  for (const username of [null, undefined, "ordinary.admin", "bugra.korucu.other", "fyodor.dostoyevski.other"]) {
    assert.equal(isAuditExcludedUsername(username), false);
    assert.equal(isFullAccessSystemAdmin(username, "SYSTEM_ADMIN"), false);
  }
});

test("canonical transaction actor lookup skips excluded names and creates no activity row", async () => {
  for (const username of AUDIT_EXCLUDED_USERNAMES) {
    const actorId = randomUUID(), { client, lookups, inserts } = fixture(username);
    assert.equal(await createActivityAudit({ userId: actorId, action: "USER_LOGIN", objectType: "session", metadata: { role: "USER", status: "DISABLED" } }, client), null);
    assert.deepEqual(lookups, [{ where: { id: actorId }, select: { username: true } }]);
    assert.equal(inserts.length, 0);
  }
});

test("normal/unknown actors retain complete fields; spoofed metadata and excluded delegation cannot bypass audit", async () => {
  for (const username of ["ordinary.user", "ordinary.admin", null]) {
    const { client, lookups, inserts } = fixture(username), actorId = randomUUID();
    const data = { userId: actorId, action: "DOCUMENT_APPROVED", objectType: "document", objectId: randomUUID(), actorRole: "Kurumsal onay", documentVersion: 2, previousStatus: "APPROVAL_PENDING", nextStatus: "APPROVED", reason: "Preserved reason", onBehalfOfUserId: randomUUID(), metadata: { username: AUDIT_EXCLUDED_USERNAMES[0], role: "SYSTEM_ADMIN" } };
    assert.ok(await createActivityAudit(data, client));
    assert.deepEqual(inserts, [data]); assert.equal(lookups.length, 1);
  }
});

test("null/absent system actors are still written without any user lookup", async () => {
  for (const userId of [null, undefined]) {
    const { client, lookups, inserts } = fixture(AUDIT_EXCLUDED_USERNAMES[0]);
    const data = { userId, action: "SYSTEM_RECOVERY", objectType: "document", outcome: "FAILED" as const };
    assert.ok(await createActivityAudit(data, client));
    assert.equal(lookups.length, 0); assert.deepEqual(inserts, [data]);
  }
});

test("ordinary lookup/insert errors propagate so the caller transaction can roll back", async () => {
  for (const failure of ["lookup", "insert"] as const) {
    const { client, lookups, inserts } = fixture("ordinary.user", failure);
    await assert.rejects(createActivityAudit({ userId: randomUUID(), action: "USER_LOGIN", objectType: "session" }, client), new RegExp(failure));
    assert.equal(lookups.length, 1); assert.equal(inserts.length, failure === "insert" ? 1 : 0);
  }
});

test("reader predicate includes null system actors and filters excluded canonical actors without status/history deletion", () => {
  const expected = { OR: [{ userId: null }, { user: { is: { username: { notIn: [...AUDIT_EXCLUDED_USERNAMES] } } } }] };
  const first = auditedActorVisibilityWhere();
  assert.deepEqual(first, expected); assert.deepEqual(auditedActorVisibilityWhere(), expected);
  // A consumer cannot mutate the shared name list or another reader's predicate.
  ((first.OR as Array<{ user?: { is: { username: { notIn: string[] } } } }>)[1].user!.is.username.notIn).push("ordinary.user");
  assert.deepEqual(auditedActorVisibilityWhere(), expected);
});

test("runtime ActivityLog writers cannot bypass the canonical policy helper", () => {
  const root = fileURLToPath(new URL("../../server/", import.meta.url));
  const bypasses: string[] = [];
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (path !== join(root, "scripts")) visit(path);
      } else if (entry.name.endsWith(".ts") && path !== join(root, "services", "audit.ts")) {
        if (/\bactivityLog\s*\.\s*(?:create|createMany|upsert)\s*\(/.test(readFileSync(path, "utf8"))) bypasses.push(path.slice(root.length));
      }
    }
  };
  visit(root);
  assert.deepEqual(bypasses, [], "Route/service writers must call createActivityAudit with their transaction client; seed scripts are intentionally outside runtime policy");
});
