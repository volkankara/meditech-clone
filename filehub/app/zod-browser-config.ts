import { config } from "zod";

// Zod's optional JIT probes Function() even when it later falls back safely. Browser validation
// must never attempt eval under the production nonce CSP; server validation remains unchanged.
if (typeof window !== "undefined") config({ jitless: true });
