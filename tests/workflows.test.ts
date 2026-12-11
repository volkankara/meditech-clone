import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, basename, resolve } from 'node:path';
import { createServer } from 'node:http';
import { createServer as portProbe } from 'node:net';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import forge from 'node-forge';
import { makeDetached } from '../apps/web/src/modules/documents/p12';
import {
  assignmentRow,
  attendanceRow,
  blacklistRow,
  deliveryRow,
  distributionRow,
  onlineRow,
  recipientList,
  reportRow,
  sgkRow,
  signatureRow,
  changed,
  docDetail,
  docRow,
  employee,
  leaveRow,
  lookups,
  maxFileBytes,
  onboardingRow,
  overview,
  pageOf,
  session,
  type Role,
} from '@portal/contracts';
import { filehubConfig } from '../apps/api/src/modules/filehub/routes';
import { createApp } from '../apps/api/src/app';
import { connect, migrateDb } from '../apps/api/src/shared/db';
import { startPostgres } from '../scripts/postgres';
import { seedDemo } from '../scripts/seed';
import { hashPassword } from '../apps/api/src/shared/auth/service';
import { users } from '../apps/api/src/shared/auth/schema';
import { employees } from '../apps/api/src/modules/hr/schema';

async function freePort() {
  const server = portProbe();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  await new Promise<void>((done) => server.close(() => done()));
  return addr.port;
}
test('PostgreSQL üzerinde kurumsal iş akışları', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'buray-portal-test-'));
  const pg = await startPostgres(root, await freePort());
  const { db, pool } = connect(pg.url);
  const port = await freePort(),
    origin = 'http://127.0.0.1:' + port;
  const integrationsEnv={FILEHUB_PUBLIC_URL:'http://localhost:3060',FILEHUB_SSO_SECRET:randomBytes(32).toString('hex'),FILEHUB_ORGANIZATION_ID:'1'};
  const server = createServer(createApp(db, { origin, demo: true, integrationsEnv }));
  t.after(async () => {
    if (server.listening) await new Promise<void>((done) => server.close(() => done()));
    await pool.end();
    await pg.stop();
    if (
      dirname(resolve(root)) === resolve(tmpdir()) &&
      /^buray-portal-test-[\w-]+$/.test(basename(root))
    )
      await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  await t.test('Önceki sürümdeki kayıtlar ilk kuruma ve mevcut hesaba taşınır', async () => {
    await pool.query('CREATE DATABASE portal_upgrade');
    const upgradeUrl = new URL(pg.url);
    upgradeUrl.pathname = '/portal_upgrade';
    const upgrade = connect(upgradeUrl.href);
    try {
      const previous = join(root, 'previous-migrations');
      await mkdir(join(previous, 'meta'), { recursive: true });
      const folder = resolve('apps/api/migrations');
      const journal = JSON.parse(await readFile(join(folder, 'meta/_journal.json'), 'utf8'));
      journal.entries = journal.entries.slice(0, 2);
      for (const entry of journal.entries) {
        await copyFile(join(folder, entry.tag + '.sql'), join(previous, entry.tag + '.sql'));
      }
      await writeFile(join(previous, 'meta/_journal.json'), JSON.stringify(journal));
      await migrate(upgrade.db, { migrationsFolder: previous });
      await upgrade.pool.query(`
        INSERT INTO departments (name) VALUES ('Bakım');
        INSERT INTO employees(code, full_name, email, title, department_id, start_date)
          VALUES ('001', 'Pilot çalışan', 'test@example.org', 'Uzman', 1, '2025-01-01');
        INSERT INTO users(email, name, password_hash, role, employee_id)
          VALUES ('test@example.org', 'Pilot çalışan', 'test', 'member', 1);
        INSERT INTO leaves(employee_id, type, start_date, end_date, reason, requested_by)
          VALUES (1, 'annual', '2026-01-01', '2026-01-02', '', 1)`);
      const beforeParallel = JSON.parse(await readFile(join(folder, 'meta/_journal.json'), 'utf8'));
      beforeParallel.entries = beforeParallel.entries.filter((entry: { idx: number }) => entry.idx <= 6);
      for (const entry of beforeParallel.entries) await copyFile(join(folder, entry.tag + '.sql'), join(previous, entry.tag + '.sql'));
      await writeFile(join(previous, 'meta/_journal.json'), JSON.stringify(beforeParallel));
      await migrate(upgrade.db, { migrationsFolder: previous });
      await upgrade.pool.query(`insert into flow_templates (name,revision,version,graph,updated_by) values('Eski şablon',1,1,'{}',1);
        insert into flow_publications(template_id,version,name,published_by) values(1,1,'Eski şablon',1);
        insert into flow_steps(template_id,version,position,target_key,label) select 1,1,n,'role:hr','İK' from generate_series(1,3) as n`);
      await migrateDb(upgrade.pool);
      assert.deepEqual((await upgrade.pool.query('select from_position,to_position from flow_step_edges order by from_position')).rows,
        [{ from_position: 1, to_position: 2 }, { from_position: 2, to_position: 3 }]);
      const migrated = await upgrade.pool.query(`SELECT e.code, l.organization_id, m.role
        FROM employees e JOIN leaves l ON l.employee_id = e.id
        JOIN organization_members m ON m.employee_id = e.id AND m.organization_id = l.organization_id`);
      assert.deepEqual(migrated.rows, [{ code: '001', organization_id: 1, role: 'member' }]);
      assert.equal((await upgrade.pool.query('select id from employee_workplaces')).rowCount, 0);
    } finally {
      await upgrade.pool.end();
    }
  });
  await migrateDb(pool);
  await migrateDb(pool);
  await seedDemo(db);
  await seedDemo(db);
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const send = (path: string, cookie = '', body?: unknown, method?: string) =>
    fetch(origin + '/api' + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  async function read<T extends z.ZodType>(
    path: string,
    cookie: string,
    schema: T,
    body?: unknown,
    method?: string,
  ): Promise<z.output<T>> {
    const res = await send(path, cookie, body, method);
    const data: unknown = await res.json();
    assert(res.ok, path + ' ' + res.status + ' ' + JSON.stringify(data));
    return schema.parse(data);
  }
  async function login(as: Role) {
    const res = await send('/auth/demo', '', { role: as });
    assert.equal(res.status, 204);
    const cookie = res.headers.get('set-cookie')?.split(';')[0];
    assert(cookie);
    return cookie;
  }
  const admin = await login('admin'),
    editor = await login('editor'),
    member = await login('member'),
    hr = await login('hr');
  const refs = await read('/lookups', admin, lookups);
  const self = (await read('/auth/session', member, session)).user!;
  await t.test('Şablon tasarımı, üyelik, kurum yalıtımı, eşzamanlı yayın ve arşiv',async()=>{
    const base='/system/flows', readState=async(cookie:string)=>(await send(base,cookie)).json();
    assert.equal((await send(base,member)).status,403);
    assert.equal((await send(base+'/designers/'+self.id,member,{enabled:true},'PUT')).status,403);
    assert.equal((await send(base+'/designers/'+self.id,admin,{enabled:true},'PUT')).status,200);
    const design=await readState(member);assert.equal(design.admin,false);assert.deepEqual(design.members,[]);
    const node={id:randomUUID(),key:'role:member',x:.5,y:.5}, body={name:'Test yayın',graph:{nodes:[node],edges:[]},revision:0,publish:true};
    assert.equal((await send(base+'/templates',member,{...body,graph:{nodes:[{...node,key:'department:999999'}],edges:[]}})).status,422);
    const created=await send(base+'/templates',member,body);assert.equal(created.status,201);
    const {id:template} = await created.json(),path=base+'/templates/'+template;
    const writes=await Promise.all([send(path,member,{...body,name:'Güncel ad',revision:1},'PUT'),send(path,member,{...body,name:'Güncel ad',revision:1},'PUT')]);assert.deepEqual(writes.map(x=>x.status).sort(),[200,409]);
    const pubs=(await pool.query('select name,version from flow_publications where template_id=$1 order by version',[template])).rows;assert.deepEqual(pubs,[{name:'Test yayın',version:1},{name:'Güncel ad',version:2}]);
    const other=(await pool.query("insert into organizations(name) values('Akış testi kurumu') returning id")).rows[0].id;
    const c=await pool.connect();try{await c.query('begin');await c.query('set local role buray_portal_scoped');await c.query("select set_config('portal.organization',$1,true)",[String(other)]);assert.equal((await c.query('select * from flow_publications')).rowCount,0);assert.equal((await c.query('select * from flow_designers')).rowCount,0);await c.query('rollback');}finally{c.release();}
    assert.equal((await send(path+'/archive',member,{revision:2})).status,200);assert.equal((await send(path,member,{...body,revision:3},'PUT')).status,409);
    assert.equal((await send(base+'/designers/'+self.id,admin,{enabled:false},'PUT')).status,200);assert.equal((await send(base,member)).status,403);
    assert.equal((await send('/integrations/filehub/reading-context','',{sub:randomUUID(),tenant:randomUUID(),time:Date.now(),op:'list'})).status,403);
  });
  await t.test('FileHub bağlantısı etkin kurum ve oturum ile sınırlandırılır', async () => {
    assert.equal(filehubConfig({},true),undefined);
    assert.throws(()=>filehubConfig(integrationsEnv,true));
    assert.throws(()=>filehubConfig({...integrationsEnv,FILEHUB_PUBLIC_URL:'https://dosya.example.com/yanlis'},true));
    assert.equal((await send('/integrations/filehub/launch','',{section:'quality'})).status,401);
    const current = await (await send('/integrations/filehub',admin)).json();
    assert.equal(current.enabled,true); assert.ok(z.uuid().safeParse(current.profile.sub).success);
    const launch = await (await send('/integrations/filehub/launch',admin,{section:'intake'})).json();
    const url=new URL(launch.url); assert.equal(url.searchParams.get('section'),'intake'); assert.equal(url.origin,integrationsEnv.FILEHUB_PUBLIC_URL);
    const payload=JSON.parse(Buffer.from(url.hash.slice(9).split('.')[1]!,'base64url').toString('utf8'));
    assert.equal(payload.sub,current.profile.sub); assert.equal(payload.tenantId,current.profile.tenantId);assert.equal(payload.exp-payload.iat,45);
    assert.equal((await send('/integrations/filehub/launch',admin,{section:'settings'})).status,400);
  });
  await t.test('Oturum, rol, genel bakış ve sunucu sayfalaması', async () => {
    assert.equal((await send('/hr/employees')).status, 401);
    const dashboard = await read('/overview', admin, overview);
    assert.equal(dashboard.activeEmployees, 24);
    assert.equal(dashboard.approvalsTotal, 6);
    assert.equal((await read('/overview', member, overview)).approvalsTotal, 0);
    const a = await read('/hr/employees?size=5', admin, pageOf(employee)),
      b = await read('/hr/employees?size=5&page=2', admin, pageOf(employee));
    assert.equal(a.total, 24);
    assert.equal(a.items.length, 5);
    assert(!b.items.some((row) => a.items.some((x) => x.id === row.id)));
    assert.equal(
      (await read('/hr/employees?q=ipek', admin, pageOf(employee))).items[0]?.fullName,
      'İpek Yalçın',
    );
  });
  await t.test('Birim hiyerarşisi, personel kartı ve rol kontrolü', async () => {
    const parent = (
      await read('/hr/departments', hr, changed, { name: 'Deneme birimi', parentId: null })
    ).id;
    const child = (await read('/hr/departments', hr, changed, { name: 'Alt birim', parentId: parent }))
      .id;
    assert.equal(
      (await send('/hr/departments/' + parent, hr, { name: 'Deneme birimi', parentId: child }, 'PUT'))
        .status,
      409,
    );
    const data = {
      code: 'Yeni-81',
      fullName: 'Örnek Kişi',
      email: 'ornek-kisi@example.org',
      title: 'Uzman',
      departmentId: child,
      status: 'active',
      startDate: '2026-01-01',
    };
    assert.equal((await send('/hr/employees', member, data)).status, 403);
    const card = await read('/hr/employees', hr, changed, data);
    await read('/hr/employees/' + card.id, hr, changed, { ...data, title: 'Kıdemli uzman' }, 'PUT');
    assert.equal((await read('/hr/employees/' + card.id, member, employee)).title, 'Kıdemli uzman');
    assert.equal((await send('/hr/employees', hr, data)).status, 409);
    const job = await read('/hr/onboardings', hr, changed, {
      employeeId: card.id,
      dueDate: '2026-12-12',
    });
    const row = (
      await read('/hr/onboardings?q=' + encodeURIComponent('Örnek'), hr, pageOf(onboardingRow))
    ).items[0]!;
    assert.equal(row.id, job.id);
    assert.equal(row.tasks.length, 4);
    for (const task of row.tasks)
      await read('/hr/onboardings/' + row.id + '/tasks/' + task.id, hr, changed, { done: true }, 'PUT');
    assert(
      (await read('/hr/onboardings?status=done', hr, pageOf(onboardingRow))).items.some(
        (x) => x.id === job.id,
      ),
    );
  });
  await t.test('İzin çakışması, kendi talebini onaylama ve çift karar', async () => {
    const input = {
      employeeId: self.employeeId,
      type: 'annual',
      startDate: '2040-01-10',
      endDate: '2040-01-12',
      reason: '',
    };
    const responses = await Promise.all([
      send('/hr/leaves', member, input),
      send('/hr/leaves', member, input),
    ]);
    assert.deepEqual(responses.map((r) => r.status).sort(), [201, 409]);
    const id = changed.parse(await responses.find((r) => r.status === 201)!.json()).id;
    assert.equal(
      (await send('/hr/leaves/' + id + '/decision', member, { decision: 'approve', note: '' })).status,
      403,
    );
    const own = await read('/hr/leaves', hr, changed, {
      ...input,
      employeeId: (await read('/auth/session', hr, session)).user!.employeeId,
    });
    assert.equal(
      (await send('/hr/leaves/' + own.id + '/decision', hr, { decision: 'approve', note: '' })).status,
      403,
    );
    assert.equal((await send('/hr/leaves/' + own.id, member)).status, 404);
    await read('/hr/leaves/' + id + '/decision', admin, changed, {
      decision: 'approve',
      note: 'Uygundur',
    });
    assert.equal((await read('/hr/leaves/' + id, member, leaveRow)).status, 'approved');
    assert.equal((await send('/hr/leaves/' + id + '/cancel', member, {})).status, 409);
  });
  await t.test('Doküman sürümleri, yayın, indirme, iade ve erişimin geri alınması', async () => {
    const revision = {
      title: 'Denetim belgesi',
      description: 'İlk metin',
      categoryId: refs.categories[0]!.id,
      note: '',
      file: { name: 'deneme.txt', base64: Buffer.from('sürüm bir').toString('base64') },
    };
    const doc = await read('/documents', editor, changed, {
      revision,
      permissions: { access: 'company', departmentId: null },
    });
    const path = '/documents/' + doc.id,
      download = path + '/versions/1/download';
    assert.equal((await send(download, member)).status, 404);
    await read(path + '/submit', editor, changed, { expectedVersion: 1 });
    assert.equal(
      (await send(path + '/decision', editor, { expectedVersion: 1, decision: 'approve', note: '' }))
        .status,
      403,
    );
    await read(path + '/decision', admin, changed, {
      expectedVersion: 1,
      decision: 'approve',
      note: '',
    });
    assert.equal(await (await send(download, member)).text(), 'sürüm bir');
    const next = {
      expectedVersion: 1,
      revision: {
        ...revision,
        title: 'Denetim revizyonu',
        file: { name: 'yeni.txt', base64: Buffer.from('ikinci').toString('base64') },
      },
    };
    const concurrent = await Promise.all([
      send(path + '/versions', editor, next),
      send(path + '/versions', editor, next),
    ]);
    assert.deepEqual(concurrent.map((r) => r.status).sort(), [201, 409]);
    assert.equal((await read(path, member, docDetail)).title, revision.title);
    assert.equal((await send(path + '/versions/2/download', member)).status, 404);
    await read(path + '/submit', editor, changed, { expectedVersion: 2 });
    assert.equal(
      (await send(path + '/decision', admin, { expectedVersion: 2, decision: 'reject', note: '' }))
        .status,
      400,
    );
    await read(path + '/decision', admin, changed, {
      expectedVersion: 2,
      decision: 'reject',
      note: 'Ek bilgi gerekli.',
    });
    assert.equal((await read(path, member, docDetail)).versions.length, 1);
    assert.equal((await read(path, editor, docDetail)).versions[0]!.decisionNote, 'Ek bilgi gerekli.');
    await read(
      path + '/access',
      admin,
      changed,
      { access: 'department', departmentId: self.departmentId },
      'PUT',
    );
    assert.equal((await send(download, member)).status, 200);
    assert.equal((await send(download, hr)).status, 404);
    await read(path + '/access', admin, changed, { access: 'private', departmentId: null }, 'PUT');
    assert.equal((await send(download, member)).status, 404);
    assert(
      !(
        await read('/documents?q=' + encodeURIComponent(revision.title), member, pageOf(docRow))
      ).items.some((row) => row.id === doc.id),
    );
    await read(path + '/archive', editor, changed, { expectedVersion: 2 });
    assert.equal((await send(path, admin)).status, 404);
  });
  await t.test('Puantaj, tevzi, eşzamanlı düzenleme ve kişisel görünüm', async () => {
    const row = {
      employeeId: self.employeeId,
      day: '2041-02-15',
      status: 'present',
      minutes: 450,
      note: 'Saha',
      splits: [
        { centre: 'Bakım', minutes: 300 },
        { centre: 'Montaj', minutes: 150 },
      ],
    };
    assert.equal((await send('/hr/attendance', member, row)).status, 403);
    assert.equal((await send('/hr/attendance', hr, { ...row, minutes: 460 })).status, 400);
    const saved = await read('/hr/attendance', hr, changed, row);
    assert.equal((await send('/hr/attendance', hr, row)).status, 409);
    const update = {
      ...row,
      minutes: 480,
      splits: [
        { centre: 'Bakım', minutes: 360 },
        { centre: 'Montaj', minutes: 120 },
      ],
      revision: 1,
    };
    const race = await Promise.all([
      send('/hr/attendance/' + saved.id, hr, update, 'PUT'),
      send('/hr/attendance/' + saved.id, hr, update, 'PUT'),
    ]);
    assert.deepEqual(race.map((x) => x.status).sort(), [200, 409]);
    const other = (await read('/auth/session', hr, session)).user!;
    await read('/hr/attendance', hr, changed, { ...row, employeeId: other.employeeId, splits: [] });
    await read('/hr/attendance', hr, changed, {
      ...row,
      day: '2041-03-01',
      status: 'rest',
      minutes: 0,
      splits: [],
    });
    const own = await read('/hr/attendance?month=2041-02', member, pageOf(attendanceRow));
    assert.equal(own.total, 1);
    assert.equal(own.items[0]!.revision, 2);
    assert.deepEqual(own.items[0]!.splits, update.splits);
    const dist = await read('/hr/distribution?month=2041-02', admin, pageOf(distributionRow));
    assert.deepEqual(Object.fromEntries(dist.items.map((x) => [x.centre, x.minutes])), {
      Bakım: 360,
      Montaj: 120,
      Dağıtılmamış: 450,
    });
    assert.equal(
      (await read('/hr/distribution?month=2041-02', member, pageOf(distributionRow))).total,
      2,
    );
    assert.equal(
      (await read('/hr/distribution?month=2041-03', admin, pageOf(distributionRow))).total,
      0,
    );
  });
  await t.test('Kara liste geçmişi, İK yetkisi ve SGK kontrol kaydının kaynağı', async () => {
    const row = {
      name: 'Deneme Kişisi',
      reference: 'REF-TEST',
      reason: 'Test kaydı',
      since: '2041-02-01',
    };
    assert.equal((await send('/hr/blacklist', member)).status, 403);
    assert.equal((await send('/hr/blacklist', editor, row)).status, 403);
    const saved = await read('/hr/blacklist', hr, changed, row);
    assert.equal((await send('/hr/blacklist', admin, { ...row, reference: 'ref-test' })).status, 409);
    assert.equal((await read('/hr/blacklist?state=open&q=ref-test', hr, pageOf(blacklistRow))).total, 1);
    assert.equal((await send('/hr/blacklist/' + saved.id + '/lift', hr, { note: ' ' })).status, 400);
    await read('/hr/blacklist/' + saved.id + '/lift', admin, changed, { note: 'İnceleme tamamlandı' });
    const history = (await read('/hr/blacklist?state=closed', hr, pageOf(blacklistRow))).items[0]!;
    assert.equal(history.liftNote, 'İnceleme tamamlandı');
    assert(history.enteredBy && history.liftedBy);
    assert.equal((await read('/hr/blacklist?state=open', hr, pageOf(blacklistRow))).total, 0);
    const check = {
      employeeId: self.employeeId,
      checkedOn: '2041-02-12',
      status: 'pending',
      reference: 'KONTROL-03',
    };
    await read('/hr/sgk', hr, changed, check);
    assert.equal(
      (await read('/hr/sgk?q=kontrol-03&status=pending', admin, pageOf(sgkRow))).items[0]?.reference,
      check.reference,
    );
    assert.equal((await send('/hr/sgk', member)).status, 403);
  });
  await t.test('Görevlendirmeyi çalışan görebilir ve İK tamamlar', async () => {
    const row = {
      employeeId: self.employeeId,
      unit: 'Depo',
      duty: 'Malzeme sayımı',
      startDate: '2041-02-01',
      endDate: '2041-02-05',
    };
    assert.equal((await send('/hr/assignments', hr, { ...row, endDate: '2041-01-31' })).status, 400);
    const saved = await read('/hr/assignments', hr, changed, row);
    assert.equal(
      (await read('/hr/assignments?state=open&q=sayim', member, pageOf(assignmentRow))).items[0]?.id,
      saved.id,
    );
    assert.equal((await read('/hr/assignments', editor, pageOf(assignmentRow))).total, 0);
    assert.equal((await send('/hr/assignments/' + saved.id + '/finish', member, {})).status, 403);
    await read('/hr/assignments/' + saved.id + '/finish', hr, changed, {});
    assert.equal(
      (await read('/hr/assignments?state=closed', member, pageOf(assignmentRow))).items[0]?.closed,
      true,
    );
  });
  await t.test('Çevrimiçi arşivde kategori, bağlantı ve erişim denetimi', async () => {
    const link = {
      title: 'İş talimatı bağlantısı',
      url: 'https://example.org/talimat',
      categoryId: refs.categories[0]!.id,
      permissions: { access: 'private', departmentId: null },
    };
    const record = await read('/documents/online', editor, changed, link);
    assert.equal((await read('/documents/online', member, pageOf(onlineRow))).total, 0);
    assert.equal((await send('/documents/online/' + record.id, member, link, 'PUT')).status, 403);
    assert.equal(
      (await send('/documents/online', editor, { ...link, url: 'data:text/plain,deneme' })).status,
      400,
    );
    await read(
      '/documents/online/' + record.id,
      admin,
      changed,
      { ...link, permissions: { access: 'department', departmentId: self.departmentId } },
      'PUT',
    );
    const department = await read(
      '/documents/online?categoryId=' + link.categoryId + '&q=talimat',
      member,
      pageOf(onlineRow),
    );
    assert.equal(department.items[0]?.url, link.url);
    assert.equal(department.items[0]?.canEdit, false);
    await read(
      '/documents/online/' + record.id,
      editor,
      changed,
      { ...link, permissions: { access: 'company', departmentId: null } },
      'PUT',
    );
    assert.equal((await read('/documents/online', hr, pageOf(onlineRow))).total, 1);
  });
  await t.test('Ayrık imza, sürüme bağlı teslim ve arşivden geri alma', async () => {
    const content = Buffer.from('Saha teslim belgesi / birinci sürüm', 'utf8');
    const revision = {
      title: 'Teslim iş akışı denemesi',
      description: '',
      categoryId: refs.categories[0]!.id,
      note: '',
      file: { name: 'saha.txt', base64: content.toString('base64') },
    };
    const doc = await read('/documents', editor, changed, {
      revision,
      permissions: { access: 'company', departmentId: null },
    });
    const path = '/documents/' + doc.id,
      target = { documentId: doc.id, version: 1 };
    await read(path + '/submit', editor, changed, { expectedVersion: 1 });
    await read(path + '/decision', admin, changed, {
      expectedVersion: 1,
      decision: 'approve',
      note: '',
    });
    const keys = forge.pki.rsa.generateKeyPair(2048),
      cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = '01';
    cert.validity.notBefore = new Date(Date.now() - 60000);
    cert.validity.notAfter = new Date(Date.now() + 86400000);
    cert.setSubject([{ name: 'commonName', value: 'Yerel Imza Testi' }]);
    cert.setIssuer(cert.subject.attributes);
    cert.sign(keys.privateKey, forge.md.sha256.create());
    const pfx = Buffer.from(
      forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey, cert, 'test-parola')).getBytes(),
      'binary',
    );
    await assert.rejects(makeDetached(pfx, 'hatali', content));
    const cms = await makeDetached(pfx, 'test-parola', content);
    const wrong = await makeDetached(pfx, 'test-parola', Buffer.from('farkli dosya'));
    assert.equal((await send('/documents/signatures', editor, { ...target, cms: wrong })).status, 422);
    assert.equal((await send('/documents/signatures', member, { ...target, cms })).status, 403);
    const proof = await read('/documents/signatures', editor, changed, { ...target, cms });
    assert.equal((await send('/documents/signatures', editor, { ...target, cms })).status, 409);
    const proofPath = '/documents/signatures/' + proof.id + '/download';
    const signed = (await read('/documents/signatures?q=yerel', member, pageOf(signatureRow))).items[0]!;
    assert.equal(signed.version, 1);
    assert.equal(signed.archived, false);
    assert.match(signed.signer, /Yerel Imza Testi/);
    assert.deepEqual(
      Buffer.from(await (await send(proofPath, member)).arrayBuffer()),
      Buffer.from(cms, 'base64'),
    );
    assert(
      (
        await read('/documents/recipients?documentId=' + doc.id + '&version=1', editor, recipientList)
      ).some((r) => r.id === self.id),
    );
    const delivery = { ...target, recipientId: self.id, note: 'Vardiya öncesi' };
    const record = await read('/documents/deliveries', editor, changed, delivery);
    assert.equal((await send('/documents/deliveries', editor, delivery)).status, 409);
    assert.equal((await read('/documents/deliveries?state=pending', hr, pageOf(deliveryRow))).total, 0);
    const ack = '/documents/deliveries/' + record.id + '/acknowledge';
    assert.equal((await send(ack, admin, {})).status, 404);
    assert.equal(
      (await read('/documents/deliveries?state=pending', member, pageOf(deliveryRow))).items[0]
        ?.canAcknowledge,
      true,
    );
    await read(ack, member, changed, {});
    assert.equal((await send(ack, member, {})).status, 409);
    await read(path + '/versions', editor, changed, {
      expectedVersion: 1,
      revision: { ...revision, title: 'İkinci taslak' },
    });
    assert(
      (await read('/documents?status=published&q=teslim', editor, pageOf(docRow))).items.some(
        (r) => r.id === doc.id && r.version === 1,
      ),
    );
    await read(path + '/access', editor, changed, { access: 'private', departmentId: null }, 'PUT');
    assert.equal((await read('/documents/deliveries', member, pageOf(deliveryRow))).total, 0);
    assert.equal((await send(proofPath, member)).status, 404);
    assert.equal((await send('/documents/deliveries', editor, delivery)).status, 422);
    await read(path + '/archive', editor, changed, { expectedVersion: 2 });
    const archive = '/documents/archive/' + doc.id;
    assert.equal((await send(path, editor)).status, 404);
    assert.equal((await send(archive, member)).status, 404);
    assert.equal((await read(archive, admin, docDetail)).versions.length, 2);
    assert.equal(
      (await read('/documents/archive?q=ikinci', editor, pageOf(docRow))).items[0]?.id,
      doc.id,
    );
    assert.equal(
      (await read('/documents/signatures', editor, pageOf(signatureRow))).items[0]?.archived,
      true,
    );
    assert.equal(
      (await read('/documents/deliveries?state=received', editor, pageOf(deliveryRow))).items[0]
        ?.version,
      1,
    );
    assert.deepEqual(
      Buffer.from(await (await send(archive + '/versions/1/download', editor)).arrayBuffer()),
      content,
    );
    assert.equal((await send(archive + '/restore', member, {})).status, 403);
    await read(archive + '/restore', editor, changed, {});
    assert.equal((await send(archive, editor)).status, 404);
    assert.equal((await read(path, editor, docDetail)).versions.length, 2);
  });
  await t.test('İşyeri ayrımı, tekrar gönderim ve bağımsız faaliyet kapanışı', async () => {
    const ctx = await read('/organization/context', admin, z.object({ sites: z.array(changed) }));
    const central = ctx.sites[0]!.id;
    const depot = await read('/organization/workplaces', admin, changed, { name: 'Depo' });
    const reports = '/safety/workplaces/' + depot.id + '/reports';
    const actions = '/quality/workplaces/' + depot.id + '/actions';
    assert.equal((await send(reports, member)).status, 404);
    const expert = (await read('/auth/session', editor, session)).user!;
    for (const [userId, permission] of [[expert.id, 'safety'], [self.id, 'member']] as const) {
      await read('/organization/workplace-access', admin, changed, { workplaceId: depot.id, userId, permission }, 'PUT');
    }
    const input = { operationId: randomUUID(), description: 'Depo yaya yolu çizgileri silinmiş.' };
    const replay = await Promise.all([send(reports, member, input), send(reports, member, input)]);
    assert.deepEqual(replay.map(r => r.status).sort(), [200, 201]);
    const ids = await Promise.all(replay.map(async r => changed.parse(await r.json()).id));
    assert.equal(ids[0], ids[1]);
    assert.equal((await send(reports, member, { ...input, description: 'Farklı olay' })).status, 409);
    assert.equal((await read(reports, member, z.array(changed))).length, 1);
    assert.equal((await read('/safety/workplaces/' + central + '/reports', admin, z.array(changed))).length, 0);
    const readOwnReport = async () => (await read(reports + '/mine?id=' + ids[0], member, z.array(reportRow)))[0]!;
    assert.deepEqual(await read(reports + '/mine', editor, z.array(reportRow)), []);
    assert.equal((await read(reports, editor, z.array(reportRow))).length, 1);
    assert.equal((await readOwnReport()).actionStatus, null);
    const review = reports + '/' + ids[0] + '/review';
    assert.equal((await send(review, member, { assessment: 'Kontrol' }, 'PUT')).status, 403);
    await read(review, editor, changed, { assessment: 'Çizgiler yenilenmeli.' }, 'PUT');
    const plan = { reportId: ids[0], assigneeId: self.id, dueDate: '2027-01-10', plan: 'Yaya yolunu yeniden boya.' };
    const action = await read(actions, editor, changed, plan);
    assert.equal((await readOwnReport()).actionStatus, 'open');
    assert.equal((await send(actions, editor, plan)).status, 409);
    await read(actions + '/' + action.id + '/evidence', member, changed, { evidence: 'Saha turunda çizgiler kontrol edildi.' }, 'PUT');
    assert.equal((await readOwnReport()).actionStatus, 'awaiting_verification');
    assert.equal((await send(actions + '/' + action.id + '/verify', member, { verification: 'Tamam' }, 'PUT')).status, 403);
    const docs = await read('/documents?status=published', admin, pageOf(docRow));
    await read(actions + '/' + action.id + '/verify', admin, changed, { verification: 'Sahada doğrulandı.',
      document: { id: docs.items[0]!.id, version: docs.items[0]!.version } }, 'PUT');
    const final = await read(actions, member, z.array(z.object({ verification: z.string(), documentVersion: z.number() })));
    assert.equal((await readOwnReport()).actionStatus, 'closed');
    assert.equal(final[0]?.verification, 'Sahada doğrulandı.');
    await read('/organization/workplaces/' + depot.id + '/revoke', admin, changed, { userId: self.id });
    assert.equal((await send(actions, member)).status, 404);
    assert.equal((await send(reports + '/mine', member)).status, 404);
    const assignment = { employeeId: self.employeeId, startDate: '2026-12-01', endDate: null };
    const path = '/organization/workplaces/' + depot.id + '/employees';
    const period = await read(path, admin, changed, assignment);
    assert.equal((await send(path, admin, assignment)).status, 409);
    await read(path + '/' + period.id + '/end', admin, changed, { endDate: '2026-12-09' }, 'PUT');
    await read(path, admin, changed, { ...assignment, startDate: '2026-12-10' });
  });
  await t.test('Aynı oturumda iki kurumun İK, doküman, işyeri ve onay kayıtları ayrılır', async () => {
    const adminId = (await read('/auth/session', admin, session)).user!.id;
    const org = (await pool.query<{ id: number }>("INSERT INTO organizations (name) VALUES ('İkinci kurum') RETURNING id")).rows[0]!.id;
    await pool.query("INSERT INTO organization_members VALUES ($1, $2, 'admin', NULL)", [org, adminId]);
    const scope = (path: string) => path + (path.includes('?') ? '&' : '?') + 'org=' + org;
    assert.deepEqual(await (await send(scope('/integrations/filehub'),admin)).json(),{enabled:false});
    assert.equal((await send(scope('/integrations/filehub/launch'),admin,{section:'spaces'})).status,403);
    assert.equal((await send(scope('/overview'), member)).status, 403);
    assert.equal((await read(scope('/overview'), admin, overview)).activeEmployees, 0);
    assert.equal((await read(scope('/approvals'), admin, z.object({ total: z.number() }))).total, 0);
    assert.equal((await send(scope('/hr/employees/' + self.employeeId), admin)).status, 404);
    const doc = (await read('/documents?status=published', admin, pageOf(docRow))).items[0]!;
    assert.equal((await send(scope('/documents/' + doc.id + '/versions/' + doc.version + '/download'), admin)).status, 404);
    const staff = (await read('/hr/employees', admin, pageOf(employee))).items[0]!;
    const unit = await read(scope('/hr/departments'), admin, changed, { name: refs.departments[0]!.name, parentId: null });
    const copy = await read(scope('/hr/employees'), admin, changed, { ...staff, departmentId: unit.id });
    assert.equal((await send('/hr/employees/' + copy.id, admin)).status, 404);
    const foreign = await send(scope('/hr/employees'), admin, { ...staff, code: 'OTHER', email: 'other@example.org', departmentId: staff.departmentId });
    assert.equal(foreign.status, 422);
    const site = await read(scope('/organization/workplaces'), admin, changed, { name: 'Merkez' });
    assert.equal((await send('/safety/workplaces/' + site.id + '/reports', admin)).status, 404);
    assert.equal((await read(scope('/overview'), admin, overview)).activeEmployees, 1);
  });
  await t.test('Oturumu kapatma ve hesaplar arası yalıtım', async () => {
    assert.equal((await send('/auth/logout', member, {})).status, 204);
    assert.equal((await send('/overview', member)).status, 401);
    assert.equal((await send('/overview', admin)).status, 200);
  });
  await t.test('5 MB dosya sınırı ve ikili içeriğin eksiksiz indirilmesi', async () => {
    const bytes = randomBytes(maxFileBytes);
    const input = {
      revision: {
        title: 'Boyut kontrolü',
        description: '',
        categoryId: refs.categories[0]!.id,
        note: '',
        file: { name: 'ölçüm.bin', base64: bytes.toString('base64') },
      },
      permissions: { access: 'private', departmentId: null },
    };
    const doc = await read('/documents', editor, changed, input);
    const result = await send('/documents/' + doc.id + '/versions/1/download', editor);
    assert.equal(result.status, 200);
    assert.match(result.headers.get('content-disposition') ?? '', /attachment/);
    assert.deepEqual(Buffer.from(await result.arrayBuffer()), bytes);
    input.revision.file.base64 = Buffer.alloc(maxFileBytes + 1).toString('base64');
    assert([400, 422].includes((await send('/documents', editor, input)).status));
  });
  await t.test('Kurumsal giriş, güvenli çerez ve pasif personelin oturumunun kapanması', async () => {
    const employee = (
      await db
        .insert(employees)
        .values({
          code: 'PROD-TEST',
          fullName: 'Uygulama Testi',
          title: 'Uzman',
          email: 'test.profil@example.org',
          departmentId: refs.departments[0]!.id,
          startDate: '2026-01-12',
        })
        .returning()
    )[0]!;
    const password = randomBytes(24).toString('hex'),
      email = 'kurumsal@example.org';
    await db.insert(users).values({
      name: employee.fullName,
      email,
      passwordHash: await hashPassword(password),
      role: 'member',
      employeeId: employee.id,
    });
    const secureApp = createServer(
      createApp(db, { origin: 'https://portal.example.org', secure: true }),
    );
    secureApp.listen(0, '127.0.0.1');
    await once(secureApp, 'listening');
    const address = secureApp.address();
    assert(address && typeof address === 'object');
    const url = 'http://127.0.0.1:' + address.port + '/api';
    const post = (route: string, data: unknown, origin = 'https://portal.example.org') =>
      fetch(url + route, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify(data),
      });
    try {
      assert.equal(session.parse(await (await fetch(url + '/auth/session')).json()).demo, false);
      assert.equal((await post('/auth/demo', { role: 'admin' })).headers.get('set-cookie'), null);
      assert.equal((await post('/auth/login', { email, password: 'yanlis' })).status, 401);
      assert.equal(
        (await post('/auth/login', { email, password }, 'https://diger.example.org')).status,
        403,
      );
      const device = await post('/auth/mobile/login', { email, password });
      assert.equal(device.status, 200);
      assert.equal(device.headers.get('set-cookie'), null);
      const { token } = z.object({token: z.string()}).parse(await device.json());
      const mobileHeaders = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
      assert.equal((await fetch(url + '/organization/context', {headers: mobileHeaders})).status, 200);
      const signedOut = await fetch(url + '/auth/logout', {method:'POST', headers:mobileHeaders, body:'{}'});
      assert.equal(signedOut.status, 204);
      assert.equal((await fetch(url + '/organization/context', {headers: mobileHeaders})).status, 401);
      const result = await post('/auth/login', { email, password });
      assert.equal(result.status, 204);
      const cookie = result.headers.get('set-cookie');
      assert(cookie);
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /Secure/);
      assert.match(cookie, /SameSite=Strict/);
      const api = () => fetch(url + '/overview', { headers: { Cookie: cookie.split(';')[0]! } });
      assert.equal((await api()).status, 200);
      await read(
        '/hr/employees/' + employee.id,
        hr,
        changed,
        { ...employee, status: 'inactive' },
        'PUT',
      );
      assert.equal((await api()).status, 401);
      await read('/hr/employees/' + employee.id, hr, changed, { ...employee, status: 'active' }, 'PUT');
      assert.equal((await api()).status, 401);
    } finally {
      await new Promise<void>((done) => secureApp.close(() => done()));
    }
  });
});
