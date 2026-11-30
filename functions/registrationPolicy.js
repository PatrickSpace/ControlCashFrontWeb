"use strict";

/* eslint-disable require-jsdoc */

const {HttpsError} = require("firebase-functions/v2/identity");

const REGISTRATION_ALLOWLIST_COLLECTION = "registrationAllowlist";
const REGISTRATION_DENIED_REASON = "REGISTRATION_EMAIL_NOT_ALLOWED";

async function assertRegistrationAllowed(user, db) {
  // With separate accounts per provider, Firebase can put the email only
  // in providerData. Never infer a real address from Apple's private relay.
  const providerEmail = user && Array.isArray(user.providerData) &&
    user.providerData.map((provider) => provider.email)
        .find((email) => typeof email === "string" && email.trim());
  const rawEmail = user && user.email || providerEmail;
  const email = typeof rawEmail === "string" ?
    rawEmail.trim().toLowerCase() : "";

  if (!email) {
    throw registrationDenied();
  }

  // Do not cache permissions: administrative changes apply to the next signup.
  // Let read failures propagate so an unavailable database cannot allow signup.
  const allowedEmails = await db.collection(REGISTRATION_ALLOWLIST_COLLECTION)
      .where("email", "==", email)
      .where("enabled", "==", true)
      .limit(1)
      .get();

  if (allowedEmails.empty) {
    throw registrationDenied();
  }
}

function registrationDenied() {
  return new HttpsError(
      "permission-denied",
      REGISTRATION_DENIED_REASON,
  );
}

module.exports = {assertRegistrationAllowed};
