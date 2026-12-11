import { setTimeout as delay } from 'node:timers/promises';
import { prisma } from '../lib/prisma.js';

export type DemoPost=<T=unknown>(url:string,data?:unknown)=>Promise<T>;
export const seedId=(n:number)=>'5db604b6-43ca-4001-8100-'+n.toString(16).padStart(12,'0');
export async function uploadExample(post:DemoPost, spaceId:string,n:number,title:string) {
  const form=new FormData();form.set('spaceId',spaceId);form.set('uploadId',seedId(n));
  form.set('metadata',JSON.stringify({title,type:'Diğer',project:'Deneme hattı'}));
  form.set('file',new Blob([title+'\nYerel örnek kaydı. Ölçüm ve teslim bilgileri kurgusaldır.'],{type:'text/plain'}),'ornek-'+n+'.txt');
  return post<{id:string;versionId:string}>('/api/dms/documents',form);
}
export async function waitForProcessed(id:string) {
  for(let i=0;i<90;i++) {
    const v=await prisma.documentVersion.findUniqueOrThrow({where:{id}});
    if(v.processing==='READY') return v;
    if(v.processing==='FAILED' || i===89) throw new Error('Örnek belge işlenemedi: '+v.processing);
    await delay(500);
  }
  throw new Error('Dosya işlenemedi.');
}
export async function populateQueues(admin:DemoPost,reviewer:DemoPost,spaceId:string) {
  for (const [n,title,approval] of [[5,'Teknik inceleme bekleyen yağlama planı',false],[6,'Onay bekleyen bakım teslim tutanağı',true]] as const) {
    const doc=await uploadExample(admin,spaceId,n,title);await waitForProcessed(doc.versionId);
    const state=()=>prisma.document.findUniqueOrThrow({where:{id:doc.id}});
    const path='/api/dms/documents/'+doc.id;let current=await state();
    if(current.status==='DRAFT') {await admin(path+'/submit',{revision:current.revision});current=await state();}
    if(approval && current.status==='REVIEW') {await reviewer(path+'/forward',{revision:current.revision});current=await state();}
    if(approval && current.status==='CONTROL_PENDING') await reviewer(path+'/control',{revision:current.revision});
  }
  const template=await prisma.documentTemplate.findFirstOrThrow({where:{name:'Örnek saha yazısı'},include:{versions:{orderBy:{version:'desc'},take:1}}});
  const v=template.versions[0], title='Şablondan üretilen saha teslim yazısı';
  await admin('/api/dms/templates/'+template.id+'/generate',{spaceId,requestId:seedId(7),templateVersionId:v.id,
    metadata:{title,type:'Diğer',typeSchemaId:v.typeSchemaId,company:'Örnek Ray A.Ş.',project:'Deneme hattı'}});
}
