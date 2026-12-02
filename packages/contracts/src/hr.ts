import { z } from 'zod';
import { dateOnly, id, named, paging, requiredText } from './common';

export const employment = z.enum(['active', 'inactive']);
export const employeeInput = z.object({
  code: requiredText(30)
    .regex(/^[\p{L}\d_-]+$/u, 'Sicil numarasında harf, sayı, tire veya alt çizgi kullanın.')
    .toUpperCase(),
  fullName: requiredText(120),
  title: requiredText(120),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: 'Geçerli bir e-posta adresi girin.' }).max(254)),
  departmentId: id,
  startDate: dateOnly,
  status: employment,
});
export type EmployeeInput = z.infer<typeof employeeInput>;
export const employee = employeeInput.extend({ id, departmentName: z.string() });
export type Employee = z.infer<typeof employee>;
export const employeeFilter = paging.extend({
  departmentId: z.coerce.number().int().positive().optional(),
  status: employment.optional(),
});
export const departmentInput = z.object({ name: requiredText(100), parentId: id.nullable() });
export const department = named.extend({
  parentId: id.nullable(),
  activeCount: z.number().int().nonnegative(),
});
export type Department = z.infer<typeof department>;
export const leaveType = z.enum(['annual', 'excused', 'sick', 'unpaid']);
export const leaveNames: Record<z.infer<typeof leaveType>, string> = {
  annual: 'Yıllık izin',
  excused: 'Mazeret izni',
  sick: 'Sağlık izni',
  unpaid: 'Ücretsiz izin',
};
export const leaveStatus = z.enum(['pending', 'approved', 'rejected', 'cancelled']);
export const leaveInput = z
  .object({
    employeeId: id,
    type: leaveType,
    startDate: dateOnly,
    endDate: dateOnly,
    reason: z.string().trim().max(1000),
  })
  .refine((v) => v.endDate >= v.startDate, {
    path: ['endDate'],
    message: 'Bitiş tarihi başlangıçtan önce olamaz.',
  });
export type LeaveInput = z.infer<typeof leaveInput>;
export const leaveRow = z.object({
  id,
  employeeId: id,
  employeeName: z.string(),
  departmentName: z.string(),
  type: leaveType,
  startDate: dateOnly,
  endDate: dateOnly,
  reason: z.string(),
  status: leaveStatus,
  createdAt: z.string(),
  requestedBy: id,
  decidedBy: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decisionNote: z.string().nullable(),
  canDecide: z.boolean(),
  canCancel: z.boolean(),
});
export type Leave = z.infer<typeof leaveRow>;
export const leaveFilter = paging.extend({ status: leaveStatus.optional() });
export const onboardingInput = z.object({ employeeId: id, dueDate: dateOnly });
export const onboardingTask = z.object({ id, label: z.string(), done: z.boolean() });
export const onboardingRow = z.object({
  id,
  employeeId: id,
  employeeName: z.string(),
  departmentName: z.string(),
  dueDate: dateOnly,
  tasks: z.array(onboardingTask),
});
export type Onboarding = z.infer<typeof onboardingRow>;
export const onboardingFilter = paging.extend({ status: z.enum(['open', 'done']).optional() });
export const updateTask = z.object({ done: z.boolean() });
