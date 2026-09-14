// Organizasyon birimleri: departman ortak alanları birimle eşlenir. Departman adı alan kurulumunda verilir;
// aynı adlı birim yoksa oluşturulur, böylece rol atamaları ve iş akışları birim kimliğine bağlanabilir.
import { prisma } from "../lib/prisma.js";
import { invalidateUnitCache } from "./subject.js";

export async function ensureUnit(name: string): Promise<{ id: string; name: string }> {
  const trimmed = name.trim();
  const existing = await prisma.organizationUnit.findUnique({ where: { name: trimmed }, select: { id: true, name: true } });
  if (existing) return existing;
  const created = await prisma.organizationUnit.create({ data: { name: trimmed }, select: { id: true, name: true } });
  invalidateUnitCache();
  return created;
}
