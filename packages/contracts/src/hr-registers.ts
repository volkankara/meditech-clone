import { z } from 'zod';
import { dateOnly, id, paging, requiredText } from './common';

export const attendanceStatus = z.enum(['present', 'leave', 'sick', 'absent', 'rest']);
export const attendanceNames = {
  present: 'Çalıştı',
  leave: 'İzinli',
  sick: 'Raporlu',
  absent: 'Devamsız',
  rest: 'Tatil',
} satisfies Record<z.infer<typeof attendanceStatus>, string>;
export const splitInput = z.object({
  centre: requiredText(100),
  minutes: z.number().int().min(1).max(1440),
});
export const attendanceInput = z
  .object({
    employeeId: id,
    day: dateOnly,
    status: attendanceStatus,
    minutes: z.number().int().min(0).max(1440),
    note: z.string().trim().max(500),
    splits: z.array(splitInput).max(30),
  })
  .superRefine((row, ctx) => {
    if ((row.status === 'present') !== row.minutes > 0)
      ctx.addIssue({
        code: 'custom',
        path: ['minutes'],
        message: 'Çalışma günü için süre girin. Diğer durumlarda süre sıfır olmalıdır.',
      });
    if (row.splits.length && row.splits.reduce((n, v) => n + v.minutes, 0) !== row.minutes)
      ctx.addIssue({
        code: 'custom',
        path: ['splits'],
        message: 'Tevzi toplamı günlük çalışma süresine eşit olmalıdır.',
      });
    const centres = row.splits.map((v) => v.centre.toLocaleLowerCase('tr'));
    if (new Set(centres).size !== centres.length)
      ctx.addIssue({
        code: 'custom',
        path: ['splits'],
        message: 'Aynı iş merkezi için süreleri tek satırda toplayın.',
      });
  });
export const attendanceRow = attendanceInput.safeExtend({
  id,
  employeeName: z.string(),
  code: z.string(),
  revision: id,
});
export type Attendance = z.infer<typeof attendanceRow>;
export const attendanceFilter = paging.extend({
  month: z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/, 'Geçerli bir ay seçin.'),
  status: attendanceStatus.optional(),
});
export const distributionRow = z.object({
  centre: z.string(),
  minutes: z.number().int(),
  employeeCount: z.number().int(),
  dayCount: z.number().int(),
});
export const assignmentInput = z
  .object({
    employeeId: id,
    unit: requiredText(120),
    duty: requiredText(200),
    startDate: dateOnly,
    endDate: dateOnly,
  })
  .refine((v) => v.endDate >= v.startDate, {
    path: ['endDate'],
    message: 'Bitiş tarihi başlangıçtan önce olamaz.',
  });
export const assignmentRow = assignmentInput.safeExtend({
  id,
  employeeName: z.string(),
  closed: z.boolean(),
});
export const closedFilter = paging.extend({ state: z.enum(['open', 'closed']).optional() });
export const blacklistInput = z.object({
  name: requiredText(120),
  reference: requiredText(80),
  reason: requiredText(800),
  since: dateOnly,
});
export const liftInput = z.object({ note: requiredText(500) });
export const blacklistRow = blacklistInput.extend({
  id,
  enteredBy: z.string(),
  liftedAt: z.string().nullable(),
  liftNote: z.string().nullable(),
  liftedBy: z.string().nullable(),
});
export const sgkStatus = z.enum(['registered', 'unregistered', 'pending']);
export const sgkNames = {
  registered: 'Kayıt bildirildi',
  unregistered: 'Kayıt bulunamadığı bildirildi',
  pending: 'Kontrol bekliyor',
} satisfies Record<z.infer<typeof sgkStatus>, string>;
export const sgkInput = z.object({
  employeeId: id,
  checkedOn: dateOnly,
  reference: requiredText(120),
  status: sgkStatus,
});
export const sgkRow = sgkInput.extend({
  id,
  employeeName: z.string(),
  code: z.string(),
  enteredBy: z.string(),
});
export const sgkFilter = paging.extend({ status: sgkStatus.optional() });
