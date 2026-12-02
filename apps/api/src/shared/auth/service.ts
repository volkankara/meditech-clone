import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, lt, or, isNull } from 'drizzle-orm';
import type { Request, Response } from 'express';
import type { Actor } from '@portal/contracts';
import { employees, sessions, users } from '../schema';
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
    .leftJoin(employees, eq(users.employeeId, employees.id))
    .where(
      and(
        eq(users.email, email.toLowerCase()),
        or(isNull(users.employeeId), eq(employees.status, 'active')),
      ),
    );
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
  return req.headers.cookie
    ?.split(';')
    .map((s) => s.trim())
    .find((s) => /^buray_session=[a-f0-9]{64}$/.test(s))
    ?.slice('buray_session='.length);
}
export async function resolveActor(db: Database, req: Request): Promise<Actor | undefined> {
  const token = readToken(req);
  if (!token) return undefined;
  const [user] = await db
    .select({
      id: users.id,
      name: users.name,
      role: users.role,
      employeeId: users.employeeId,
      departmentId: employees.departmentId,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .leftJoin(employees, eq(employees.id, users.employeeId))
    .where(
      and(
        eq(sessions.tokenHash, digest(token)),
        gt(sessions.expiresAt, new Date()),
        or(isNull(users.employeeId), eq(employees.status, 'active')),
      ),
    );
  return user;
}
export async function endSession(db: Database | Tx, req: Request) {
  const old = readToken(req);
  if (old) await db.delete(sessions).where(eq(sessions.tokenHash, digest(old)));
}
export async function startSession(
  db: Database,
  req: Request,
  res: Response,
  userId: number,
  secure: boolean,
) {
  const token = randomBytes(32).toString('hex');
  await db.transaction(async (tx) => {
    const [account] = await tx
      .select({ employeeId: users.employeeId })
      .from(users)
      .where(eq(users.id, userId));
    ensure(account, 401, 'Hesap bulunamadı.');
    if (account.employeeId !== null) {
      const [employee] = await tx
        .select({ status: employees.status })
        .from(employees)
        .where(eq(employees.id, account.employeeId))
        .for('share');
      ensure(employee?.status === 'active', 401, 'Personel hesabı pasif.');
    }
    await endSession(tx, req);
    await tx.delete(sessions).where(lt(sessions.expiresAt, new Date()));
    await tx
      .insert(sessions)
      .values({ userId, tokenHash: digest(token), expiresAt: new Date(Date.now() + lifetime) });
  });
  res.cookie('buray_session', token, {
    httpOnly: true,
    sameSite: 'strict',
    secure,
    maxAge: lifetime,
    path: '/',
  });
}
