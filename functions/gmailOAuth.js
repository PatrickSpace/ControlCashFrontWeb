/* eslint-disable require-jsdoc */
"use strict";

const crypto = require("crypto");

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const TOKEN_ENCRYPTION_VERSION = 1;

class GoogleOAuthError extends Error {
  constructor(message, {code = "", status = 0} = {}) {
    super(message);
    this.name = "GoogleOAuthError";
    this.code = code;
    this.status = status;
  }
}

function encryptRefreshToken(refreshToken, encodedKey) {
  const key = decodeEncryptionKey(encodedKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(String(refreshToken), "utf8"),
    cipher.final(),
  ]);

  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    version: TOKEN_ENCRYPTION_VERSION,
  };
}

function decryptRefreshToken(encryptedToken, encodedKey) {
  if (
    !encryptedToken ||
    encryptedToken.version !== TOKEN_ENCRYPTION_VERSION
  ) {
    throw new Error("La credencial cifrada de Gmail no es compatible.");
  }

  const key = decodeEncryptionKey(encodedKey);
  const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(encryptedToken.iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(encryptedToken.tag, "base64"));

  return Buffer.concat([
    decipher.update(Buffer.from(encryptedToken.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

async function exchangeAuthorizationCode({
  clientId,
  clientSecret,
  code,
  fetchImpl = fetch,
  redirectUri,
}) {
  return requestGoogleToken({
    body: {
      client_id: clientId,
      client_secret: clientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
    },
    fetchImpl,
  });
}

async function refreshGoogleAccessToken({
  clientId,
  clientSecret,
  fetchImpl = fetch,
  refreshToken,
}) {
  return requestGoogleToken({
    body: {
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    },
    fetchImpl,
  });
}

async function revokeGoogleToken({fetchImpl = fetch, token}) {
  const response = await fetchImpl(GOOGLE_REVOKE_URL, {
    body: new URLSearchParams({token}),
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    method: "POST",
  });

  if (!response.ok) {
    const payload = await readJsonSafely(response);
    if (response.status === 400 && payload.error === "invalid_token") return;
    throw new GoogleOAuthError(
        "Google no pudo revocar la autorización de Gmail.",
        {
          code: String(payload.error || "revoke_failed"),
          status: response.status,
        },
    );
  }
}

async function requestGoogleToken({body, fetchImpl}) {
  const response = await fetchImpl(GOOGLE_TOKEN_URL, {
    body: new URLSearchParams(body),
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    method: "POST",
  });
  const payload = await readJsonSafely(response);

  if (!response.ok || !payload.access_token) {
    throw new GoogleOAuthError(
        String(payload.error_description || "Google rechazó la credencial."),
        {
          code: String(payload.error || "token_exchange_failed"),
          status: response.status,
        },
    );
  }

  return {
    accessToken: String(payload.access_token),
    expiresIn: normalizeExpiresIn(payload.expires_in),
    refreshToken: payload.refresh_token ?
      String(payload.refresh_token) :
      "",
    scope: String(payload.scope || ""),
    tokenType: String(payload.token_type || "Bearer"),
  };
}

function decodeEncryptionKey(encodedKey) {
  const normalized = String(encodedKey || "").trim()
      .replace(/-/g, "+")
      .replace(/_/g, "/");
  const key = Buffer.from(normalized, "base64");

  if (key.length !== 32) {
    throw new Error(
        "GMAIL_TOKEN_ENCRYPTION_KEY debe contener 32 bytes en base64.",
    );
  }

  return key;
}

function normalizeExpiresIn(value) {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 3600;
}

async function readJsonSafely(response) {
  try {
    return await response.json();
  } catch (error) {
    return {};
  }
}

module.exports = {
  GOOGLE_REVOKE_URL,
  GOOGLE_TOKEN_URL,
  GoogleOAuthError,
  decryptRefreshToken,
  encryptRefreshToken,
  exchangeAuthorizationCode,
  refreshGoogleAccessToken,
  revokeGoogleToken,
};
