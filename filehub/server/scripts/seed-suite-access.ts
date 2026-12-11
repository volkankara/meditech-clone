import { randomBytes } from 'node:crypto';
import { prisma } from '../lib/prisma.js';

import type { DemoPost } from './seed-suite-workflows.js';
export async function populateAccess(admin:DemoPost, spaceId:string) {
  const space=await prisma.sharedSpace.findUniqueOrThrow({where:{id:spaceId}});
  const hr=await prisma.user.findUniqueOrThrow({where:{username:'demo.hr'}});
  const member=await prisma.user.findUniqueOrThrow({where:{username:'demo.member'}});
  const role=await prisma.accessRole.findUniqueOrThrow({where:{key:'SORUMLU'},include:{permissions:true}});
  const permission=role.permissions.find(p=>p.permission==='document.view') ??
    role.permissions.find(p=>p.permission==='document.view_history');
  if(!permission) throw new Error('Örnek vekâlet için salt okuma izni bulunamadı.');
  const reason='Örnek vardiya teslimi için süreli okuma vekâleti';
  if(!await prisma.accessDelegation.findFirst({where:{fromUserId:hr.id,toUserId:member.id,reason}}))
    await admin('/api/admin/access/delegations',{fromUserId:hr.id,toUserId:member.id,roleId:role.id,unitId:space.unitId,
      permissions:[permission.permission],startsAt:new Date(Date.now()-60000).toISOString(),endsAt:new Date(Date.now()+7*86400000).toISOString(),reason});
  // The suite validates the local Nextcloud double before reaching this code. No share is sent to an external recipient.
  const path='Vardiya-notu.txt';
  if(!await prisma.publicShare.findFirst({where:{spaceId,path}}))
    await admin('/api/spaces/'+spaceId+'/public-shares',{path,password:randomBytes(24).toString('base64url'),
      allowDownload:true,allowUpload:false,expiresOn:new Date(Date.now()+7*86400000).toISOString().slice(0,10)});
}
