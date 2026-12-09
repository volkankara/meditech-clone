import { and, asc, desc, eq, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { z } from 'zod';
import {
  deliveryFilter,
  deliveryInput,
  deliveryRow,
  managesDocs,
  onlineFilter,
  onlineInput,
  onlineRow,
  paging,
  signatureInput,
  signatureRow,
  versionTarget,
  type Actor,
  type Page,
} from '@portal/contracts';
import type { Database, Tx } from '../../shared/db';
import { users } from '../../shared/auth/schema';
import { ensure, first, offset, searchFor } from '../../shared/http';
import { readPage } from '../../shared/paging';
import { employees } from '../hr/people.schema';
import { categories, documents, revisions } from './schema';
import { deliveries, onlineArchive, signatures } from './registers.schema';
import { audience, checkPermissions, documentScope } from './service';
import { verifyDetached } from './cms';

type Target = z.infer<typeof versionTarget>;
function requireEditor(user: Actor) {
  ensure(managesDocs(user.role), 403, 'Doküman yönetim yetkisi gereklidir.');
}
export async function onlineList(
  db: Database,
  user: Actor,
  f: z.infer<typeof onlineFilter>,
): Promise<Page<z.infer<typeof onlineRow>>> {
  const base = () =>
    db
      .select({
        id: onlineArchive.id,
        title: onlineArchive.title,
        url: onlineArchive.url,
        categoryId: categories.id,
        categoryName: categories.name,
        access: onlineArchive.access,
        departmentId: onlineArchive.departmentId,
        ownerName: users.name,
        canEdit:
          sql<boolean>`${user.role === 'admin'} or (${managesDocs(user.role)} and ${onlineArchive.ownerId} = ${user.id})`.as(
            'can_edit',
          ),
      })
      .from(onlineArchive)
      .innerJoin(categories, eq(categories.id, onlineArchive.categoryId))
      .innerJoin(users, eq(users.id, onlineArchive.ownerId))
      .where(
        and(
          audience(user, onlineArchive),
          searchFor(f.q, onlineArchive.title, categories.name),
          f.categoryId ? eq(categories.id, f.categoryId) : undefined,
        ),
      );
  return readPage(
    f,
    base().orderBy(asc(onlineArchive.title), asc(onlineArchive.id)).limit(f.size).offset(offset(f)),
    db.$count(base().as('web_archive')),
  );
}
export async function saveOnline(
  db: Database,
  user: Actor,
  input: z.infer<typeof onlineInput>,
  id?: number,
) {
  checkPermissions(user, input.permissions);
  const { permissions, ...data } = input;
  if (id === undefined)
    return first(
      await db
        .insert(onlineArchive)
        .values({ ...data, ...permissions, ownerId: user.id })
        .returning({ id: onlineArchive.id }),
    );
  return first(
    await db
      .update(onlineArchive)
      .set({ ...data, ...permissions })
      .where(
        and(
          eq(onlineArchive.id, id),
          audience(user, onlineArchive),
          user.role === 'admin' ? undefined : eq(onlineArchive.ownerId, user.id),
        ),
      )
      .returning({ id: onlineArchive.id }),
  );
}
async function currentPublished(tx: Tx, user: Actor, t: Target) {
  requireEditor(user);
  const doc = first(
    await tx
      .select()
      .from(documents)
      .where(and(eq(documents.id, t.documentId), documentScope(user)))
      .for('share'),
  );
  ensure(doc.publishedVersion === t.version, 409, 'Yayındaki sürüm değişti. Dokümanı yeniden seçin.');
  return doc;
}
const versionJoin = (t: typeof deliveries | typeof signatures) =>
  and(
    eq(revisions.documentId, t.documentId),
    eq(revisions.version, t.version),
    eq(revisions.state, 'published'),
  );
export async function addSignature(db: Database, user: Actor, input: z.infer<typeof signatureInput>) {
  return db.transaction(async (tx) => {
    await currentPublished(tx, user, input);
    const version = first(
      await tx
        .select({ content: revisions.content })
        .from(revisions)
        .where(
          and(
            eq(revisions.documentId, input.documentId),
            eq(revisions.version, input.version),
            eq(revisions.state, 'published'),
          ),
        ),
    );
    const proof = await verifyDetached(input.cms, version.content);
    return first(
      await tx
        .insert(signatures)
        .values({ documentId: input.documentId, version: input.version, ...proof, recordedBy: user.id })
        .returning({ id: signatures.id }),
    );
  });
}
export async function signatureList(
  db: Database,
  user: Actor,
  f: z.infer<typeof paging>,
): Promise<Page<z.infer<typeof signatureRow>>> {
  const base = () =>
    db
      .select({
        id: signatures.id,
        documentId: documents.id,
        version: signatures.version,
        title: revisions.title,
        archived: sql<boolean>`${documents.archivedAt} is not null`.as('archived'),
        signer: signatures.signer,
        fingerprint: signatures.fingerprint,
        verifiedAt: signatures.verifiedAt,
        recordedBy: users.name,
      })
      .from(signatures)
      .innerJoin(documents, eq(documents.id, signatures.documentId))
      .innerJoin(revisions, versionJoin(signatures))
      .innerJoin(users, eq(users.id, signatures.recordedBy))
      .where(
        and(
          audience(user, documents),
          searchFor(f.q, revisions.title, signatures.signer, signatures.fingerprint),
        ),
      );
  return readPage(
    f,
    base().orderBy(desc(signatures.verifiedAt), desc(signatures.id)).limit(f.size).offset(offset(f)),
    db.$count(base().as('signed_list')),
  );
}
export async function signatureFile(db: Database, user: Actor, id: number) {
  return first(
    await db
      .select({ cms: signatures.cms, documentId: signatures.documentId, version: signatures.version })
      .from(signatures)
      .innerJoin(documents, eq(documents.id, signatures.documentId))
      .innerJoin(revisions, versionJoin(signatures))
      .where(and(eq(signatures.id, id), audience(user, documents))),
  );
}
function eligible(tx: Tx, doc: typeof documents.$inferSelect, q: string, recipientId?: number) {
  return tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .innerJoin(sql`organization_members m`, sql`m.user_id = ${users.id}`)
    .leftJoin(employees, sql`${employees.id} = m.employee_id`)
    .where(
      and(
        recipientId ? eq(users.id, recipientId) : undefined,
        searchFor(q, users.name),
        or(sql`m.employee_id is null`, eq(employees.status, 'active')),
        doc.access === 'company'
          ? undefined
          : or(
              sql`m.role = 'admin'`,
              eq(users.id, doc.ownerId),
              doc.access === 'department'
                ? eq(employees.departmentId, doc.departmentId ?? -1)
                : undefined,
            ),
      ),
    )
    .orderBy(asc(users.name), asc(users.id))
    .limit(40);
}
export async function recipients(db: Database, user: Actor, t: Target, q: string) {
  return db.transaction(async (tx) => eligible(tx, await currentPublished(tx, user, t), q));
}
export async function issueDelivery(db: Database, user: Actor, input: z.infer<typeof deliveryInput>) {
  return db.transaction(async (tx) => {
    const doc = await currentPublished(tx, user, input);
    ensure(
      (await eligible(tx, doc, '', input.recipientId)).length,
      422,
      'Alıcının bu dokümana erişimi yok.',
    );
    return first(
      await tx
        .insert(deliveries)
        .values({ ...input, senderId: user.id })
        .returning({ id: deliveries.id }),
    );
  });
}
export async function deliveryList(
  db: Database,
  user: Actor,
  f: z.infer<typeof deliveryFilter>,
): Promise<Page<z.infer<typeof deliveryRow>>> {
  const receiver = alias(users, 'receiver');
  const base = () =>
    db
      .select({
        id: deliveries.id,
        documentId: documents.id,
        version: deliveries.version,
        title: revisions.title,
        archived: sql<boolean>`${documents.archivedAt} is not null`.as('archived'),
        recipient: receiver.name,
        sender: users.name,
        sentAt: deliveries.sentAt,
        acknowledgedAt: deliveries.acknowledgedAt,
        note: deliveries.note,
        canAcknowledge:
          sql<boolean>`${deliveries.recipientId} = ${user.id} and ${deliveries.acknowledgedAt} is null`.as(
            'can_ack',
          ),
      })
      .from(deliveries)
      .innerJoin(documents, eq(documents.id, deliveries.documentId))
      .innerJoin(revisions, versionJoin(deliveries))
      .innerJoin(users, eq(users.id, deliveries.senderId))
      .innerJoin(receiver, eq(receiver.id, deliveries.recipientId))
      .where(
        and(
          audience(user, documents),
          user.role === 'admin'
            ? undefined
            : or(eq(deliveries.recipientId, user.id), eq(deliveries.senderId, user.id)),
          f.state === 'pending'
            ? isNull(deliveries.acknowledgedAt)
            : f.state === 'received'
              ? isNotNull(deliveries.acknowledgedAt)
              : undefined,
          searchFor(f.q, revisions.title, receiver.name, users.name),
        ),
      );
  return readPage(
    f,
    base().orderBy(desc(deliveries.sentAt), desc(deliveries.id)).limit(f.size).offset(offset(f)),
    db.$count(base().as('delivery_list')),
  );
}
export async function acknowledge(db: Database, user: Actor, id: number) {
  return db.transaction(async (tx) => {
    const row = first(
      await tx
        .select({ id: deliveries.id, done: deliveries.acknowledgedAt })
        .from(deliveries)
        .innerJoin(documents, eq(documents.id, deliveries.documentId))
        .where(
          and(eq(deliveries.id, id), eq(deliveries.recipientId, user.id), audience(user, documents)),
        )
        .for('update'),
    );
    ensure(row.done === null, 409, 'Bu teslimat daha önce onaylandı.');
    return first(
      await tx
        .update(deliveries)
        .set({ acknowledgedAt: new Date().toISOString() })
        .where(eq(deliveries.id, row.id))
        .returning({ id: deliveries.id }),
    );
  });
}
