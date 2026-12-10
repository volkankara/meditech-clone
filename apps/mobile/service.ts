import { z } from 'zod';
import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';

// Android USB uses adb reverse; the iOS simulator can reach the Mac loopback address.
const configuredOrigin = process.env.EXPO_PUBLIC_API_ORIGIN || (__DEV__ ? 'http://127.0.0.1:4352' : '');
function origin() {
  const url = new URL(configuredOrigin);
  if (url.protocol !== 'https:' && !(__DEV__ && url.protocol === 'http:')) {
    throw new Error('Sunucu adresi HTTPS olmalı.');
  }
  return url.origin;
}
export const storage = {
  read: (key: string) => SecureStore.getItemAsync(key),
  save: (key: string, value: string) =>
    SecureStore.setItemAsync(key, value, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }),
  clear: (key: string) => SecureStore.deleteItemAsync(key),
};
export const storagePrefix = () =>
  'portal.' +
  Array.from(origin())
    .map((c) => c.charCodeAt(0).toString(16))
    .join('');
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T extends z.ZodType>(
  path: string,
  shape: T,
  token?: string,
  org?: number,
  data?: unknown,
) {
  const response = await fetch(origin() + '/api' + path, {
    credentials: 'omit',
    method: data === undefined ? 'GET' : 'POST',
    headers: {
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(org && { 'X-Organization': String(org) }),
      ...(data !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new HttpError(response.status, result.message || 'İstek tamamlanamadı.');
  }
  return shape.parse(response.status === 204 ? null : await response.json());
}
export function errorText(e: unknown) {
  return e instanceof HttpError
    ? e.message
    : 'İşlem tamamlanamadı. Bağlantıyı kontrol edip tekrar deneyin.';
}

export type Pending = { operationId: string; description: string };
const pointer = z.object({ operationId: z.uuid(), parts: z.number().int().min(1).max(12) });
// SecureStore may reject large items on some iOS versions. Publish the pointer after all parts.
export async function savePending(key: string, description: string): Promise<Pending> {
  const operationId = randomUUID();
  const chars = Array.from(description);
  const parts = Math.ceil(chars.length / 350);
  for (let i = 0; i < parts; i++) {
    await storage.save(key + '.' + operationId + '.' + i, chars.slice(i * 350, (i + 1) * 350).join(''));
  }
  await storage.save(key, JSON.stringify({ operationId, parts }));
  return { operationId, description };
}
export async function loadPending(key: string): Promise<Pending | null> {
  const raw = await storage.read(key);
  if (!raw) return null;
  const { operationId, parts } = pointer.parse(JSON.parse(raw));
  let description = '';
  for (let i = 0; i < parts; i++) {
    const part = await storage.read(key + '.' + operationId + '.' + i);
    if (part === null) throw new Error('Taslak okunamadı.');
    description += part;
  }
  return { operationId, description };
}
export async function clearPending(key: string) {
  const raw = await storage.read(key);
  if (!raw) return;
  const { operationId, parts } = pointer.parse(JSON.parse(raw));
  await storage.clear(key);
  for (let i = 0; i < parts; i++) await storage.clear(key + '.' + operationId + '.' + i);
}
