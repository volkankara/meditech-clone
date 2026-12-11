import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
export function demoHome(env=process.env) {
  const profile=env.MEDITECH_DEMO_PROFILE || '';
  if(profile && !/^[a-z0-9][a-z0-9-]{0,31}$/.test(profile)) throw new Error('Yerel profil adı geçersiz.');
  return resolve('.local', 'birlesik-demo' + (profile ? '-'+profile : ''));
}
export function demoPorts(env=process.env) {
  const port=(name,fallback)=>{
    const value=Number(env['DEMO_'+name+'_PORT']||fallback);
    if(!Number.isInteger(value)||value<1||value>65535) throw new Error('Geçersiz demo portu '+name);
    return value;
  };
  const ports={portal:port('PORTAL',4360),web:port('FILEHUB',3060),api:port('API',4160),pg:port('PORTAL_PG',55460),storage:port('STORAGE',8160)};
  if(new Set(Object.values(ports)).size!==Object.keys(ports).length) throw new Error('Her servis için farklı bir port gereklidir.');
  return ports;
}

export async function requireAcceptanceProfile(env=process.env) {
  if(env.NODE_ENV==='production'||!/^(?:ui-kabul|akis-kabul)(?:-[a-z0-9-]+)?$/.test(env.MEDITECH_DEMO_PROFILE||''))
    throw Error('Yazma testleri için ayrı bir ui-kabul veya akis-kabul profili açın.');
  const run=JSON.parse(await readFile(resolve(demoHome(env),'portal','portal-run.json'),'utf8'));
  if(run.port!==demoPorts(env).portal)throw Error('Kabul testi portu açık profilin portuyla eşleşmiyor.');
}
