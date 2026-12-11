import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { eq, lt, sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { actor, id, type Actor } from '@portal/contracts';
import { sessions, users } from '../schema';
import type { Database, Tx } from '../db';
import { ensure } from '../http';

const lifetime = 8 * 60 * 60 * 1000;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const key = (password: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, (err, value) => (err ? reject(err) : resolve(value))),
  );
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return salt + '.' + (await key(password, salt)).toString('hex');
}
export async function authenticate(db: Database, email: string, password: string) {
  const [user] = await db
    .select({ id: users.id, hash: users.passwordHash })
    .from(users)
    .where(eq(users.email, email.toLowerCase()));
  const [salt, expected] = user?.hash.split('.') ?? [
    '00000000000000000000000000000000',
    '0'.repeat(128),
  ];
  const derived = await key(password, salt ?? '');
  const target = Buffer.from(expected ?? '', 'hex');
  const valid = target.length === derived.length && timingSafeEqual(derived, target);
  ensure(user && valid, 401, 'E-posta veya parola hatalı.');
  return user.id;
}
function readToken(req: Request) {
  if (req.headers.authorization !== undefined) {
    return /^Bearer (m1\.[a-f0-9]{64})$/.exec(req.headers.authorization)?.[1];
  }
  return req.headers.cookie
    ?.split(';')
    .map((s) => s.trim())
    .find((s) => /^buray_session=[a-f0-9]{64}$/.test(s))
    ?.slice('buray_session='.length);
}
export function portalSessionHash(req: Request) {
  const token = readToken(req);
  return token && digest(token);
}
export async function resolveActor(db: Database, req: Request): Promise<Actor | undefined> {
  const token = readToken(req);
  if (!token) return undefined;
  const memberships = await db.execute<{
    id: number; name: string; role: Actor['role']; employeeId: number | null;
    departmentId: number | null; organizationId: number; organizationName: string
  }>(sql`
    SELECT u.id, u.name, m.role, m.employee_id AS "employeeId", e.department_id AS "departmentId",
           o.id AS "organizationId", o.name AS "organizationName"
    FROM sessions s JOIN users u ON u.id = s.user_id
    JOIN organization_members m ON m.user_id = u.id
    JOIN organizations o ON o.id = m.organization_id
    LEFT JOIN employees e ON e.id = m.employee_id
    WHERE s.token_hash = ${digest(token)} AND s.expires_at > now()
      AND (m.employee_id IS NULL OR e.status = 'active') ORDER BY o.id`);
  if (!memberships.rows.length) return undefined;
  const selection = req.get('X-Organization') ?? req.query.org;
  const selected = selection === undefined ? memberships.rows[0] :
    memberships.rows.find((m) => m.organizationId === id.parse(Number(selection)));
  ensure(selected, 403, 'Bu kurum için erişim yetkiniz yok.');
  return actor.parse({ ...selected, organizations: memberships.rows.map((m) => ({
    id: m.organizationId, name: m.organizationName,
  })) });
}
export async function endSession(db: Database | Tx, req: Request) {
  const old = readToken(req);
  if (old) await db.delete(sessions).where(eq(sessions.tokenHash, digest(old)));
}
async function issueSession(db: Database, req: Request, userId: number, mobile: boolean) {
  const token = (mobile ? 'm1.' : '') + randomBytes(32).toString('hex');
  await db.transaction(async (tx) => {
    const active = await tx.execute(sql`SELECT m.user_id FROM organization_members m
      LEFT JOIN employees e ON e.id = m.employee_id WHERE m.user_id = ${userId}
      AND (m.employee_id IS NULL OR e.status = 'active') LIMIT 1`);
    ensure(active.rows.length, 401, 'Personel hesabı pasif.');
    await endSession(tx, req);
    await tx.delete(sessions).where(lt(sessions.expiresAt, new Date()));
    await tx
      .insert(sessions)
      .values({ userId, tokenHash: digest(token), expiresAt: new Date(Date.now() + lifetime) });
  });
  return token;
}
export function startMobileSession(db: Database, req: Request, userId: number) {
  return issueSession(db, req, userId, true);
}
export async function startSession(db: Database, req: Request, res: Response, userId: number, secure: boolean) {
  const token = await issueSession(db, req, userId, false);
  res.cookie('buray_session', token, {
    httpOnly: true,
    sameSite: 'strict',
    secure,
    maxAge: lifetime,
    path: '/',
  });
}
