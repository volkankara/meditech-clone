import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
import { demoHome, demoPorts } from './config.mjs';

const home=demoHome(), port=demoPorts().pg;
// Table names below are constants. No input becomes an SQL identifier.
const portal=['employees','departments','workplaces','documents','attendances','attendance_allocations','employee_assignments','hr_blacklist','sgk_checks','document_deliveries','document_signatures','safety_reports','quality_actions'];
const files=['User','SharedSpace','Document','DocumentVersion','DocumentComment','DocumentRelation','ReleaseReadReceipt','ReleasePaperCopy','DocumentTemplate','RetentionPolicy','InternalAuditPlan','InternalAuditFinding','QualityCase','QualityAction','CustomerComplaint','QualityDevice','QualityCalibration','QualitySupplier','SupplierAssessment','AccessDelegation','PublicShare','ArchiveJob'];
async function counts(database,user,key,tables,guard) {
  const password=(await readFile(join(home,key),'utf8')).trim();
  const client=new pg.Client({host:'127.0.0.1',port,database,user,password});
  await client.connect();
  try {
    await client.query('BEGIN READ ONLY'); const ok=await client.query(guard);
    if(ok.rowCount!==1) throw new Error('Birleşik örnek veri işareti bulunmadı.');
    const entries=[];
    for(const name of tables) { const r=await client.query('select count(*)::int as n from "'+name+'"');entries.push([name,r.rows[0].n]); }
    await client.query('COMMIT');return Object.fromEntries(entries);
  } finally {await client.end();}
}
const [meditech,filehub]=await Promise.all([
  counts('postgres','portal_local','portal/database.key',portal,'select 1 from local_demo_releases where version=1'),
  counts('meditech_demo','filehub_demo','filehub-db.key',files,`select 1 from "SystemSetting" where key='local.meditech.fixture.v4'`),
]);
console.log(JSON.stringify({meditech,filehub},null,2));
