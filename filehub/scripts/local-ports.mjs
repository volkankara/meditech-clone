import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

/** @param {Array<{ label: string; port: number }>} ports */
export async function assertPortsAvailable(ports) {
  if (ports.some(({ port }) => !Number.isInteger(port) || port < 1 || port > 65535)) throw new Error("Yerel portlar 1–65535 arası tam sayı olmalıdır.");
  if (new Set(ports.map(({ port }) => port)).size !== ports.length) throw new Error("Yerel servisler farklı portlar kullanmalıdır.");
  const reservations = [];
  try {
    for (const { label, port } of ports) {
      const server = createServer();
      await new Promise((resolve, reject) => {
        server.once("error", () => reject(new Error(`${label} için 127.0.0.1:${port} kullanılamıyor. Çalışan servisi durdurun veya farklı yerel port seçin; mevcut sürece/veriye dokunulmadı.`)));
        server.listen({ host: "127.0.0.1", port, exclusive: true }, () => resolve(undefined));
      });
      reservations.push(server);
    }
  } finally {
    await Promise.all(reservations.map((server) => new Promise((resolve) => server.close(resolve))));
  }
}

/** Wait between test stacks for Windows to release the previous stack's sockets. */
export async function waitForPortsReleased(ports, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { await assertPortsAvailable(ports); return; }
    catch (error) {
      if (Date.now() >= deadline) throw error;
      await delay(150);
    }
  }
}
