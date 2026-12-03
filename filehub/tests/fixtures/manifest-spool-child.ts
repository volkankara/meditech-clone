import { createManifestFile } from "../../server/dms/manifest-file.js";
const file = await createManifestFile();
await file.append('{"private":"crash fixture"}'); await file.finish();
process.send?.({ path: file.path });
setInterval(() => {}, 1000);
