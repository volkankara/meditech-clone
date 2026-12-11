// Run only from the trusted FileHub operator shell with its own DATABASE_URL.
import { bindingInput, bindMeditechIdentity } from "../services/meditech-identity.js";
import { prisma } from "../lib/prisma.js";

async function main() {
  const input = bindingInput.safeParse(process.argv.slice(2));
  if (!input.success) throw new Error('Kullanım: npm run meditech:bind -- FILEHUB_USER_UUID MEDITECH_SUB MEDITECH_TENANT "İşlem gerekçesi"');
  const changed = await bindMeditechIdentity(input.data);
  console.log(changed ? "Kimlik bağlandı. Eski oturumlar iptal edildi. FileHub rol ve izinleri korundu." : "Mevcut eşleme doğrulandı.");
}
try { await main(); } catch(error) { console.error(error instanceof Error ? error.message : "Kimlik eşlenemedi."); process.exitCode=1; }
finally { await prisma.$disconnect(); }
