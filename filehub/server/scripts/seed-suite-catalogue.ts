import { waitForProcessed, type DemoPost } from './seed-suite-workflows.js';
import { prisma } from '../lib/prisma.js';
import { templateDocx } from '../../scripts/fixtures/template-docx.js';

export async function populateCatalogue(admin:DemoPost, spaceId:string) {
  const document = (title:string) => prisma.document.findFirstOrThrow({where:{spaceId,title}});
  const draft=await document('Vardiya kontrol formu'), approved=await document('Hat ölçüm ve kalibrasyon kaydı');
  const route='/api/dms/documents/';
  if(!await prisma.documentRelation.findFirst({where:{sourceDocumentId:draft.id,targetDocumentId:approved.id,removedAt:null}})) {
    await admin(route+draft.id+'/relations',{targetDocumentId:approved.id,kind:'REFERENCES',sourceRevision:draft.revision,targetRevision:approved.revision});
  }
  const note='Vardiya değişiminden önce ölçüm kaydını karşılaştırın.';
  if(!await prisma.documentComment.findFirst({where:{documentId:draft.id,body:note}}))
    await admin(route+draft.id+'/comments',{kind:'NOTE',body:note});
  const label='ÖRNEK-01';
  if(!await prisma.releasePaperCopy.findFirst({where:{versionId:approved.releasedVersionId!,label}}))
    await admin(route+approved.id+'/distribution/copies',{versionId:approved.releasedVersionId,label,location:'Örnek atölye panosu'});

  const form=new FormData(); form.set('spaceId',spaceId); form.set('uploadId','5db604b6-43ca-4001-8100-000000000004');
  form.set('metadata',JSON.stringify({title:'Kurumsal yazı şablon kaynağı',type:'Diğer',project:'Deneme hattı'}));
  form.set('file',new Blob([new Uint8Array(templateDocx())],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}),'ornek-yazi.docx');
  const {versionId}=await admin<{versionId:string}>(route.slice(0,-1),form);
  const version=await waitForProcessed(versionId);
  const schema=await prisma.documentTypeSchema.findUniqueOrThrow({where:{id:version.typeSchemaId!}});
  const name='Örnek saha yazısı';
  if(!await prisma.documentTemplate.findFirst({where:{name}}))
    await admin('/api/admin/dms/templates',{name,sourceVersionId:versionId,typeSchemaId:schema.id,bindings:{firma:'company',numara:'number',konu:'title'},active:true});
  if(!await prisma.retentionPolicy.findUnique({where:{typeId:schema.typeId}}))
    await admin('/api/admin/dms/retention-policies',{name:'Yıllık saha kaydı incelemesi',typeId:schema.typeId,active:true,
      rule:{basis:'CREATED',disposition:'REVIEW',retentionDays:365,requiredApprovals:2}});
  const policy=await prisma.retentionPolicy.findUniqueOrThrow({where:{typeId:schema.typeId},include:{schemas:{orderBy:{version:'desc'},take:1}}});
  const fresh=await document(approved.title);
  if(!fresh.retentionSchemaId) await admin(route+fresh.id+'/retention',{revision:fresh.revision,schemaId:policy.schemas[0].id,reason:'Örnek yıllık bakım kaydı incelemesi'});
}
