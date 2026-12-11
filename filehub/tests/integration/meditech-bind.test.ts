import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import test from "node:test";
import { prisma } from "../../server/lib/prisma.js";
import { bindMeditechIdentity } from "../../server/services/meditech-identity.js";

test("Meditech operatör eşlemesi izinleri korur, oturumları ve eski sıfırlama kodlarını iptal eder", async t=>{
  t.after(()=>prisma.$disconnect());
  const sub=randomUUID(), tenant=randomUUID(), token=()=>randomBytes(32).toString("hex"), expiresAt=new Date(Date.now()+60000);
  const a=await prisma.user.create({data:{username:"bind."+sub,displayName:"Bağlantı örneği",passwordHash:"fixture",role:"USER",passwordResetPending:true}});
  await prisma.session.create({data:{userId:a.id,tokenHash:token(),csrfTokenHash:token(),expiresAt}});
  await prisma.passwordResetToken.create({data:{userId:a.id,tokenHash:token(),expiresAt}});
  const input:[string,string,string,string]=[a.id,sub,tenant,"Yerel kabul kontrolü"];
  assert.ok(await bindMeditechIdentity(input));
  assert.equal(await bindMeditechIdentity(input),false);
  await assert.rejects(bindMeditechIdentity([a.id,randomUUID(),tenant,input[3]]));
  const user=await prisma.user.findUniqueOrThrow({where:{id:a.id}});
  assert.equal(user.role,"USER"); assert.equal(user.erpUserId,sub); assert.equal(user.passwordResetPending,false);
  assert.equal(await prisma.session.count({where:{userId:a.id,revokedAt:null}}),0);
  assert.equal(await prisma.passwordResetToken.count({where:{userId:a.id,revokedAt:null}}),0);
  assert.equal(await prisma.activityLog.count({where:{objectId:a.id,action:"MEDITECH_IDENTITY_BOUND"}}),1);
  await prisma.user.update({where:{id:a.id},data:{status:"DISABLED"}});
  await assert.rejects(bindMeditechIdentity(input));
});
