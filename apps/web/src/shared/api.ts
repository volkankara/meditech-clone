import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext } from 'react';
import { z } from 'zod';
import { changed, lookups, type Actor } from '@portal/contracts';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export const orgKey = 'portal.organization';
export const organizationQuery = () => {
  const org = sessionStorage.getItem(orgKey);
  return org ? '?org=' + encodeURIComponent(org) : '';
};
export async function request<T extends z.ZodType>(
  path: string,
  schema: T,
  init?: RequestInit,
): Promise<z.output<T>> {
  const response = await fetch('/api' + path, {
    ...init,
    credentials: 'same-origin',
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(sessionStorage.getItem(orgKey) && !path.startsWith('/auth/login') && !path.startsWith('/auth/demo')
        ? { 'X-Organization': sessionStorage.getItem(orgKey)! } : {}),
    },
  });
  if (!response.ok) {
    const reason = z.object({ message: z.string() }).safeParse(await response.json().catch(() => null));
    if (response.status === 401 && !path.startsWith('/auth/'))
      window.dispatchEvent(new Event('session-expired'));
    throw new ApiError(response.status, reason.success ? reason.data.message : 'Sunucuya ulaşılamadı.');
  }
  const data: unknown = response.status === 204 ? null : await response.json();
  return schema.parse(data);
}
export function useRead<T extends z.ZodType>(path: string, schema: T, enabled = true) {
  return useQuery({ queryKey: ['portal', sessionStorage.getItem(orgKey), path], queryFn: () => request(path, schema), enabled });
}
export const write = (path: string, data: unknown, method: 'POST' | 'PUT' = 'POST') =>
  request(path, changed, { method, body: JSON.stringify(data) });
export function useAction<T>(action: (input: T) => Promise<unknown>, onDone?: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: action,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['portal'] });
      onDone?.();
    },
  });
}
export const authContext = createContext<Actor | null>(null);
export function useActor() {
  const user = useContext(authContext);
  if (!user) throw new Error('Oturum bulunamadı.');
  return user;
}
export const useLookups = () => useRead('/lookups', lookups);
export function queryString(values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values))
    if (value !== undefined && value !== '') params.set(key, String(value));
  return params.size ? '?' + params.toString() : '';
}
