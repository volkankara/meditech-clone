import { z } from "zod";
import { createActivityAudit } from "./audit.js";
import { prisma } from "../lib/prisma.js";

export const bindingInput=z.tuple([z.uuid(),z.uuid(),z.uuid(),z.string().trim().min(4).max(400)]);
/** Operator-only prerequisite for the existing exact ERP binding. Never determines a role from an email. */
export async function bindMeditechIdentity(input:z.infer<typeof bindingInput>) {
  const [id,sub,tenant,reason]=bindingInput.parse(input);
  return prisma.$transaction(async tx => {
    const account=await tx.user.findUniqueOrThrow({where:{id}});
    if (account.deletedAt || account.status!=="ACTIVE") throw new Error("Etkin FileHub hesabı gerekir.");
    if (account.erpUserId===sub && account.erpTenantId===tenant) return false;
    const changed=await tx.user.updateMany({where:{id,status:"ACTIVE",deletedAt:null,erpUserId:null,erpTenantId:null},
      data:{erpUserId:sub,erpTenantId:tenant,passwordResetPending:false,mustChangePassword:false}});
    if(changed.count!==1) throw new Error("Hesap başka bir kimliğe bağlı. Bağlantı değiştirilmedi.");
    await tx.passwordResetToken.updateMany({where:{userId:id,usedAt:null,revokedAt:null},data:{revokedAt:new Date()}});
    await tx.session.updateMany({where:{userId:id,revokedAt:null},data:{revokedAt:new Date()}});
    await createActivityAudit({action:"MEDITECH_IDENTITY_BOUND",objectType:"user",objectId:id,objectName:account.username,reason,
      actorRole:"DEPLOYMENT_OPERATOR",metadata:{source:"operator-cli",subject:sub,tenant}},tx);
    return true;
  });
}
