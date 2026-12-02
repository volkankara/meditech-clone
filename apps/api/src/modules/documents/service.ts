import { and, asc, desc, eq, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import {
  docFilter,
  documentInput,
  managesDocs,
  maxFileBytes,
  permissionsInput,
  revisionInput,
  type Actor,
  type Decision,
  type DocDetail,
  type DocRow,
  type Page,
} from '@portal/contracts';
import type { Database, Tx } from '../../shared/db';
import { ensure, first, offset, searchFor } from '../../shared/http';
import { users } from '../../shared/auth/schema';
import { departments } from '../hr/people.schema';
import { categories, documents, revisions } from './schema';

type Document = typeof documents.$inferSelect;
type Revision = z.infer<typeof revisionInput>;
type Reader = Database | Tx;
const decider = alias(users, 'reviewer');
export function audience(
  user: Actor,
  table: { ownerId: AnyPgColumn; access: AnyPgColumn; departmentId: AnyPgColumn },
) {
  return user.role === 'admin'
    ? undefined
    : or(
        eq(table.ownerId, user.id),
        eq(table.access, 'company'),
        and(eq(table.access, 'department'), eq(table.departmentId, user.departmentId ?? -1)),
      );
}
export function documentScope(user: Actor, archived = false) {
  return and(
    archived ? isNotNull(documents.archivedAt) : isNull(documents.archivedAt),
    audience(user, documents),
  );
}
const canEdit = (user: Actor, doc: Pick<Document, 'ownerId'>) =>
  managesDocs(user.role) && (user.role === 'admin' || doc.ownerId === user.id);
const seesHistory = (user: Actor, ownerId: number) => managesDocs(user.role) || user.id === ownerId;
export function documentQueueScope(user: Actor) {
  return and(
    documentScope(user),
    managesDocs(user.role) ? undefined : sql`false`,
    eq(revisions.state, 'review'),
    ne(documents.ownerId, user.id),
    ne(revisions.authorId, user.id),
    ne(revisions.submittedBy, user.id),
  );
}
function projection(db: Reader, user: Actor, publishedOnly = false) {
  const number = publishedOnly
    ? documents.publishedVersion
    : sql<number>`case when ${managesDocs(user.role)} or ${documents.ownerId} = ${user.id}
    then ${documents.currentVersion} else ${documents.publishedVersion} end`;
  return db
    .select({
      id: documents.id,
      title: revisions.title,
      categoryId: categories.id,
      categoryName: categories.name,
      version: revisions.version,
      state: revisions.state,
      access: documents.access,
      ownerName: users.name,
      updatedAt:
        sql<string>`coalesce(${revisions.decidedAt}, ${revisions.submittedAt}, ${revisions.createdAt})`.as(
          'updated_at',
        ),
      publishedVersion: documents.publishedVersion,
      ownerId: documents.ownerId,
      departmentId: documents.departmentId,
      departmentName: departments.name,
      description: revisions.description,
      authorId: revisions.authorId,
      submittedBy: revisions.submittedBy,
    })
    .from(documents)
    .innerJoin(revisions, and(eq(revisions.documentId, documents.id), eq(revisions.version, number)))
    .innerJoin(users, eq(users.id, documents.ownerId))
    .innerJoin(categories, eq(categories.id, revisions.categoryId))
    .leftJoin(departments, eq(departments.id, documents.departmentId));
}
export async function listDocuments(
  db: Database,
  user: Actor,
  filter: z.infer<typeof docFilter>,
  archived = false,
): Promise<Page<DocRow>> {
  const where = and(
    documentScope(user, archived),
    searchFor(filter.q, revisions.title, categories.name, users.name),
    filter.status ? eq(revisions.state, filter.status) : undefined,
    filter.categoryId ? eq(revisions.categoryId, filter.categoryId) : undefined,
  );
  const base = () => projection(db, user, filter.status === 'published').where(where);
  const [rows, total] = await Promise.all([
    base()
      .orderBy(
        desc(sql`coalesce(${revisions.decidedAt}, ${revisions.submittedAt}, ${revisions.createdAt})`),
        desc(documents.id),
      )
      .limit(filter.size)
      .offset(offset(filter)),
    db.$count(base().as('visible_documents')),
  ]);
  return {
    items: rows.map(({ ownerId: _owner, authorId: _author, submittedBy: _submit, ...row }) => row),
    total,
    page: filter.page,
    size: filter.size,
  };
}
export async function getDocument(
  db: Database,
  user: Actor,
  id: number,
  archived = false,
): Promise<DocDetail> {
  return db.transaction(
    async (tx) => {
      const { ownerId, authorId, submittedBy, ...row } = first(
        await projection(tx, user).where(and(documentScope(user, archived), eq(documents.id, id))),
      );
      const versions = await tx
        .select({
          version: revisions.version,
          title: revisions.title,
          description: revisions.description,
          categoryId: categories.id,
          categoryName: categories.name,
          note: revisions.note,
          fileName: revisions.fileName,
          bytes: revisions.bytes,
          state: revisions.state,
          authorName: users.name,
          createdAt: revisions.createdAt,
          decidedBy: decider.name,
          decidedAt: revisions.decidedAt,
          decisionNote: revisions.decisionNote,
        })
        .from(revisions)
        .innerJoin(users, eq(users.id, revisions.authorId))
        .innerJoin(categories, eq(categories.id, revisions.categoryId))
        .leftJoin(decider, eq(decider.id, revisions.decidedBy))
        .where(
          and(
            eq(revisions.documentId, id),
            seesHistory(user, ownerId) ? undefined : eq(revisions.state, 'published'),
          ),
        )
        .orderBy(desc(revisions.version));
      const edit = canEdit(user, { ownerId });
      return {
        ...row,
        versions,
        canEdit: edit,
        canReview:
          !archived &&
          managesDocs(user.role) &&
          row.state === 'review' &&
          ![ownerId, authorId, submittedBy].includes(user.id),
        canSubmit: !archived && edit && row.state === 'draft',
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
function fileValues(input: Revision) {
  const content = Buffer.from(input.file.base64, 'base64');
  ensure(
    content.length > 0 &&
      content.length <= maxFileBytes &&
      content.toString('base64') === input.file.base64,
    422,
    'Geçerli bir dosya seçin (en fazla 5 MB).',
  );
  return {
    title: input.title,
    description: input.description,
    categoryId: input.categoryId,
    note: input.note,
    content,
    bytes: content.length,
    fileName: input.file.name,
  };
}
export function checkPermissions(user: Actor, data: z.infer<typeof permissionsInput>) {
  ensure(managesDocs(user.role), 403, 'Doküman yönetim yetkisi gereklidir.');
  ensure(
    user.role === 'admin' || data.access !== 'department' || data.departmentId === user.departmentId,
    403,
    'Yalnızca kendi departmanınıza erişim tanımlayabilirsiniz.',
  );
}
export async function createDocument(db: Database, user: Actor, input: z.infer<typeof documentInput>) {
  checkPermissions(user, input.permissions);
  const values = fileValues(input.revision);
  return db.transaction(async (tx) => {
    const doc = first(
      await tx
        .insert(documents)
        .values({ ...input.permissions, ownerId: user.id })
        .returning({ id: documents.id }),
    );
    await tx.insert(revisions).values({ ...values, documentId: doc.id, version: 1, authorId: user.id });
    return doc;
  });
}
async function lockedDoc(tx: Tx, user: Actor, id: number, expected: number) {
  const doc = first(
    await tx
      .select()
      .from(documents)
      .where(and(eq(documents.id, id), documentScope(user)))
      .for('update'),
  );
  ensure(doc.currentVersion === expected, 409, 'Sürüm değişti. Güncel kaydı açıp tekrar deneyin.');
  const rev = first(
    await tx
      .select({
        state: revisions.state,
        authorId: revisions.authorId,
        submittedBy: revisions.submittedBy,
      })
      .from(revisions)
      .where(and(eq(revisions.documentId, id), eq(revisions.version, expected))),
  );
  return { doc, rev };
}
export async function addRevision(
  db: Database,
  user: Actor,
  id: number,
  expected: number,
  input: Revision,
) {
  return db.transaction(async (tx) => {
    const { doc, rev } = await lockedDoc(tx, user, id, expected);
    ensure(canEdit(user, doc), 403, 'Bu dokümanı düzenleme yetkiniz yok.');
    ensure(rev.state !== 'review', 409, 'Onayda olan sürüm sonuçlandırılmalıdır.');
    const version = expected + 1;
    await tx
      .insert(revisions)
      .values({ ...fileValues(input), documentId: id, version, authorId: user.id });
    await tx.update(documents).set({ currentVersion: version }).where(eq(documents.id, id));
    return { id };
  });
}
export async function reviewDocument(
  db: Database,
  user: Actor,
  id: number,
  expected: number,
  action: Decision | 'submit',
) {
  return db.transaction(async (tx) => {
    const { doc, rev } = await lockedDoc(tx, user, id, expected);
    const target = and(eq(revisions.documentId, id), eq(revisions.version, expected));
    const now = new Date().toISOString();
    if (action === 'submit') {
      ensure(canEdit(user, doc), 403, 'Bu sürümü onaya gönderme yetkiniz yok.');
      ensure(rev.state === 'draft', 409, 'Yalnızca taslak sürüm onaya gönderilebilir.');
      await tx
        .update(revisions)
        .set({ state: 'review', submittedBy: user.id, submittedAt: now })
        .where(target);
    } else {
      ensure(rev.state === 'review', 409, 'Bu sürüm onay beklemiyor.');
      ensure(
        managesDocs(user.role) && ![doc.ownerId, rev.authorId, rev.submittedBy].includes(user.id),
        403,
        'Bağımsız bir doküman sorumlusunun onayı gerekir.',
      );
      const publish = action.decision === 'approve';
      await tx
        .update(revisions)
        .set({
          state: publish ? 'published' : 'rejected',
          decisionNote: action.note,
          decidedBy: user.id,
          decidedAt: now,
        })
        .where(target);
      if (publish)
        await tx.update(documents).set({ publishedVersion: expected }).where(eq(documents.id, id));
    }
    return { id };
  });
}
export async function changeAccess(
  db: Database,
  user: Actor,
  id: number,
  input: z.infer<typeof permissionsInput>,
) {
  checkPermissions(user, input);
  return first(
    await db
      .update(documents)
      .set(input)
      .where(
        and(
          eq(documents.id, id),
          documentScope(user),
          user.role === 'admin' ? undefined : eq(documents.ownerId, user.id),
        ),
      )
      .returning({ id: documents.id }),
  );
}
export async function archiveDocument(db: Database, user: Actor, id: number, expected: number) {
  return db.transaction(async (tx) => {
    const { doc, rev } = await lockedDoc(tx, user, id, expected);
    ensure(canEdit(user, doc), 403, 'Arşivleme yetkiniz yok.');
    ensure(rev.state !== 'review', 409, 'Onayda olan doküman arşivlenemez.');
    await tx.update(documents).set({ archivedAt: new Date().toISOString() }).where(eq(documents.id, id));
    return { id };
  });
}
export async function restoreDocument(db: Database, user: Actor, id: number) {
  ensure(managesDocs(user.role), 403, 'Doküman yönetim yetkisi gereklidir.');
  return first(
    await db
      .update(documents)
      .set({ archivedAt: null })
      .where(
        and(
          eq(documents.id, id),
          documentScope(user, true),
          user.role === 'admin' ? undefined : eq(documents.ownerId, user.id),
        ),
      )
      .returning({ id: documents.id }),
  );
}
export async function download(
  db: Database,
  user: Actor,
  id: number,
  version: number,
  archived = false,
) {
  return first(
    await db
      .select({ name: revisions.fileName, content: revisions.content })
      .from(documents)
      .innerJoin(revisions, eq(revisions.documentId, documents.id))
      .where(
        and(
          documentScope(user, archived),
          eq(documents.id, id),
          eq(revisions.version, version),
          managesDocs(user.role)
            ? undefined
            : or(eq(documents.ownerId, user.id), eq(revisions.state, 'published')),
        ),
      ),
  );
}
export const categoryList = (db: Database) => db.select().from(categories).orderBy(asc(categories.name));
export async function saveCategory(db: Database, user: Actor, id: number | null, name: string) {
  ensure(managesDocs(user.role), 403, 'Kategori yönetim yetkisi gereklidir.');
  return id === null
    ? first(await db.insert(categories).values({ name }).returning({ id: categories.id }))
    : first(
        await db
          .update(categories)
          .set({ name })
          .where(eq(categories.id, id))
          .returning({ id: categories.id }),
      );
}
