import { populateAccess } from './seed-suite-access.js';
import { populateCatalogue } from './seed-suite-catalogue.js';
import { randomBytes } from 'node:crypto';
import { populateQueues, seedId as key, uploadExample, waitForProcessed, type DemoPost } from './seed-suite-workflows.js';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { loadConfig } from '../config.js';
import { hashPassword } from '../lib/crypto.js';
import { RolePermissions } from '../lib/permissions.js';
import { ensureUnit } from '../access/units.js';
import { NextcloudClient } from '../nextcloud/client.js';

const cfg=loadConfig(), db=new URL(cfg.DATABASE_URL);
if(cfg.NODE_ENV!=='development' || db.hostname!=='127.0.0.1' || db.pathname!=='/meditech_demo' ||
   new URL(cfg.NEXTCLOUD_URL).hostname!=='127.0.0.1' || !cfg.ERP_AUTH_ENABLED) throw new Error('Yalnızca yalıtılmış birleşik demo kullanılabilir.');
const profiles=z.array(z.object({role:z.enum(['admin','hr','member','editor']),sub:z.uuid(),tenantId:z.uuid(),email:z.email().endsWith('@ornek.invalid'),name:z.string()})).length(4).parse(JSON.parse(process.env.DEMO_IDENTITIES || '[]'));
const password=z.string().min(32).parse(process.env.MEDITECH_DEMO_PASSWORD);
const host=new URL(cfg.PUBLIC_APP_URL).origin;
async function session(username:string) {
  const auth=await fetch(host+'/api/auth/login',{method:'POST',headers:{origin:cfg.PUBLIC_APP_URL,'content-type':'application/json'},body:JSON.stringify({username,password})});
  if(!auth.ok) throw new Error('Örnek hesap girişi '+username+' HTTP '+auth.status+' '+await auth.text());
  const {csrfToken}=await auth.json() as {csrfToken:string};
  const cookie=auth.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ');
  return async <T=unknown>(url:string, data:unknown={})=>{
    const form=data instanceof FormData;
    const r=await fetch(host+url,{method:'POST',headers:{origin:cfg.PUBLIC_APP_URL,cookie,'x-csrf-token':csrfToken,...(!form?{'content-type':'application/json'}:{})},body:form?data:JSON.stringify(data)});
    if(!r.ok) throw new Error(url+' HTTP '+r.status+' '+(await r.text()).slice(0,650));
    return (r.status===204?null:await r.json()) as T;
  };
}
async function enhance(admin:DemoPost,reviewer:DemoPost,spaceId:string) {
  for(const [version,apply] of [[2,()=>populateCatalogue(admin,spaceId)],[3,()=>populateAccess(admin,spaceId)],[4,()=>populateQueues(admin,reviewer,spaceId)]] as const) {
    const key='local.meditech.fixture.v'+version;
    if(await prisma.systemSetting.findUnique({where:{key}})) continue;
    await apply(); await prisma.systemSetting.create({data:{key,value:true}});
  }
}
async function run(){
  const ids={} as Record<typeof profiles[number]['role'],string>;
  for(const profile of profiles){
    const username='demo.'+profile.role;
    const mapped=await prisma.user.findUnique({where:{username}});
    if(mapped && (mapped.erpUserId!==profile.sub || mapped.erpTenantId!==profile.tenantId)) throw new Error('Farklı örnek kurum ile eşlenmiş hesap: '+username);
    const account=mapped??await prisma.user.create({data:{username,email:profile.email,displayName:profile.name,
      passwordHash:await hashPassword(randomBytes(32).toString('hex')),role:profile.role==='admin'?'SYSTEM_ADMIN':'USER',
      erpUserId:profile.sub,erpTenantId:profile.tenantId,mustChangePassword:false}});
    ids[profile.role]=account.id;
  }
  if(await prisma.systemSetting.findUnique({where:{key:'local.meditech.fixture.v4'}})) {console.log('Örnek kayıtlar mevcut.');return;}
  const core=await prisma.systemSetting.findUnique({where:{key:'local.meditech.fixture.v1'}});
  if(core) {
    const plan=await prisma.internalAuditPlan.findUniqueOrThrow({where:{id:key(12)}});
    const [admin,reviewer]=await Promise.all([session('demo.admin'),session('demo.hr')]);
    await enhance(admin,reviewer,plan.spaceId);
    return;
  }
  const fixture=await prisma.systemSetting.upsert({where:{key:'local.meditech.fixture.date'},update:{},create:{key:'local.meditech.fixture.date',value:new Date().toISOString().slice(0,10)}});
  const day=(n:number)=>new Date(new Date(String(fixture.value)).getTime()+n*86400000).toISOString().slice(0,10);
  const [admin,editor,reviewer]=await Promise.all([session('demo.admin'),session('demo.editor'),session('demo.hr')]);
  const setup=await admin<{departments:{id:string;department:string}[];intake:{id:string}}>('/api/dms/departments',{names:['Kalite','Saha'],quotaBytes:String(1024**3)});
  const spaceId=setup.departments.find(s=>s.department==='Kalite')!.id;
  for(const area of [spaceId,setup.intake.id,...setup.departments.filter(s=>s.id!==spaceId).map(s=>s.id)]) {
    for(const [r,role] of [['editor','REVIEWER'],['hr','MANAGER'],['member','CONTRIBUTOR']] as const) {
      await prisma.spaceMember.upsert({where:{spaceId_userId:{spaceId:area,userId:ids[r]}},update:{},create:{spaceId:area,userId:ids[r],role,permissions:RolePermissions[role]}});
    }
  }
  const unit=await ensureUnit('Kalite');
  await prisma.sharedSpace.update({where:{id:spaceId},data:{unitId:unit.id}});
  for(const [role,key] of [['hr','SORUMLU'],['editor','MUDUR'],['member','ASISTAN']] as const){
    const grant=await prisma.accessRole.findUniqueOrThrow({where:{key}});
    const scope={userId:ids[role],unitId:unit.id,roleId:grant.id};
    if(!await prisma.userRoleAssignment.findFirst({where:{...scope,revokedAt:null}})) await prisma.userRoleAssignment.create({data:{...scope,reason:'Birleşik yerel demo'}});
  }
  const nc=new NextcloudClient(cfg), space=await prisma.sharedSpace.findUniqueOrThrow({where:{id:spaceId}});
  await nc.putFile(space.nextcloudMountPoint!,'Vardiya-notu.txt',Buffer.from('Örnek vardiya devri ve ekipman kontrolü.'),'text/plain');
  const doc=await uploadExample(admin,spaceId,1,'Hat ölçüm ve kalibrasyon kaydı'), draft=await uploadExample(admin,spaceId,2,'Vardiya kontrol formu');
  await uploadExample(admin,setup.intake.id,3,'İncelenecek saha yazısı');
  const path='/api/dms/documents/'+doc.id;
  const state=()=>prisma.document.findUniqueOrThrow({where:{id:doc.id}});
  await waitForProcessed(doc.versionId);
  if((await state()).status==='DRAFT') {
    await admin(path+'/distribution',{revision:(await state()).revision,userIds:[ids.member,ids.hr],unitIds:[],reviewDays:180,readDays:7});
    await admin(path+'/submit',{revision:(await state()).revision});
  }
  if((await state()).status==='REVIEW') await reviewer(path+'/forward',{revision:(await state()).revision});
  if((await state()).status==='CONTROL_PENDING') await reviewer(path+'/control',{revision:(await state()).revision});
  if(!(await state()).releasedVersionId) await editor(path+'/decision',{revision:(await state()).revision,action:'approve'});
  const draftState=()=>prisma.document.findUniqueOrThrow({where:{id:draft.id}});
  if(!await prisma.documentTaskBatch.findFirst({where:{documentId:draft.id}}))
    await admin('/api/dms/documents/'+draft.id+'/tasks',{revision:(await draftState()).revision,userIds:[ids.hr],unitIds:[],policy:'ALL',note:'Vardiya formunu kontrol edin.'});
  if(!await prisma.savedDocumentView.findFirst({where:{ownerId:ids.admin,name:'Örnek proje belgeleri'}}))
    await admin('/api/dms/views',{name:'Örnek proje belgeleri',spaceId,filters:{q:'Vardiya'}});
  const quality='/api/quality';
  await admin(quality+'/audit-checklists',{id:key(10),versionId:key(11),spaceId,title:'Saha kontrol listesi',previousSequence:0,questions:['Ölçüm etiketi geçerli mi?','Ekipman teslimi kayıtlı mı?']});
  await admin(quality+'/audit-plans',{id:key(12),spaceId,title:'Hat bakım iç denetimi',scope:'Hat ölçüm ekipmanı',scheduledOn:day(0),auditorId:ids.admin,checklistVersionId:key(11)});
  await admin(quality+'/findings',{id:key(13),spaceId,title:'Ölçüm etiketi güncellenmeli',description:'Kurgusal saha denetiminde eski etiket görüldü.',planId:key(12),questionPosition:1,assigneeId:ids.hr,dueAt:day(5)});
  const issue=await admin<{id:string}>(quality+'/findings/'+key(13)+'/case',{ownerId:ids.admin,dueAt:day(9)});
  const record=await prisma.qualityCase.findUniqueOrThrow({where:{id:issue.id}});
  if(record.status==='OPEN') await admin(quality+'/cases/'+issue.id+'/transitions',{kind:'plan',revision:record.revision,rootCause:'Kontrol periyodu kayda alınmamış.',description:'Tüm cihaz etiketlerini kontrol et.',assigneeId:ids.hr,dueAt:day(-1)});
  await admin(quality+'/complaints',{id:key(15),spaceId,company:'Örnek Ray A.Ş.',referenceKind:'PROJECT',reference:'DEMO-HAT-01',channel:'PHONE',title:'Saha raporu gecikti',description:'Kurgusal müşteri saha raporunu bekliyor.',receivedOn:day(-4),responseDueOn:day(-1),ownerId:ids.hr,teamIds:[ids.editor]});
  await admin(quality+'/devices',{id:key(16),spaceId,name:'Hat ölçüm saati',serial:'DEMO-OLC-01',location:'Örnek atölye',ownerId:ids.hr,unit:'mm',lowerLimit:0,upperLimit:1,intervalDays:90,firstDueOn:day(0)});
  await admin(quality+'/devices/'+key(16)+'/calibrations',{id:key(17),measuredOn:day(0),value:0.12,useDecision:'USE',note:'Örnek kalibrasyon ölçümü',certificateId:doc.versionId});
  await admin(quality+'/suppliers',{id:key(18),spaceId,name:'Örnek Ölçüm Ltd.',code:'DEMO-TED-01'});
  await admin(quality+'/supplier-rubrics',{id:key(19),spaceId,validFrom:day(-90),criteria:[{label:'Ürün kalitesi',weight:60},{label:'Teslim',weight:40}],approveAt:85,conditionAt:60});
  await admin(quality+'/suppliers/'+key(18)+'/assessments',{id:key(20),rubricId:key(19),periodStart:day(-30),periodEnd:day(-1),decidedOn:day(0),scores:[90,85],note:'Örnek dönem değerlendirmesi',caseIds:[]});
  if(!await prisma.archiveJob.findFirst({where:{spaceId,requestedById:ids.admin}})) await admin('/api/spaces/'+spaceId+'/archives');
  await prisma.systemSetting.create({data:{key:'local.meditech.fixture.v1',value:true}});
  await enhance(admin,reviewer,spaceId);
  console.log('FileHub belge, kabul, denetim, dağıtım, DÖF, şikâyet, kalibrasyon ve tedarikçi örnekleri hazır.');
}
try {await run();} finally {await prisma.$disconnect();}
