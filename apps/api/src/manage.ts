import { sql } from 'drizzle-orm';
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
    const organizationId = z.coerce
      .number()
      .int()
      .positive()
      .default(1)
      .parse(process.env.PORTAL_ORGANIZATION_ID);
    const passwordHash = await hashPassword(input.PORTAL_PASSWORD);
    await db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('portal.organization', ${String(organizationId)}, true)`);
      await tx.insert(users).values({
        email: input.PORTAL_EMAIL.toLowerCase(),
        name: input.PORTAL_NAME,
        passwordHash,
        role: input.PORTAL_ROLE,
        employeeId: input.PORTAL_EMPLOYEE_ID ?? null,
      });
    });
    console.log('Kullanıcı oluşturuldu.');
  } else if (process.argv[2] === 'organization') {
    const name = z.string().trim().min(1).max(160).parse(process.env.PORTAL_ORGANIZATION_NAME);
    const site = z.string().trim().min(1).max(120).parse(process.env.PORTAL_WORKPLACE_NAME);
    const email = z.email().parse(process.env.PORTAL_EMAIL).toLowerCase();
    await db.transaction(async (tx) => {
      const {
        rows: [admin],
      } = await tx.execute<{ id: number }>(sql`select id from users where email = ${email}`);
      if (!admin) throw new Error('Yönetici hesabı bulunamadı.');
      const {
        rows: [org],
      } = await tx.execute<{ id: number }>(
        sql`insert into organizations (name) values (${name}) returning id`,
      );
      await tx.execute(sql`insert into workplaces (organization_id, name) values (${org!.id}, ${site})`);
      await tx.execute(sql`insert into organization_members (organization_id, user_id, role)
        values (${org!.id}, ${admin.id}, 'admin')`);
    });
    console.log('Kurum, ilk işyeri ve yönetici üyeliği oluşturuldu.');
  } else throw new Error('migrate, organization veya user komutunu kullanın.');
} finally {
  await pool.end();
}
