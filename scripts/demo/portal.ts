import { sql } from 'drizzle-orm';
import forge from 'node-forge';
import { hashPassword } from '../../apps/api/src/shared/auth/service';
import { verifyDetached } from '../../apps/api/src/modules/documents/cms';
import type { RootDatabase } from '../../apps/api/src/shared/db';
import { makeDetached } from '../../apps/web/src/modules/documents/p12';
import { demoEmail } from '../../apps/api/src/shared/auth/routes';
import { seedReadingExample, seedApprovalExample, seedParallelExample } from './reading-flows';

async function exampleSignature(bytes:Buffer) {
  const keys = forge.pki.rsa.generateKeyPair(2048), cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey; cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now()-86400000);
  cert.validity.notAfter = new Date(Date.now()+365*86400000);
  cert.setSubject([{ name:'commonName', value:'Demo Imza - Yerel Test' }]); cert.setIssuer(cert.subject.attributes);
  cert.sign(keys.privateKey,forge.md.sha256.create());
  const pw = 'temporary', pfx = forge.pkcs12.toPkcs12Asn1(keys.privateKey,cert,pw);
  return verifyDetached(await makeDetached(Buffer.from(forge.asn1.toDer(pfx).getBytes(),'binary'),pw,bytes),bytes);
}

// Called only by the isolated demo launcher, after the base seed has committed.
export async function populatePortal(db:RootDatabase, password:string) {
  if (process.env.NODE_ENV === 'production') throw new Error('Üretimde örnek veri yüklenemez.');
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(4310004)`);
    const { rows: accounts } = await tx.execute<{id:number;role:'member'|'editor'|'hr'|'admin';email:string;employee:number;sub:string;tenantId:string;name:string}>(sql`
      select u.id,u.email,u.employee_id as employee,u.role,u.identity_id as sub,o.identity_id as "tenantId",u.name
      from users u join organization_members m on m.user_id=u.id join organizations o on o.id=m.organization_id
      where m.organization_id=1 and u.email in (${sql.join(['admin','hr','editor','member'].map(r=>sql`${r+'@ornek.invalid'}`),sql`,`)})`);
    if(accounts.length!==4 || accounts.some(a=>a.email!==demoEmail(a.role))) throw new Error('Örnek hesaplar eksik.');
    const member=accounts.find(a=>a.role==='member')!, editor=accounts.find(a=>a.role==='editor')!,
      hr=accounts.find(a=>a.role==='hr')!, admin=accounts.find(a=>a.role==='admin')!;
    const {rows:[site]}=await tx.execute<{id:number}>(sql`select id from workplaces where organization_id=1 and name='Saha İşletmesi'`);
    if(!site) throw new Error('Örnek işyeri eksik.');
    // The rolling two-week example fills the visible team roster without overwriting user edits.
    await tx.execute(sql`with roster as (
      select e.id as employee, ((now() at time zone 'Europe/Istanbul')::date - offset_day)::date as work_day,
        case when e.id=${member.employee} and offset_day=0 then 'present'
             when extract(isodow from ((now() at time zone 'Europe/Istanbul')::date - offset_day)) in (6,7) then 'rest'
             when (e.id+offset_day)%17=0 then 'leave' when (e.id+offset_day)%19=0 then 'sick'
             when (e.id+offset_day)%23=0 then 'absent' else 'present' end as state
      from employees e cross join generate_series(0,13) as days(offset_day)
      where e.organization_id=1 and e.code ~ '^BRY-10[0-9]{2}$' and e.status='active'
    ), inserted as (
      insert into attendances (organization_id,employee_id,day,status,minutes,note,updated_by)
      select 1,employee,work_day,state::attendance_state,case when state='present' then 480 else 0 end,
        case state when 'present' then 'Örnek vardiya' when 'rest' then 'Hafta tatili' when 'sick' then 'Örnek rapor' when 'leave' then 'Onaylı izin' else 'Örnek devamsızlık' end,${hr.id} from roster
      on conflict (employee_id,day) do nothing returning id,minutes)
      insert into attendance_allocations (organization_id,attendance_id,centre,minutes)
      select 1,id,'Saha bakımı',300 from inserted where minutes>0 union all select 1,id,'Atölye',180 from inserted where minutes>0`);
    await tx.execute(sql`create table if not exists local_demo_releases (version integer primary key)`);
    await seedReadingExample(tx,admin.id,hr.id);
    await seedApprovalExample(tx,admin.id,hr.id,member.id);
    await seedParallelExample(tx,admin.id,hr,editor,member);
    if (!(await tx.execute(sql`insert into local_demo_releases values(1) on conflict do nothing returning version`)).rows.length) return accounts;
    const hash=await hashPassword(password);
    for(const a of accounts) await tx.execute(sql`update users set password_hash=${hash} where id=${a.id}`);
    await tx.execute(sql`insert into employee_assignments (employee_id,unit,duty,start_date,end_date,entered_by)
      values (${member.employee},'Saha İşletmesi','Hat ölçüm ekibi',current_date-1,current_date+14,${hr.id})`);
    await tx.execute(sql`insert into employee_workplaces(organization_id,workplace_id,employee_id,start_date)
      select 1,w.id,${member.employee},current_date-10 from workplaces w where w.organization_id=1`);
    await tx.execute(sql`insert into hr_blacklist(name,reference,reason,since,entered_by) values
      ('Kurgusal Aday','DEMO-ADAY-01','Örnek kontrol kaydı',current_date-3,${hr.id})`);
    await tx.execute(sql`insert into sgk_checks(employee_id,status,checked_on,reference,entered_by)
      values (${member.employee},'registered',current_date,'DEMO-SGK-01',${hr.id})`);
    const {rows:[doc]}=await tx.execute<{id:number;version:number;category:number;content:Buffer}>(sql`select document_id as id,version,category_id as category,content from document_versions where organization_id=1 and title='Personel izin prosedürü' and state='published' limit 1`);
    if(!doc) throw new Error('Örnek belge eksik.');
    await tx.execute(sql`insert into online_archive(title,url,category_id,owner_id,access)
      values('Yerel belge · Personel izin prosedürü',${'http://127.0.0.1:'+process.env.PORT+'/dokumanlar/'+doc.id},${doc.category},${editor.id},'company')`);
    await tx.execute(sql`insert into document_deliveries(document_id,version,recipient_id,sender_id,note)
      values(${doc.id},${doc.version},${member.id},${editor.id},'Örnek teslim ve alındı kaydı')`);
    const proof=await exampleSignature(doc.content);
    await tx.execute(sql`insert into document_signatures(document_id,version,cms,signer,fingerprint,recorded_by)
      values(${doc.id},${doc.version},${proof.cms},${proof.signer},${proof.fingerprint},${editor.id})`);
    await tx.execute(sql`update documents set archived_at=now() where id=(select document_id from document_versions
      where organization_id=1 and title='Saha raporlama talimatı' limit 1)`);
    for(const w of (await tx.execute<{id:number}>(sql`select id from workplaces where organization_id=1`)).rows) {
      const {rows:[r]}=await tx.execute<{id:number}>(sql`insert into safety_reports(organization_id,workplace_id,reporter_id,operation_id,description,assessment,reviewed_by,reviewed_at)
        values(1,${w.id},${member.id},gen_random_uuid(),'Örnek saha turunda geçiş işaretlemesi eksik görüldü.','İşaretleme güncellenecek.',${hr.id},now()) returning id`);
      await tx.execute(sql`insert into quality_actions(organization_id,workplace_id,report_id,plan,assignee_id,due_date,created_by,document_id,document_version)
        values(1,${w.id},${r!.id},'Geçiş işaretlemesini yenile ve fotoğrafla doğrula.',${member.id},current_date+7,${admin.id},${doc.id},${doc.version})`);
    }
    return accounts;
  });
}
