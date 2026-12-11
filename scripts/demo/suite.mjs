import path from 'node:path';
import { demoHome, demoPorts } from './config.mjs';
import { fileURLToPath } from 'node:url';
import { mkdir,readFile,writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';

if (process.env.NODE_ENV === 'production') throw new Error('Birleşik örnek ortam üretimde çalıştırılamaz.');
const root=fileURLToPath(new URL('../../',import.meta.url));
process.chdir(root);
const home=demoHome(), fhHome=path.join(home,'filehub');
Object.assign(process.env, { NODE_ENV:'development', PORTAL_DATA_DIR:path.join(home,'portal'), FILEHUB_LOCAL_HOME:fhHome });
// Each demo profile owns its development server cache and Vite process lock.
process.env.FILEHUB_VITE_CACHE_DIR ??= path.join(fhHome, 'vite-cache');
// Vinext also maintains one lock for the entire checkout. Named profiles have separate
// databases, cache locks and port checks, so they can run alongside the ordinary demo.
if (process.env.MEDITECH_DEMO_PROFILE) process.env.VINEXT_NO_DEV_LOCK = '1';
const {activePort,registerRun,stopLocal}=await import('../local-control.ts');
if (process.argv.includes('--stop')) { await stopLocal(); process.exit(0); }
const running=await activePort();
if (running) { console.log('Birleşik demo açık http://127.0.0.1:'+running); process.exit(0); }
await mkdir(home,{recursive:true,mode:0o700});
async function key(name) {
  const target=path.join(home,name);
  try { await writeFile(target,randomBytes(32).toString('base64url'),{flag:'wx',mode:0o600}); }
  catch(e){ if(e.code!=='EEXIST') throw e; }
  return (await readFile(target,'utf8')).trim();
}
const [secret,password,adminPassword,dbPassword]=await Promise.all(['sso.key','demo-password.txt','filehub-admin.key','filehub-db.key'].map(key));
const p=demoPorts();
const origin='http://127.0.0.1:'+p.portal,web='http://localhost:'+p.web;
Object.assign(process.env,{PORT:String(p.portal),PORTAL_PG_PORT:String(p.pg),FILEHUB_API_URL:'http://127.0.0.1:'+p.api,FILEHUB_PUBLIC_URL:web,
  FILEHUB_ORGANIZATION_ID:'1',FILEHUB_SSO_SECRET:secret,ERP_AUTH_ENABLED:'true',ERP_API_URL:origin+'/api',
  ERP_SSO_SECRET:secret,MEDITECH_PORTAL_URL:origin+'/filehub',FILEHUB_BUILD_TARGET:'node',
  FILEHUB_LOCAL_NEXTCLOUD_STATE_PATH:path.join(fhHome,'suite-storage.json'),
  SYSTEM_ADMIN_TEST_USERNAME:'suite.admin',SYSTEM_ADMIN_TEST_PASSWORD:adminPassword,
});
const {openLocalPortal}=await import('../local.ts');
const {populatePortal}=await import('./portal.ts');
const {filehubDatabase}=await import('./database.ts');
const {startStack,runStep,cli}=await import('../../filehub/scripts/local-stack.mjs');
const {waitForPortsReleased}=await import('../../filehub/scripts/local-ports.mjs');
const ports=Object.entries(p).map(([label,port])=>({label,port}));
await waitForPortsReleased(ports);
const controller=new AbortController();
const cancel=()=>controller.abort();
process.once('SIGINT',cancel); process.once('SIGTERM',cancel);
let portal, stack, accounts, databaseUrl;
try {
  portal=await openLocalPortal(async db=>{accounts=await populatePortal(db,password); databaseUrl=await filehubDatabase(db,p.pg,dbPassword);});
  controller.signal.throwIfAborted();
  stack=await startStack({demoDatabaseUrl:databaseUrl,pgPort:p.pg,apiPort:p.api,webPort:p.web,nextcloudPort:p.storage,databaseName:'meditech_demo',web:true,reset:false,dmsWorker:true,signal:controller.signal});
  await runStep('suite-demo',[cli.tsx,'server/scripts/seed-suite.ts'],{...stack.env, DEMO_IDENTITIES:JSON.stringify(accounts), MEDITECH_DEMO_PASSWORD:password},{echo:true,signal:controller.signal});
  await runStep('suite-departments',[cli.tsx,'server/scripts/seed-department-users.ts'],stack.env,{signal:controller.signal});
  await registerRun(p.portal,async()=>{try {await stack.stop();} finally {await portal.close();} await waitForPortsReleased(ports);});
  console.log('Birleşik demo hazır. Portal '+origin+' · FileHub '+web+' · Mobil hesap member@ornek.invalid');
  console.log('Yerel örnek hesapların parolası '+path.relative(root,path.join(home,'demo-password.txt'))+' dosyasında.');
} catch(e) {
  try { await stack?.stop(); } finally { await portal?.close(); }
  throw e;
} finally {
  process.off('SIGINT',cancel); process.off('SIGTERM',cancel);
}
