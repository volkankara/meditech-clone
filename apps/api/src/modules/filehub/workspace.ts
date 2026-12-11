import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { json, Router } from 'express';
import { z } from 'zod';
import { activeUser, ensure, HttpError } from '../../shared/http';
import type { RootDatabase } from '../../shared/db';
import { portalSessionHash } from '../../shared/auth/service';
import { identity, issueFilehubTicket, type FilehubConfig } from './routes';

const credentialSchema = z.object({cookie:z.string().regex(/^[A-Za-z0-9_-]+=[A-Za-z0-9_-]+$/), csrfToken:z.string().min(16), expiresAt:z.number().finite()});
type Credentials = z.infer<typeof credentialSchema>;
export const workspaceCookie = 'buray_fh_workspace';
const failure = () => new HttpError(502, 'FileHub servisine ulaşılamadı.');
async function contact(config: FilehubConfig, path: string, init: RequestInit) {
  try { return await fetch(config.upstream + path, { ...init, redirect:'error', signal:AbortSignal.timeout(8000) }); }
  catch { throw failure(); }
}
export function workspaceRouter(db: RootDatabase, config: FilehubConfig | undefined, secure: boolean) {
  const router = Router();
  router.post('/connect', json({limit:'4kb'}));
  const key = config && Buffer.from(hkdfSync('sha256',config.secret,'buray-filehub','session-cookie-v1',32));
  router.use(async (req,res,next) => {
    const actor = activeUser(res), hash = portalSessionHash(req);
    ensure(config && key && actor.organizationId === config.organizationId && hash,403,'Bu kurum için FileHub bağlantısı yok.');
    const binding = Buffer.from(hash+'/'+actor.organizationId);
    const proof = createHmac('sha256',config.secret).update('filehub-csrf-v1/').update(binding).digest('base64url');
    const saved = req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith(workspaceCookie+'='))?.slice(workspaceCookie.length+1);
    let auth: Credentials | undefined;
    if (saved && saved.length<3500) {
      try {
        const bytes = Buffer.from(saved,'base64url'), cipher = createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
        cipher.setAAD(binding); cipher.setAuthTag(bytes.subarray(-16));
        const value = credentialSchema.parse(JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12,-16)),cipher.final()]).toString()));
        if (value.expiresAt>Date.now()) auth=value;
      } catch { /* A different portal session or organization cannot use this cookie. */ }
    }
    if (req.path==='/connect' && req.method==='POST') {
      if (auth) {
        const me = await contact(config,'/api/me',{headers:{cookie:auth.cookie}});
        ensure(me.ok,me.status===401 || me.status===403 ? 403 : 502,'FileHub oturumu kullanılamıyor. Portal hesabınızla yeniden giriş yapın.');
        res.json({user:await me.json(),csrfToken:proof}); return;
      }
      const profile=await identity(db,actor.id,actor.organizationId);
      ensure(profile,403,'Aktif kurum üyeliği gerekir.');
      const issued=await contact(config,'/api/auth/erp-sso',{method:'POST',headers:{'content-type':'application/json',origin:config.origin},body:JSON.stringify({token:issueFilehubTicket(config,profile)})});
      ensure(issued.ok,issued.status===401 || issued.status===403 ? 403 : 502,'FileHub oturumu açılamadı. Hesabın bu kurumla eşleştirildiğini kontrol edin.');
      const body=await issued.json() as {user:unknown;csrfToken:string;expiresAt:string};
      const value=credentialSchema.parse({cookie:issued.headers.getSetCookie()[0]?.split(';')[0],csrfToken:body.csrfToken,expiresAt:Date.parse(body.expiresAt)});
      const iv=randomBytes(12), cipher=createCipheriv('aes-256-gcm',key,iv); cipher.setAAD(binding);
      const sealed=Buffer.concat([iv,cipher.update(JSON.stringify(value)),cipher.final(),cipher.getAuthTag()]).toString('base64url');
      res.cookie(workspaceCookie,sealed,{path:'/api/filehub',httpOnly:true,sameSite:'strict',secure,maxAge:Math.max(0,value.expiresAt-Date.now())});
      res.json({user:body.user,csrfToken:proof}); return;
    }
    const path=req.url.split('?')[0]!;
    ensure(/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(path),404,'FileHub yolu bulunamadı.');
    ensure(!path.startsWith('/auth/') || ['/auth/step-up','/auth/password'].includes(path),403,'Bu işlem portal hesabından yönetilir.');
    ensure(auth,401,'FileHub oturumu açılmalıdır.');
    if (!['GET','HEAD'].includes(req.method)) {
      const source=Buffer.from(req.get('x-csrf-token')??''),expected=Buffer.from(proof);
      ensure(source.length===expected.length && timingSafeEqual(source,expected),403,'İstek doğrulanamadı.');
    }
    const target = new URL(config.upstream);
    target.pathname = '/api' + path;
    target.search = new URLSearchParams(req.url.split('?').slice(1).join('?')).toString();
    target.searchParams.delete('org');
    const headers: Record<string,string> = {cookie:auth.cookie,origin:target.origin,'x-request-id':res.locals.requestId};
    for (const key of ['content-type','content-length','accept','range','if-none-match','if-range','user-agent']) {
      const v = req.get(key); if (v) headers[key] = v;
    }
    if (!['GET','HEAD'].includes(req.method)) headers['x-csrf-token']=auth.csrfToken;
    const stream = (target.protocol === 'https:' ? httpsRequest : httpRequest)(target,{method:req.method,headers},upstream=>{
      if ((upstream.statusCode ?? 500) >= 300 && (upstream.statusCode ?? 500) < 400 && upstream.statusCode!==304) { upstream.resume(); next(failure()); return; }
      res.status(upstream.statusCode ?? 502);
      for (const key of ['content-type','content-length','content-disposition','content-range','accept-ranges','etag','last-modified','retry-after','content-security-policy','x-content-type-options']) {
        const value = upstream.headers[key]; if (value) res.setHeader(key,value);
      }
      res.setHeader('Cache-Control','private, no-store');
      upstream.on('error',()=>res.destroy());
      res.on('close',()=>upstream.destroy());
      upstream.pipe(res);
    });
    stream.setTimeout(120_000,()=>stream.destroy(new Error('FileHub timeout')));
    stream.on('error',()=>{ if (!res.headersSent && !res.destroyed) next(failure()); else res.destroy(); });
    req.on('aborted',()=>stream.destroy());
    res.on('close',()=>stream.destroy());
    req.pipe(stream);
  });
  return router;
}
