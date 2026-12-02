import { employee, leaveRow, onboardingRow, pageOf } from '@portal/contracts';
import { queryString, useRead } from '../../shared/api';

export const useEmployees = (filter: Record<string, string | number | undefined>) =>
  useRead('/hr/employees' + queryString(filter), pageOf(employee));
export const useEmployee = (id: number) => useRead('/hr/employees/' + id, employee);
export const useLeaves = (filter: Record<string, string | number | undefined>) =>
  useRead('/hr/leaves' + queryString(filter), pageOf(leaveRow));
export const useLeave = (id: number) => useRead('/hr/leaves/' + id, leaveRow);
export const useOnboardings = (filter: Record<string, string | number | undefined>) =>
  useRead('/hr/onboardings' + queryString(filter), pageOf(onboardingRow));
