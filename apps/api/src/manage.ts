import { z } from 'zod';
import { role } from '@portal/contracts';
import { connect, migrateDb } from './shared/db';
import { hashPassword } from './shared/auth/service';
import { users } from './shared/auth/schema';

const { db, pool } = connect(z.url().parse(process.env.DATABASE_URL));
try {
  if (process.argv[2] === 'migrate') {
    await migrateDb(pool);
    console.log('Migrasyonlar uygulandı.');
  } else if (process.argv[2] === 'user') {
    const input = z
      .object({
        PORTAL_EMAIL: z.email().max(254),
        PORTAL_NAME: z.string().trim().min(1).max(120),
        PORTAL_PASSWORD: z.string().min(12).max(256),
        PORTAL_ROLE: role,
        PORTAL_EMPLOYEE_ID: z.coerce.number().int().positive().optional(),
      })
      .parse(process.env);
    await db.insert(users).values({
      email: input.PORTAL_EMAIL.toLowerCase(),
      name: input.PORTAL_NAME,
      passwordHash: await hashPassword(input.PORTAL_PASSWORD),
      role: input.PORTAL_ROLE,
      employeeId: input.PORTAL_EMPLOYEE_ID ?? null,
    });
    console.log('Kullanıcı oluşturuldu.');
  } else throw new Error('migrate veya user komutunu kullanın.');
} finally {
  await pool.end();
}
