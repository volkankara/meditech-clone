import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { loadConfig } from "../config.js";
import { hashPassword } from "../lib/crypto.js";
import { Permission, RolePermissions } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";
import { NextcloudClient } from "../nextcloud/client.js";

const credentialsPath = path.resolve(".local/test-persona-credentials.json");

const personas = [
  { username: "ayse.yilmaz", displayName: "Ayşe Yılmaz", email: "ayse.yilmaz@buray.com" },
  { username: "mehmet.kaya", displayName: "Mehmet Kaya", email: "mehmet.kaya@buray.com" },
  { username: "elif.demir", displayName: "Elif Demir", email: "elif.demir@buray.com" },
  { username: "can.arslan", displayName: "Can Arslan", email: "can.arslan@buray.com" },
  { username: "zeynep.celik", displayName: "Zeynep Çelik", email: "zeynep.celik@buray.com" },
  { username: "burak.sahin", displayName: "Burak Şahin", email: "burak.sahin@buray.com" },
  { username: "selin.oz", displayName: "Selin Öz", email: "selin.oz@buray.com" },
  { username: "emre.akin", displayName: "Emre Akın", email: "emre.akin@buray.com" },
  { username: "deniz.koc", displayName: "Deniz Koç", email: "deniz.koc@buray.com" },
  { username: "gokce.acar", displayName: "Gökçe Acar", email: "gokce.acar@buray.com" },
] as const;

type Credentials = Record<string, string>;

function newPassword(): string {
  return `Fh!${randomBytes(15).toString("base64url")}9a`;
}

async function loadOrCreateCredentials(): Promise<Credentials> {
  let credentials: Credentials = {};
  try {
    credentials = JSON.parse(await readFile(credentialsPath, "utf8")) as Credentials;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  for (const persona of personas) credentials[persona.username] ??= newPassword();
  await mkdir(path.dirname(credentialsPath), { recursive: true });
  await writeFile(credentialsPath, `${JSON.stringify(credentials, null, 2)}\n`, { mode: 0o600 });
  await chmod(credentialsPath, 0o600);
  return credentials;
}

function mountPointFor(name: string, id: string): string {
  const normalized = Array.from(name.normalize("NFKC"))
    .map((character) => character === "/" || character === "\\" || character.charCodeAt(0) <= 31 ? " " : character)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return `${normalized.slice(0, 90)} — ${id.slice(0, 8)}`;
}

async function ensureSpace(
  nextcloud: NextcloudClient,
  users: Map<string, { id: string }>,
  input: { name: string; owner: string; description: string; visibility: "PRIVATE" | "COMPANY_PUBLIC"; quotaGiB: number },
) {
  const owner = users.get(input.owner)!;
  const existing = await prisma.sharedSpace.findFirst({ where: { name: input.name, deletedAt: null } });
  if (existing) {
    return prisma.sharedSpace.update({
      where: { id: existing.id },
      data: {
        ownerId: owner.id,
        description: input.description,
        visibility: input.visibility,
        quotaBytes: BigInt(input.quotaGiB) * 1024n ** 3n,
        closedAt: null,
      },
    });
  }

  const space = await prisma.sharedSpace.create({
    data: {
      name: input.name,
      ownerId: owner.id,
      description: input.description,
      visibility: input.visibility,
      quotaBytes: BigInt(input.quotaGiB) * 1024n ** 3n,
    },
  });
  try {
    const folder = await nextcloud.createGroupFolder(mountPointFor(input.name, space.id), space.quotaBytes);
    const active = await prisma.sharedSpace.update({
      where: { id: space.id },
      data: { provisioningStatus: "ACTIVE", nextcloudFolderId: folder.id, nextcloudMountPoint: folder.mountPoint },
    });
    await prisma.activityLog.create({
      data: { userId: owner.id, spaceId: space.id, action: "SPACE_CREATED", objectType: "space", objectId: space.id, objectName: input.name, metadata: { source: "local-persona-seed" } },
    });
    return active;
  } catch (error) {
    await prisma.sharedSpace.update({
      where: { id: space.id },
      data: { provisioningStatus: "FAILED", provisioningError: error instanceof Error ? error.message.slice(0, 500) : "unknown" },
    });
    throw error;
  }
}

const spaceDefinitions = [
  { name: "Genel Paylaşım", owner: "ayse.yilmaz", description: "Şirket genelinde ortak kullanılan belgeler.", visibility: "COMPANY_PUBLIC", quotaGiB: 20 },
  { name: "Ankara Hızlı Tren Projesi", owner: "ayse.yilmaz", description: "Planlama, saha ve kalite proje belgeleri.", visibility: "PRIVATE", quotaGiB: 12 },
  { name: "Saha Operasyonları", owner: "mehmet.kaya", description: "Günlük saha koordinasyonu ve operasyon dosyaları.", visibility: "PRIVATE", quotaGiB: 8 },
  { name: "Satın Alma ve Sözleşmeler", owner: "elif.demir", description: "Tedarikçi teklifleri ve sözleşme çalışmaları.", visibility: "PRIVATE", quotaGiB: 6 },
  { name: "Finans Raporları", owner: "can.arslan", description: "Kısıtlı finansal raporlar ve bütçeler.", visibility: "PRIVATE", quotaGiB: 5 },
  { name: "İK Gizli", owner: "zeynep.celik", description: "Hassas insan kaynakları belgeleri.", visibility: "PRIVATE", quotaGiB: 4 },
  { name: "Kalite Belgeleri", owner: "burak.sahin", description: "Şirket genelinde yayınlanan kalite belgeleri.", visibility: "COMPANY_PUBLIC", quotaGiB: 7 },
  { name: "Yönetim Kurulu", owner: "deniz.koc", description: "Yönetim kurulu gündem ve karar belgeleri.", visibility: "PRIVATE", quotaGiB: 3 },
] as const;

const memberships = [
  ["Ankara Hızlı Tren Projesi", "mehmet.kaya", "CONTRIBUTOR", RolePermissions.CONTRIBUTOR],
  ["Ankara Hızlı Tren Projesi", "burak.sahin", "EDITOR", RolePermissions.EDITOR],
  ["Ankara Hızlı Tren Projesi", "selin.oz", "VIEWER", RolePermissions.VIEWER],
  ["Saha Operasyonları", "emre.akin", "MANAGER", RolePermissions.MANAGER],
  ["Saha Operasyonları", "gokce.acar", "CONTRIBUTOR", RolePermissions.CONTRIBUTOR],
  ["Satın Alma ve Sözleşmeler", "selin.oz", "EDITOR", RolePermissions.EDITOR],
  ["Satın Alma ve Sözleşmeler", "can.arslan", "VIEWER", RolePermissions.VIEWER],
  ["Finans Raporları", "deniz.koc", "VIEWER", RolePermissions.VIEWER],
  ["Yönetim Kurulu", "selin.oz", "CUSTOM", Permission.VIEW | Permission.DOWNLOAD],
] as const;

async function main() {
  const config = loadConfig();
  if (config.NODE_ENV === "production") throw new Error("Yerel persona seed'i production ortamında çalıştırılamaz.");
  const credentials = await loadOrCreateCredentials();
  const users = new Map<string, { id: string }>();

  for (const persona of personas) {
    const user = await prisma.user.upsert({
      where: { username: persona.username },
      create: {
        ...persona,
        passwordHash: await hashPassword(credentials[persona.username]),
        role: "USER",
        status: "ACTIVE",
      },
      update: {
        displayName: persona.displayName,
        email: persona.email,
        passwordHash: await hashPassword(credentials[persona.username]),
        role: "USER",
        status: "ACTIVE",
        lockedUntil: null,
        failedLoginCount: 0,
        mustChangePassword: false,
        passwordResetPending: false,
      },
      select: { id: true },
    });
    users.set(persona.username, user);
  }

  const nextcloud = new NextcloudClient(config);
  const spaces = new Map<string, { id: string }>();
  for (const definition of spaceDefinitions) {
    const space = await ensureSpace(nextcloud, users, definition);
    spaces.set(space.name, space);
  }

  for (const [spaceName, username, role, permissions] of memberships) {
    await prisma.spaceMember.upsert({
      where: { spaceId_userId: { spaceId: spaces.get(spaceName)!.id, userId: users.get(username)!.id } },
      create: { spaceId: spaces.get(spaceName)!.id, userId: users.get(username)!.id, role, permissions },
      update: { role, permissions },
    });
  }

  console.log(`Yerel test verisi hazır: ${personas.length} kullanıcı, ${spaceDefinitions.length} ortak alan.`);
  console.log(`Kimlik bilgileri yalnız yerelde tutuluyor: ${credentialsPath}`);
}

await main().finally(async () => prisma.$disconnect());
