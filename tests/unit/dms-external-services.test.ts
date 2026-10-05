import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "../../server/config.js";
import { externalServicePolicy, gmailConfigFrom } from "../../server/dms/external-services.js";

const base: NodeJS.ProcessEnv = { NODE_ENV: "production", DATABASE_URL: "postgresql://local", NEXTCLOUD_URL: "http://localhost", NEXTCLOUD_SERVICE_USER: "local", NEXTCLOUD_SERVICE_PASSWORD: "local", PUBLIC_APP_URL: "http://localhost" };
const credentials = { OPENAI_API_KEY: "synthetic-server-key", GOOGLE_CLIENT_ID: "synthetic-id", GOOGLE_CLIENT_SECRET: "synthetic-secret", GOOGLE_REFRESH_TOKEN: "synthetic-token", GMAIL_LABEL_ID: "Label_1", GMAIL_MAILBOX: "synthetic@example.test", GMAIL_INTAKE_SPACE_ID: "00000000-0000-4000-8000-000000000001" };

test("DMS optional services default disabled even when every credential is present", () => {
  const environments: NodeJS.ProcessEnv[] = [base, { ...base, ...credentials }, { ...base, ...credentials, NODE_ENV: "development" }];
  for (const env of environments) {
    const config = loadConfig(env);
    assert.deepEqual(externalServicePolicy(config), { contractReview: { enabled: false, configured: false, userKeyAllowed: false }, aiClassification: { enabled: false, configured: false }, gmail: { enabled: false, configured: false } });
    assert.deepEqual(gmailConfigFrom(config), {}, "Disabled adapters must not receive OAuth secrets");
  }
});

test("production opt-in requires a server key and never authorizes user keys", () => {
  for (const flag of ["DMS_CONTRACT_REVIEW_ENABLED", "DMS_AI_CLASSIFICATION_ENABLED"]) {
    for (const key of [undefined, "", "spaces are invalid", "x".repeat(1025)]) {
      assert.throws(() => loadConfig({ ...base, [flag]: "true", OPENAI_API_KEY: key }), /OPENAI_API_KEY gerekli/);
    }
  }
  const contractOnly = externalServicePolicy(loadConfig({ ...base, ...credentials, DMS_CONTRACT_REVIEW_ENABLED: "true" }));
  assert.deepEqual(contractOnly.contractReview, { enabled: true, configured: true, userKeyAllowed: false });
  assert.equal(contractOnly.aiClassification.enabled, false);
  assert.equal(contractOnly.gmail.enabled, false);
});

test("explicit development review opt-in preserves temporary user key support but not production", () => {
  const config = loadConfig({ ...base, NODE_ENV: "test", DMS_CONTRACT_REVIEW_ENABLED: "true" });
  assert.deepEqual(externalServicePolicy(config).contractReview, { enabled: true, configured: false, userKeyAllowed: true });
  assert.throws(() => loadConfig({ ...base, DMS_CONTRACT_REVIEW_ENABLED: "true" }), /OPENAI_API_KEY/);
});

test("classification deployment opt-in and editable policy are both required", () => {
  const config = loadConfig({ ...base, ...credentials, DMS_AI_CLASSIFICATION_ENABLED: "true" });
  assert.deepEqual(externalServicePolicy(config, true).aiClassification, { enabled: true, configured: true });
  assert.deepEqual(externalServicePolicy(config, false).aiClassification, { enabled: false, configured: true });
  assert.equal(externalServicePolicy(config).contractReview.enabled, false);
});

test("Gmail opt-in validates all OAuth/mailbox/intake fields and does not enable OpenAI", () => {
  for (const key of Object.keys(credentials).filter((key) => key !== "OPENAI_API_KEY")) {
    assert.throws(() => loadConfig({ ...base, ...credentials, [key]: "", DMS_GMAIL_INTAKE_ENABLED: "true" }), new RegExp(key));
  }
  assert.throws(() => loadConfig({ ...base, ...credentials, GMAIL_MAILBOX: "invalid", DMS_GMAIL_INTAKE_ENABLED: "true" }), /GMAIL_MAILBOX/);
  const config = loadConfig({ ...base, ...credentials, DMS_GMAIL_INTAKE_ENABLED: "true" });
  assert.deepEqual(externalServicePolicy(config).gmail, { enabled: true, configured: true });
  assert.equal(gmailConfigFrom(config).refreshToken, credentials.GOOGLE_REFRESH_TOKEN);
  assert.equal(externalServicePolicy(config).aiClassification.enabled, false);
});
