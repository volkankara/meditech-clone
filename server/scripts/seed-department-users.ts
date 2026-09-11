import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { loadConfig } from "../config.js";
import { hashPassword } from "../lib/crypto.js";
import { RolePermissions } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";

// Sistem yöneticisine ait, `department` alanı dolu her ortak alana beş ünvanlı yerel test kullanıcısı bağlar.
// Ünvanlar alan rollerine eşlenir; böylece belge onay akışı hiyerarşik olarak denenebilir:
//   asistan  → CONTRIBUTOR (yükler)              uzman   → EDITOR   (düzenler, onaya gönderir)
//   sorumlu  → REVIEWER    (onaylar / reddeder)  müdür   → MANAGER  (tam yetki)
// Alan oluşturmaz; departman alanı yoksa uyarıp çıkar. Parolalar yalnız .local/department-user-credentials.json
// dosyasında tutulur: mevcut hesabın parolasına dokunulmaz, dosyada kaydı yoksa yeni parola üretilip hesaba yazılır.

const credentialsPath = path.resolve(".local/department-user-credentials.json");

const titles = [
  { key: "mudur", label: "Müdürü", role: "MANAGER" },
  { key: "sorumlu", label: "Sorumlusu", role: "REVIEWER" },
  { key: "uzman1", label: "Uzmanı", role: "EDITOR" },
  { key: "uzman2", label: "Uzmanı", role: "EDITOR" },
  { key: "asistan", label: "Asistanı", role: "CONTRIBUTOR" },
] as const;

// Görünen adlar deterministik üretilir; 50 kullanıcıya kadar ad-soyad çifti tekrar etmez.
const firstNames = ["Ahmet", "Ayşe", "Mehmet", "Fatma", "Mustafa", "Emine", "Ali", "Hatice", "Hüseyin", "Zeynep", "İbrahim", "Elif", "Hasan", "Meryem", "Osman", "Merve", "Yusuf", "Büşra", "Murat", "Esra", "Ömer", "Kübra", "Halil", "Derya", "Serkan"];
const surnames = ["Yılmaz", "Kaya", "Demir", "Şahin", "Çelik", "Yıldız", "Aydın", "Öztürk", "Arslan", "Doğan", "Kılıç", "Aslan", "Çetin", "Kara", "Koç", "Kurt", "Özdemir", "Polat", "Korkmaz", "Erdoğan"];

const turkishLetters: Record<string, string> = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", Ç: "c", Ğ: "g", İ: "i", I: "i", Ö: "o", Ş: "s", Ü: "u" };

/** "İnsan Kaynakları" → "insan-kaynaklari"; kullanıcı adı kuralına (harf, sayı, nokta, tire, alt çizgi) uyar. */
function slugify(value: string): string {
  return value
    .split("")
    .map((char) => turkishLetters[char] ?? char)
    .join("")
    .toLocaleLowerCase("en-US")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

type Credentials = Record<string, string>;

function newPassword(): string {
  return `Fh!${randomBytes(15).toString("base64url")}9a`;
}

async function loadCredentials(): Promise<Credentials> {
  try {
    return JSON.parse(await readFile(credentialsPath, "utf8")) as Credentials;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return {};
  }
}

async function saveCredentials(credentials: Credentials): Promise<void> {
  await mkdir(path.dirname(credentialsPath), { recursive: true });
  await writeFile(credentialsPath, `${JSON.stringify(credentials, null, 2)}\n`, { mode: 0o600 });
  await chmod(credentialsPath, 0o600);
}

async function departmentSpaces() {
  const spaces = await prisma.sharedSpace.findMany({
    where: { kind: "SHARED", department: { not: null }, deletedAt: null, closedAt: null, provisioningStatus: "ACTIVE", owner: { role: "SYSTEM_ADMIN" } },
    select: { id: true, name: true, department: true },
    orderBy: { createdAt: "asc" },
  });
  const byDepartment = new Map<string, (typeof spaces)[number]>();
  for (const space of spaces) {
    const department = space.department!;
    if (byDepartment.has(department)) {
      console.warn(`Uyarı: "${department}" departmanı için birden çok alan var; "${space.name}" atlandı.`);
      continue;
    }
    byDepartment.set(department, space);
  }
  return [...byDepartment.values()];
}

async function main() {
  const config = loadConfig();
  if (config.NODE_ENV === "production") throw new Error("Departman kullanıcı seed'i production ortamında çalıştırılamaz.");

  const departments = await departmentSpaces();
  if (departments.length === 0) {
    console.log("Sistem yöneticisine ait departman alanı yok; departman kullanıcısı oluşturulmadı.");
    return;
  }

  const credentials = await loadCredentials();
  const generated = new Set<string>();
  let created = 0;
  let updated = 0;
  let nameIndex = 0;

  for (const space of departments) {
    const slug = slugify(space.department!);
    const usernames: string[] = [];
    for (const title of titles) {
      const username = `${slug}.${title.key}`;
      const email = `${username}@buray.com`;
      const fullName = `${firstNames[nameIndex % firstNames.length]} ${surnames[(nameIndex * 7) % surnames.length]}`;
      nameIndex += 1;
      const displayName = `${fullName} (${space.department} ${title.label})`;

      if (!credentials[username]) {
        credentials[username] = newPassword();
        generated.add(username);
      }
      const existing = await prisma.user.findUnique({ where: { username }, select: { id: true } });
      const passwordHash = !existing || generated.has(username) ? await hashPassword(credentials[username]) : undefined;
      const user = existing
        ? await prisma.user.update({
          where: { id: existing.id },
          data: { displayName, email, status: "ACTIVE", lockedUntil: null, failedLoginCount: 0, mustChangePassword: false, passwordResetPending: false, ...(passwordHash ? { passwordHash } : {}) },
          select: { id: true },
        })
        : await prisma.user.create({
          data: { username, email, displayName, passwordHash: passwordHash!, role: "USER", status: "ACTIVE" },
          select: { id: true },
        });
      if (existing) updated += 1;
      else created += 1;

      // Her kullanıcı yalnız kendi departman alanına üyedir; rol ve izin bitleri ünvandan gelir.
      const permissions = RolePermissions[title.role];
      await prisma.spaceMember.upsert({
        where: { spaceId_userId: { spaceId: space.id, userId: user.id } },
        create: { spaceId: space.id, userId: user.id, role: title.role, permissions },
        update: { role: title.role, permissions },
      });
      usernames.push(username);
    }
    console.log(`${space.department}: ${usernames.join(", ")}`);
  }

  await saveCredentials(credentials);
  console.log(`Departman kullanıcıları hazır: ${departments.length} departman, ${created} yeni, ${updated} güncellenen hesap (departman başına ${titles.length}).`);
  console.log(`Kimlik bilgileri yalnız yerelde tutuluyor: ${credentialsPath}`);
}

await main().finally(async () => prisma.$disconnect());
