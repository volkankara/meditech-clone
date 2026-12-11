// Yerel doğrulama yığını: gömülü PostgreSQL, Nextcloud test çifti, Prisma migration, yönetici + persona + departman kullanıcısı seed,
// Fastify API ve isteğe bağlı olarak vinext geliştirme sunucusu. Docker gerektirmez. Entegrasyon ve E2E
// testleri bu yığın üzerinde çalışır; üretim ortamı için değildir.
// Tek bir test yöneticisi vardır: kimliği ortam değişkeni > .local/stack.config.json > varsayılan sırasıyla belirlenir,
// her açılışta yeni hesap açılmaz, aynı hesap upsert edilir ve bilgileri giriş ekranında gösterilmek üzere API'ye
// (DEV_LOGIN_HINT_USERNAME / DEV_LOGIN_HINT_PASSWORD) iletilir.
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertPortsAvailable } from "./local-ports.mjs";
import { stopOwnedProcess } from "./local-processes.mjs";
import { startLocalPostgres } from "./local-postgres.mjs";

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Paket "exports" alanları bu iç dosyaları dışa açmadığından doğrudan dosya yolu kullanılır.
const binary = (relativePath) => {
  const resolved = path.join(projectRoot, "node_modules", relativePath);
  if (!existsSync(resolved)) throw new Error(`${relativePath} bulunamadı; önce npm install çalıştırın.`);
  return resolved;
};
export const cli = {
  tsx: binary("tsx/dist/cli.mjs"),
  prisma: binary("prisma/build/index.js"),
  vinext: binary("vinext/dist/cli.js"),
  playwright: binary("@playwright/test/cli.js"),
};

// Makineye özel, git tarafından izlenmeyen yığın ayarları (.local/ dizini .gitignore içindedir). Şimdilik yalnız
// adminUsername ve adminPassword okunur; ortam değişkenleri dosyadaki değerleri geçersiz kılar.
const localHome = path.resolve(process.env.FILEHUB_LOCAL_HOME || path.join(projectRoot, '.local'));
export const localConfigPath = path.join(localHome, 'stack.config.json');

function readLocalConfig() {
  if (!existsSync(localConfigPath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(localConfigPath, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    throw new Error(`${localConfigPath} okunamadı: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const localConfig = readLocalConfig();
const localString = (key) => (typeof localConfig[key] === "string" && localConfig[key].trim() ? localConfig[key].trim() : undefined);

export const defaults = {
  pgPort: Number(process.env.FILEHUB_LOCAL_PG_PORT ?? 5433),
  apiPort: Number(process.env.FILEHUB_LOCAL_API_PORT ?? 4100),
  webPort: Number(process.env.FILEHUB_LOCAL_WEB_PORT ?? 3002),
  nextcloudPort: Number(process.env.FILEHUB_LOCAL_NEXTCLOUD_PORT ?? 8081),
  // Tek test yöneticisi: her açılışta bu hesap upsert edilir, ikinci bir yönetici açılmaz.
  adminUsername: process.env.SYSTEM_ADMIN_TEST_USERNAME || localString("adminUsername") || "admin",
  adminPassword: process.env.SYSTEM_ADMIN_TEST_PASSWORD || localString("adminPassword") || "LocalAdmin!2026Start",
  databaseName: "filehub",
};

// Küme, projenin git tarafından izlenmeyen .local/ dizininde tutulur. AppData altı bilerek kullanılmaz: Windows,
// paketli uygulamalardan (ör. Store'dan kurulan Claude) başlatılan süreçlerin AppData yazmalarını uygulamaya özel
// bir kopyaya yönlendirir; aynı yol farklı terminallerde farklı veritabanlarına çıkar.
export function dataDirectory() {
  if (process.env.FILEHUB_LOCAL_PG_DIR) return process.env.FILEHUB_LOCAL_PG_DIR;
  return path.join(localHome, "postgres");
}

export function stackEnvironment(options = {}) {
  const settings = { ...defaults, ...options };
  return {
    ...process.env,
    NODE_ENV: "development",
    HOST: "127.0.0.1",
    PORT: String(settings.apiPort),
    FILEHUB_API_URL: `http://127.0.0.1:${settings.apiPort}`,
    DATABASE_URL: `postgresql://filehub:filehub-local@127.0.0.1:${settings.pgPort}/${settings.databaseName}?schema=public`,
    NEXTCLOUD_URL: `http://127.0.0.1:${settings.nextcloudPort}`,
    NEXTCLOUD_SERVICE_USER: "fileportal-service",
    NEXTCLOUD_SERVICE_PASSWORD: "fake-nextcloud-service-password",
    NEXTCLOUD_SERVICE_GROUP: "filehub-service",
    NEXTCLOUD_ADMIN_USER: "",
    NEXTCLOUD_ADMIN_PASSWORD: "",
    PUBLIC_APP_URL: `http://localhost:${settings.webPort}`,
    TRUST_PROXY: "false",
    ARCHIVE_ENABLED: "true",
    DMS_MALWARE_SCANNER_MODE: "development",
    DMS_SERVER_PROCESSING_ENABLED: options.dmsWorker ? "true" : "false",
    SESSION_COOKIE_NAME: "fh_session",
    SYSTEM_ADMIN_TEST_USERNAME: settings.adminUsername,
    SYSTEM_ADMIN_TEST_PASSWORD: settings.adminPassword,
    // Giriş ekranındaki "Yerel test yöneticisi" kutusu; API bunu yalnız NODE_ENV production dışındayken servis eder.
    DEV_LOGIN_HINT_USERNAME: settings.adminUsername,
    DEV_LOGIN_HINT_PASSWORD: settings.adminPassword,
    // Testler tek IP'den çok sayıda oturum açar; üretim varsayılanları (240/dk, 10 giriş/15 dk) burada gevşetilir.
    RATE_LIMIT_GLOBAL_MAX: "5000",
    RATE_LIMIT_LOGIN_MAX: "1000",
    RATE_LIMIT_DOCUMENT_UPLOAD_MAX: "1000",
    ...(options.maxSharedSpacesPerUser === undefined ? {} : { MAX_SHARED_SPACES_PER_USER: String(options.maxSharedSpacesPerUser) }),
    WRANGLER_LOG_PATH: ".wrangler/wrangler.log",
    WRANGLER_SEND_METRICS: "false",
  };
}

/** Departman seed'inin yazdığı kimlik dosyasından giriş ekranı için [{ username, password }] listesi (JSON metni); dosya yoksa boş liste. */
function departmentLoginHints() {
  const credentialsPath = path.join(localHome, "department-user-credentials.json");
  if (!existsSync(credentialsPath)) return "[]";
  try {
    const entries = Object.entries(JSON.parse(readFileSync(credentialsPath, "utf8")));
    return JSON.stringify(entries.filter(([, password]) => typeof password === "string").map(([username, password]) => ({ username, password })));
  } catch {
    return "[]";
  }
}

const logDirectory = path.join(localHome, "logs");
const nextcloudStatePath = process.env.FILEHUB_LOCAL_NEXTCLOUD_STATE_PATH || path.join(localHome, "fake-nextcloud-state.json");

function logStream(name) {
  mkdirSync(logDirectory, { recursive: true });
  return createWriteStream(path.join(logDirectory, `${name}.log`), { flags: "a" });
}

export function runStep(label, args, env, options = {}) {
  options.signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: projectRoot, env, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    let cancellation;
    const abort = () => cancellation ??= stopProcess(child).then(() => reject(options.signal.reason), reject);
    options.signal?.addEventListener("abort", abort, { once: true });
    const stream = logStream(label);
    const echo = (chunk) => {
      stream.write(chunk);
      if (options.echo) process.stdout.write(chunk);
    };
    child.stdout.on("data", echo);
    child.stderr.on("data", echo);
    child.on("error", reject);
    child.on("exit", (code) => {
      stream.end();
      options.signal?.removeEventListener("abort", abort);
      if (options.signal?.aborted) { abort(); return; }
      if (code === 0) resolve();
      else reject(new Error(`${label} adımı ${code} koduyla bitti (bkz. ${path.join(logDirectory, label + ".log")})`));
    });
    if (options.signal?.aborted) abort();
  });
}

function startProcess(label, args, env) {
  const child = spawn(process.execPath, args, { cwd: projectRoot, env, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
  child.label = label;
  const stream = logStream(label);
  child.stdout.pipe(stream, { end: false });
  child.stderr.pipe(stream, { end: false });
  child.on("exit", (code) => {
    stream.end();
    if (!child.stopping) console.error(`[${label}] beklenmedik şekilde sonlandı (kod ${code}); ayrıntı: .local/logs/${label}.log`);
  });
  return child;
}

/** Süreç hazır olana kadar bekler; süreç erken ölürse zaman aşımını beklemeden hemen hata verir. */
function waitForProcessHttp(child, url, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const onExit = (code) => {
      controller.abort();
      reject(new Error(`${child.label} süreci hazır olmadan ${code} koduyla sonlandı; ayrıntı: .local/logs/${child.label}.log`));
    };
    child.once("exit", onExit);
    waitForHttp(url, { timeoutMs, signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal })
      .then((response) => {
        if (child.exitCode !== null) reject(new Error(`${child.label} hazır olma sırasında sonlandı.`));
        else resolve(response);
      }, reject)
      .finally(() => child.off("exit", onExit));
  });
}

const webLockPath = path.join(projectRoot, ".vinext", "dev", "lock.json");

function readWebLock() {
  try {
    return JSON.parse(readFileSync(webLockPath, "utf8"));
  } catch {
    return null;
  }
}

/**
 * vinext, `.vinext/dev/lock.json` içindeki PID canlıysa ikinci sunucuyu reddeder. Zorla kapatılan sunucu kilidi
 * silemez ve işletim sistemi aynı PID'yi başka bir sürece verebilir; bu yüzden kilit, adresi yanıt vermiyorsa
 * eski sayılıp kaldırılır. Yanıt veren bir sunucu varsa dokunulmaz; vinext kendi hatasını verir.
 */
async function clearStaleWebLock(say) {
  const lock = readWebLock();
  if (!lock?.appUrl) return;
  try {
    await fetch(`${lock.appUrl}/healthz`, { signal: AbortSignal.timeout(2000) });
  } catch {
    rmSync(webLockPath, { force: true });
    say(`Yanıt vermeyen vinext kilidi temizlendi (${lock.appUrl}, PID ${lock.pid})`);
  }
}

function stopProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  child.stopping = true;
  return stopOwnedProcess(child, { group: true });
}

export async function waitForHttp(url, { timeoutMs = 60_000, accept = (response) => response.ok, signal } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "";
  while (Date.now() < deadline && !signal?.aborted) {
    try {
      const attempt = AbortSignal.timeout(5000);
      const response = await fetch(url, { signal: signal ? AbortSignal.any([attempt, signal]) : attempt });
      if (accept(response)) return response;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 750));
  }
  throw new Error(`${url} hazır olmadı: ${lastError}`);
}

export function integrationTestFiles() {
  const directory = path.join(projectRoot, "tests", "integration");
  return readdirSync(directory).filter((name) => name.endsWith(".test.ts")).map((name) => path.join("tests", "integration", name));
}

/**
 * Yığını başlatır ve `stop()` ile kapatılabilen bir tutamaç döndürür.
 * @param {{ web?: boolean; reset?: boolean; echo?: boolean; seed?: boolean } & Partial<typeof defaults>} options
 */
export async function startStack(options = {}) {
  const settings = { web: true, reset: false, echo: false, seed: true, dmsWorker: true, ...defaults, ...options };
  const { signal } = options;
  signal?.throwIfAborted();
  const env = stackEnvironment(settings);
  if (settings.demoDatabaseUrl) {
    const target = new URL(settings.demoDatabaseUrl);
    if (settings.reset || target.protocol !== 'postgresql:' || target.hostname !== '127.0.0.1' || target.username !== 'filehub_demo' || target.pathname !== '/meditech_demo' || Number(target.port) !== settings.pgPort) throw new Error('Birleşik demo veritabanı adresi geçersiz.');
    env.DATABASE_URL = target.href;
  }
  const databaseDir = dataDirectory();
  const say = (message) => console.log(`[yığın] ${message}`);
  // Check before any database reset: an unrelated listener must never impersonate this stack.
  await assertPortsAvailable([
    ...(settings.demoDatabaseUrl ? [] : [{ label: "PostgreSQL", port: settings.pgPort }]), { label: "API", port: settings.apiPort },
    { label: "Nextcloud test çifti", port: settings.nextcloudPort },
    ...(settings.web ? [{ label: "Portal", port: settings.webPort }] : []),
  ]);
  let postgres;
  const processes = {};
  const processIds = () => ({ postgresLauncher: postgres?.pid, postgres: postgres?.postgresPid, ...Object.fromEntries(Object.entries(processes).map(([name, child]) => [name, child.pid])) });
  let stopping;
  const stop = () => stopping ??= (async () => {
    const errors = [];
    const attempt = async (task) => { try { await task(); return true; } catch (error) { errors.push(error); return false; } };
    const startedWeb = Boolean(processes.web);
    const stoppedWeb = await attempt(() => stopProcess(processes.web));
    // Zorla kapatılan vinext kilidini geride bırakır (kilitteki PID, CLI'nin yeniden başlattığı alt sürece ait olabilir);
    // yalnız bu proje ve bu yığının web portu için yazılmış kilit silinir.
    const lock = startedWeb && stoppedWeb && env.VINEXT_NO_DEV_LOCK !== '1' ? readWebLock() : null;
    if (lock && lock.port === settings.webPort && path.resolve(String(lock.cwd)) === path.resolve(projectRoot)) rmSync(webLockPath, { force: true });
    await attempt(() => stopProcess(processes.dmsWorker));
    await attempt(() => stopProcess(processes.api));
    await attempt(() => stopProcess(processes.nextcloud));
    await attempt(() => postgres?.stop());
    if (errors.length) throw new AggregateError(errors, "Yerel yığın tamamen durdurulamadı.");
    say("Yığın durduruldu");
  })();

  try {
    if (!settings.demoDatabaseUrl) postgres = await startLocalPostgres({ databaseDir, port: settings.pgPort, databaseName: settings.databaseName, reset: settings.reset, nextcloudStatePath, echo: settings.echo }, { signal });
    say(`PostgreSQL 127.0.0.1:${settings.pgPort} üzerinde çalışıyor`);
    options.onProgress?.({ stage: "postgres", processes: processIds() });
    if (settings.reset) say("Veritabanı ve Nextcloud test çifti durumu sıfırlandı");
    await runStep("prisma-migrate", [cli.prisma, "migrate", "deploy"], env, { echo: settings.echo, signal });
    say("Migration'lar uygulandı");

    signal?.throwIfAborted();
    processes.nextcloud = startProcess("nextcloud", ["--import", "tsx", "tests/support/fake-nextcloud.ts", "--port", String(settings.nextcloudPort), "--state", nextcloudStatePath], env);
    await waitForProcessHttp(processes.nextcloud, `${env.NEXTCLOUD_URL}/status.php`, 30_000, signal);
    say(`Nextcloud test çifti ${env.NEXTCLOUD_URL} üzerinde`);
    options.onProgress?.({ stage: "nextcloud", processes: processIds() });

    if (settings.seed) {
      await runStep("admin", [cli.tsx, "server/scripts/create-admin.ts", settings.adminUsername, "Sistem Yöneticisi", settings.adminPassword], env, { echo: settings.echo, signal });
      await runStep("seed", [cli.tsx, "server/scripts/seed-local-personas.ts"], env, { echo: settings.echo, signal });
      // Sistem yöneticisine ait departman alanları varsa her birine beş ünvanlı test kullanıcısı bağlar; alan yoksa atlar.
      if (!settings.demoDatabaseUrl) await runStep("departments", [cli.tsx, "server/scripts/seed-department-users.ts"], env, { echo: settings.echo, signal });
      say(`Tek test yöneticisi (${settings.adminUsername}), yerel personalar ve departman kullanıcıları hazır`);
    }
    // Departman test kullanıcılarının kimlikleri giriş ekranındaki yerel test kutusunda listelenir (yalnız yerel yığın).
    env.DEV_LOGIN_HINT_USERS = departmentLoginHints();

    signal?.throwIfAborted();
    processes.api = startProcess("api", ["--import", "tsx", "server/index.ts"], env);
    await waitForProcessHttp(processes.api, `http://127.0.0.1:${settings.apiPort}/readyz`, 60_000, signal);
    say(`API http://127.0.0.1:${settings.apiPort} hazır`);
    if (settings.dmsWorker) {
      signal?.throwIfAborted();
      processes.dmsWorker = startProcess("dms-worker", ["--import", "tsx", "server/scripts/document-worker.ts"], env);
      say("Kalıcı DMS işleme worker'ı başlatıldı");
    }

    if (settings.web) {
      if (env.VINEXT_NO_DEV_LOCK !== '1') await clearStaleWebLock(say);
      signal?.throwIfAborted();
      processes.web = startProcess("web", [cli.vinext, "dev", "--port", String(settings.webPort)], env);
      await waitForProcessHttp(processes.web, `http://localhost:${settings.webPort}/healthz`, 240_000, signal);
      say(`Portal http://localhost:${settings.webPort} hazır`);
    }
    signal?.throwIfAborted();
  } catch (error) {
    await stop();
    throw error;
  }

  return {
    env,
    settings,
    urls: { api: `http://127.0.0.1:${settings.apiPort}`, web: `http://localhost:${settings.webPort}`, nextcloud: env.NEXTCLOUD_URL },
    stop,
    processIds,
  };
}

function parseArguments(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--no-web") options.web = false;
    else if (argument === "--reset") options.reset = true;
    else if (argument === "--echo") options.echo = true;
    else if (argument === "--no-seed") options.seed = false;
    else if (argument === "--browser-processing") options.dmsWorker = false;
    else if (argument === "--web-port") options.webPort = Number(argv[++index]);
    else if (argument === "--api-port") options.apiPort = Number(argv[++index]);
  }
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const controller = new AbortController();
  let stack;
  let starting;
  let stopping;
  const shutdown = () => stopping ??= (async () => {
    controller.abort();
    await starting.catch(() => undefined);
    await stack?.stop();
    process.exit(0);
  })().catch((error) => { console.error(error); process.exit(1); });
  // Install before startup: signals during migration/seed/readiness must clean up too.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, shutdown);
  starting = startStack({ ...parseArguments(process.argv.slice(2)), signal: controller.signal, onProgress: (event) => process.send?.({ type: "stack-progress", ...event }) });
  try {
    stack = await starting;
    process.send?.({ type: "stack-ready", processes: stack.processIds() });
    console.log(`[yığın] Hazır. Yönetici: ${stack.settings.adminUsername} / ${stack.settings.adminPassword}. Persona parolaları .local/test-persona-credentials.json dosyasında. Durdurmak için Ctrl+C.`);
  } catch (error) {
    if (!controller.signal.aborted) { console.error(error); process.exitCode = 1; }
  }
}
