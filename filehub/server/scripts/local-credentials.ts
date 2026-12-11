import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const schema = z.record(z.string(), z.string().min(1));
export type Credentials = z.infer<typeof schema>;
export const credentialsFile = (name: string) => path.resolve(process.env.FILEHUB_LOCAL_HOME || ".local", name);
export const newPassword = () => "Fh!" + randomBytes(15).toString("base64url") + "9a";

export async function loadCredentials(file: string): Promise<Credentials> {
  try { return schema.parse(JSON.parse(await readFile(file, "utf8"))); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return {}; throw error; }
}
export async function saveCredentials(file: string, values: Credentials) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(values, null, 2) + "\n", { mode: 0o600 });
  await chmod(file, 0o600);
}
