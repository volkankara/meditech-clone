import { z } from 'zod';
import { ensure, HttpError } from '../../shared/http';
export type ErpSource = { url: string; token: string; tenant: string; org: number };
export function erpSource(env: NodeJS.ProcessEnv): ErpSource | undefined {
  const {
    FLOW_ERP_API_URL: url,
    FLOW_ERP_READ_TOKEN: token,
    FLOW_ERP_TENANT_ID: tenant,
    FLOW_ERP_ORGANIZATION_ID: org,
  } = env;
  if (!url && !token && !tenant && !org) return;
  const config = z
    .object({
      url: z.url(),
      token: z.string().min(1).regex(/^\S+$/),
      tenant: z.uuid(),
      org: z.coerce.number().int().positive(),
    })
    .parse({ url, token, tenant, org });
  const target = new URL(config.url);
  if (
    target.username ||
    target.password ||
    target.search ||
    target.hash ||
    !(
      target.protocol === 'https:' ||
      (env.NODE_ENV !== 'production' &&
        target.protocol === 'http:' &&
        ['localhost', '127.0.0.1'].includes(target.hostname))
    )
  )
    throw new Error('FLOW_ERP_API_URL güvenli bir ERP API adresi olmalıdır.');
  return config;
}
const packet = z.object({ success: z.literal(true), data: z.unknown() });
export async function readErpUnits(source: ErpSource, fetcher: typeof fetch = fetch) {
  async function read(path: string) {
    const base = source.url.replace(/\/$/, '') + '/';
    try {
      const res = await fetcher(new URL(path, base), {
        headers: { authorization: 'Bearer ' + source.token, accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(6500),
      });
      if (!res.ok || !res.body) {
        await res.body?.cancel();
        throw Error();
      }
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      const reader = res.body.getReader();
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          bytes += part.value.length;
          if (bytes > 8 * 1024 * 1024) throw Error();
          chunks.push(part.value);
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      return packet.parse(JSON.parse(Buffer.concat(chunks).toString())).data;
    } catch {
      throw new HttpError(503, 'ERP departman dizini okunamadı. Son başarılı eşleme korunuyor.');
    }
  }
  const me = z
    .object({ tenantId: z.uuid(), isActive: z.boolean().optional() })
    .safeParse(await read('iam/me'));
  ensure(
    me.success && me.data.tenantId === source.tenant && me.data.isActive !== false,
    503,
    'ERP hesabının kurumu doğrulanamadı.',
  );
  const rows = z
    .array(
      z.object({
        id: z.uuid(),
        tenantId: z.uuid(),
        name: z.string().trim().min(1).max(200),
        type: z.string(),
        isActive: z.boolean(),
      }),
    )
    .max(20000)
    .safeParse(await read('organizations?type=department&isActive=true'));
  ensure(
    rows.success &&
      rows.data.every(
        (x) => x.tenantId === source.tenant && x.type.toUpperCase() === 'DEPARTMENT' && x.isActive,
      ),
    503,
    'ERP beklenen kurumun departman listesini döndürmedi.',
  );
  ensure(
    new Set(rows.data.map((x) => x.id)).size === rows.data.length,
    503,
    'ERP dizininde yinelenen kimlik var.',
  );
  return rows.data.map(({ id, name }) => ({ id, name }));
}
