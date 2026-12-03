import { loadConfig } from "../config.js";
import { hashPassword } from "../lib/crypto.js";
import { prisma } from "../lib/prisma.js";

loadConfig();
const [usernameArg, displayNameArg, passwordArg, emailArg] = process.argv.slice(2);
if (!usernameArg || !displayNameArg || !passwordArg) {
  throw new Error("Kullanım: npm run admin:create -- <username> <display-name> <password> [email]");
}
if (passwordArg.length < 12) throw new Error("Admin parolası en az 12 karakter olmalıdır.");

const username = usernameArg.trim().toLocaleLowerCase("tr-TR");
const admin = await prisma.user.upsert({
  where: { username },
  create: { username, displayName: displayNameArg, email: emailArg, passwordHash: await hashPassword(passwordArg), role: "SYSTEM_ADMIN" },
  update: { displayName: displayNameArg, email: emailArg, passwordHash: await hashPassword(passwordArg), role: "SYSTEM_ADMIN", status: "ACTIVE", passwordChangedAt: new Date() },
});
await prisma.session.updateMany({ where: { userId: admin.id, revokedAt: null }, data: { revokedAt: new Date() } });
process.stdout.write(`Admin hazır: ${admin.username}\n`);
await prisma.$disconnect();
