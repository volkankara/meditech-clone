import type { AppConfig } from "../config.js";
import { gmailConfigured, type GmailConfig } from "./gmail.js";

export function gmailConfigFrom(config: AppConfig): GmailConfig {
  if (!config.DMS_GMAIL_INTAKE_ENABLED) return {};
  return {
    clientId: config.GOOGLE_CLIENT_ID, clientSecret: config.GOOGLE_CLIENT_SECRET,
    refreshToken: config.GOOGLE_REFRESH_TOKEN, labelId: config.GMAIL_LABEL_ID,
    mailbox: config.GMAIL_MAILBOX, intakeSpaceId: config.GMAIL_INTAKE_SPACE_ID,
  };
}

/** Capability metadata contains no secret and is shared by API, worker service and UI. */
export function externalServicePolicy(config: AppConfig, classificationRequested = true) {
  const serverKey = Boolean(config.OPENAI_API_KEY);
  const userKeyAllowed = config.NODE_ENV !== "production" && config.DMS_CONTRACT_REVIEW_ENABLED && !serverKey;
  const contractConfigured = config.DMS_CONTRACT_REVIEW_ENABLED && serverKey;
  const classificationConfigured = config.DMS_AI_CLASSIFICATION_ENABLED && serverKey;
  const gmail = gmailConfigured(gmailConfigFrom(config));
  return {
    contractReview: { enabled: contractConfigured || userKeyAllowed, configured: contractConfigured, userKeyAllowed },
    aiClassification: { configured: classificationConfigured, enabled: classificationConfigured && classificationRequested },
    gmail: { enabled: config.DMS_GMAIL_INTAKE_ENABLED, configured: gmail },
  };
}
