import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { type Role } from '@portal/contracts';
import { first } from '../apps/api/src/shared/http';
import type { Database } from '../apps/api/src/shared/db';
import {
  departments,
  employees,
  users,
  leaves,
  onboardings,
  tasks,
  categories,
  documents,
  revisions,
} from '../apps/api/src/shared/schema';
import { hashPassword } from '../apps/api/src/shared/auth/service';
import { demoEmail } from '../apps/api/src/shared/auth/routes';
import { taskTemplate } from '../apps/api/src/modules/hr/service';

const people: [string, string, number][] = [
  ['Deniz Aydın', 'Genel koordinatör', 0],
  ['Ece Arslan', 'İK yöneticisi', 2],
  ['Selin Aksoy', 'Kalite uzmanı', 4],
  ['Emre Yılmaz', 'Saha mühendisi', 1],
  ['Zeynep Kaya', 'Operasyon uzmanı', 1],
  ['Mert Demir', 'Mali işler uzmanı', 3],
  ['İpek Yalçın', 'Yazılım uzmanı', 5],
  ['Bora Şen', 'Saha sorumlusu', 1],
  ['Elif Kurt', 'İK uzmanı', 2],
  ['Can Eren', 'Kalite mühendisi', 4],
  ['Duru Koç', 'Planlama uzmanı', 1],
  ['Kerem Işık', 'Ağ yöneticisi', 5],
  ['Aslı Güneş', 'Finans uzmanı', 3],
  ['Arda Tunç', 'Operasyon şefi', 1],
  ['Nil Uçar', 'İşe alım uzmanı', 2],
  ['Ozan Acar', 'Saha mühendisi', 1],
  ['Yağmur Keskin', 'Muhasebe uzmanı', 3],
  ['Onur Aksu', 'Teknik uzman', 5],
  ['Defne Er', 'Kalite denetçisi', 4],
  ['Barış Toprak', 'Lojistik uzmanı', 1],
  ['Ada Akın', 'Planlama uzmanı', 1],
  ['Tolga Yüce', 'Operasyon uzmanı', 1],
  ['Melis Baş', 'Bordro uzmanı', 2],
  ['Ege Çelik', 'Sistem uzmanı', 5],
];
const ago = (hours: number) => new Date(Date.now() - hours * 3600000).toISOString();
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
export async function seedDemo(db: Database) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(4310003)`);
    if ((await tx.select({ id: users.id }).from(users).limit(1)).length) return;
    const head = first(await tx.insert(departments).values({ name: 'Genel Müdürlük' }).returning());
    const divisions = [
      head,
      ...(await tx
        .insert(departments)
        .values(
          ['Operasyon', 'İnsan Kaynakları', 'Mali İşler', 'Kalite Yönetimi', 'Bilgi Teknolojileri'].map(
            (name) => ({ name, parentId: head.id }),
          ),
        )
        .returning()),
    ];
    const staff = await tx
      .insert(employees)
      .values(
        people.map(([fullName, title, unit], i) => ({
          fullName,
          title,
          startDate: day(i > 19 ? -i + 18 : -100 - i * 43),
          departmentId: divisions[unit]!.id,
          status: 'active' as const,
          code: 'BRY-' + (1001 + i),
          email: 'personel' + (i + 1) + '@ornek.invalid',
        })),
      )
      .returning();
    const roles: Role[] = ['admin', 'hr', 'editor', 'member'];
    const hash = await hashPassword(randomBytes(32).toString('hex'));
    const accounts = await tx
      .insert(users)
      .values(
        roles.map((role, i) => ({
          name: staff[i]!.fullName,
          role,
          email: demoEmail(role),
          passwordHash: hash,
          employeeId: staff[i]!.id,
        })),
      )
      .returning();
    const admin = accounts[0]!,
      hr = accounts[1]!,
      editor = accounts[2]!,
      member = accounts[3]!;
    const sites = await tx.execute<{ id: number }>(sql`INSERT INTO workplaces (name) VALUES ('Saha İşletmesi') RETURNING id`);
    await tx.execute(sql`INSERT INTO workplace_members (organization_id, workplace_id, user_id, permission)
      VALUES (1, ${sites.rows[0]!.id}, ${member.id}, 'member'),
             (1, ${sites.rows[0]!.id}, ${hr.id}, 'safety'),
             (1, ${sites.rows[0]!.id}, ${editor.id}, 'quality')`);
    const groups = await tx
      .insert(categories)
      .values(['Prosedür', 'Talimat', 'Form', 'Politika'].map((name) => ({ name })))
      .returning();
    await tx.insert(leaves).values(
      [3, 4, 6, 9].map((index, i) => ({
        employeeId: staff[index]!.id,
        requestedBy: i === 0 ? member.id : hr.id,
        type: i === 1 ? ('excused' as const) : ('annual' as const),
        reason: ['Yıllık izin planı', 'Ailevi nedenler', 'Planlanan yıllık izin', 'Dinlenme izni'][i]!,
        startDate: day(3 + i * 2),
        endDate: day(4 + i * 3),
        createdAt: ago(2 + i * 12),
      })),
    );
    for (const [i, row] of staff.slice(-4).entries()) {
      const job = first(
        await tx
          .insert(onboardings)
          .values({ employeeId: row.id, dueDate: day(i + 3) })
          .returning(),
      );
      await tx
        .insert(tasks)
        .values(taskTemplate.map((label, j) => ({ onboardingId: job.id, label, done: j < i })));
    }
    const examples: [string, number, 'published' | 'draft' | 'review', string][] = [
      [
        'Saha operasyonları prosedürü',
        0,
        'review',
        'Saha ekibi işe başlamadan önce görev dağılımını ve günlük kontrol listesini gözden geçirir.',
      ],
      [
        'Personel izin prosedürü',
        0,
        'published',
        'Çalışan başlangıç ve bitiş tarihlerini seçerek izin talebi açar. Sonuç talep kartında gösterilir.',
      ],
      [
        'Ekipman teslim formu',
        2,
        'published',
        'Teslim alan, ekipman tanımı, teslim tarihi ve sorumlu alanları doldurulur.',
      ],
      [
        'Bilgi güvenliği politikası',
        3,
        'review',
        'Kurum dosyalarına görev için gerekli erişim tanımlanır. Erişimler görev değişiminde gözden geçirilir.',
      ],
      [
        'Oryantasyon kontrol listesi',
        1,
        'published',
        'Özlük evrakları, ekipman teslimi, sistem erişimi ve ilk görüşme tamamlanır.',
      ],
      [
        'Doküman kontrol prosedürü',
        0,
        'published',
        'Yeni sürüm onaya sunulur. Onaydan sonra güncel sürüm kurum kataloğuna geçer.',
      ],
      [
        'Departman devir formu',
        2,
        'draft',
        'Devredilen görevler, açık işler ve teslim tarihi kayıt altına alınır.',
      ],
      [
        'Saha raporlama talimatı',
        1,
        'published',
        'Günlük saha raporunda görev, sorumlu ve tamamlanma durumu kaydedilir.',
      ],
    ];
    for (const [i, [title, category, state, description]] of examples.entries()) {
      const doc = first(
        await tx
          .insert(documents)
          .values({
            ownerId: editor.id,
            access: 'company',
            publishedVersion: state === 'published' ? 1 : null,
          })
          .returning(),
      );
      const content = Buffer.from(title + '\n\n' + description + '\n', 'utf8');
      await tx.insert(revisions).values({
        documentId: doc.id,
        version: 1,
        state,
        title,
        categoryId: groups[category]!.id,
        description,
        note: 'İlk sürüm',
        content,
        bytes: content.length,
        fileName: title + '.txt',
        authorId: editor.id,
        createdAt: ago(48 + 8 * i),
        submittedBy: state === 'draft' ? null : editor.id,
        submittedAt: state === 'draft' ? null : ago(4 + 8 * i),
        decidedBy: state === 'published' ? admin.id : null,
        decidedAt: state === 'published' ? ago(2 + 8 * i) : null,
      });
    }
  });
}
