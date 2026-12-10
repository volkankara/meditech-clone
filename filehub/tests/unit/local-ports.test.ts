import assert from "node:assert/strict";
import { createServer, type Server } from "node:net";
import test from "node:test";
import { assertPortsAvailable, waitForPortsReleased } from "../../scripts/local-ports.mjs";

async function listen(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return address.port;
}
async function close(server: Server) { await new Promise<void>((resolve) => server.close(() => resolve())); }

test("local startup refuses an occupied port without stopping its owner", async () => {
  const server = createServer();
  const port = await listen(server);
  try {
    await assert.rejects(assertPortsAvailable([{ label: "Fixture", port }]), /kullanılamıyor/);
    assert.equal(server.listening, true);
  } finally { await close(server); }
});
test("local startup releases its temporary port reservation", async () => {
  const server = createServer();
  const port = await listen(server);
  await close(server);
  await assertPortsAvailable([{ label: "Fixture", port }]);
  const rebound = createServer();
  await new Promise<void>((resolve, reject) => {
    rebound.once("error", reject);
    rebound.listen(port, "127.0.0.1", resolve);
  });
  await close(rebound);
});
test("local startup rejects invalid or duplicate service ports before binding", async () => {
  for (const port of [0, -1, 65536, 1.5, NaN]) await assert.rejects(assertPortsAvailable([{ label: "Fixture", port }]), /tam sayı/);
  await assert.rejects(assertPortsAvailable([{ label: "A", port: 5433 }, { label: "B", port: 5433 }]), /farklı portlar/);
});

test("the next test stack waits for a releasing listener and leaves an occupied port alone", async () => {
  const server = createServer();
  const port = await listen(server);
  const ports = [{ label: "Fixture", port }];
  try {
    await assert.rejects(waitForPortsReleased(ports, 10), /kullanılamıyor/);
    assert.equal(server.listening, true);
    const release = setTimeout(() => server.close(), 80);
    try { await waitForPortsReleased(ports, 2000); }
    finally { clearTimeout(release); }
  } finally {
    if (server.listening) await close(server);
  }
});
