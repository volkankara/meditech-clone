import { randomUUID } from "node:crypto";
import { loadConfig } from "../../server/config.js";
import { DocumentStorage, documentStoragePath } from "../../server/dms/storage.js";
import { prisma } from "../../server/lib/prisma.js";
import { NextcloudClient } from "../../server/nextcloud/client.js";
import { assertMoveStorageManifest, beginStorageOperation } from "../../server/services/storage-operations.js";
import { physicalDocumentBytes } from "../../server/services/documents.js";

const space = await prisma.sharedSpace.findUniqueOrThrow({ where: { id: process.env.STORAGE_FIXTURE_SPACE_ID! } });
const storage = new DocumentStorage(new NextcloudClient(loadConfig()));
if (process.env.STORAGE_FIXTURE_KIND === "MOVE") {
  const document = await prisma.document.findUniqueOrThrow({ where: { id: process.env.STORAGE_FIXTURE_DOCUMENT_ID! } });
  const target = await prisma.sharedSpace.findUniqueOrThrow({ where: { id: process.env.STORAGE_FIXTURE_TARGET_ID! } });
  const operation = await beginStorageOperation({ kind: "MOVE", documentId: document.id, actorId: process.env.STORAGE_FIXTURE_ACTOR_ID, sourceSpaceId: space.id, targetSpaceId: target.id, sourceMount: space.nextcloudMountPoint!, targetMount: target.nextcloudMountPoint!, bytes: await physicalDocumentBytes(document.id), expectedRevision: document.revision });
  await assertMoveStorageManifest(storage, operation);
  await storage.moveDocumentFolder(space.nextcloudMountPoint!, document.id, target.nextcloudMountPoint!);
  process.send!({ id: operation.id, documentId: document.id });
} else {
  const documentId = randomUUID(), versionId = randomUUID();
  const bytes = Buffer.from("durable bytes before killed domain commit");
  const storagePath = documentStoragePath(documentId, versionId, "crash.txt");
  const operation = await beginStorageOperation({ kind: "PUT", documentId, actorId: process.env.STORAGE_FIXTURE_ACTOR_ID, targetSpaceId: space.id, targetMount: space.nextcloudMountPoint!, versionId, storagePath, bytes: BigInt(bytes.length) });
  await storage.put(space.nextcloudMountPoint!, storagePath, bytes, "text/plain");
  process.send!({ id: operation.id, documentId, storagePath, bytes: bytes.length });
}
// Remain alive exactly at the post-DAV/pre-domain-commit boundary until the parent SIGKILLs us.
setInterval(() => undefined, 1000);
