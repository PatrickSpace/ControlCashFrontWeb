const assert = require("node:assert/strict");
const test = require("node:test");

const {
  GoogleOAuthError,
  decryptRefreshToken,
  encryptRefreshToken,
  exchangeAuthorizationCode,
  refreshGoogleAccessToken,
  revokeGoogleToken,
} = require("./gmailOAuth");

const ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

test("encrypts and decrypts a Gmail refresh token", () => {
  const encrypted = encryptRefreshToken("refresh-token", ENCRYPTION_KEY);

  assert.notEqual(encrypted.ciphertext, "refresh-token");
  assert.equal(encrypted.version, 1);
  assert.equal(
      decryptRefreshToken(encrypted, ENCRYPTION_KEY),
      "refresh-token",
  );
});

test("rejects an invalid encryption key", () => {
  assert.throws(
      () => encryptRefreshToken("refresh-token", "too-short"),
      /32 bytes/,
  );
});

test("exchanges an authorization code using the browser origin", async () => {
  let request;
  const result = await exchangeAuthorizationCode({
    clientId: "client-id",
    clientSecret: "client-secret",
    code: "authorization-code",
    redirectUri: "http://localhost:5173",
    fetchImpl: async (url, options) => {
      request = {options, url};
      return jsonResponse({
        access_token: "access-token",
        expires_in: 3600,
        refresh_token: "refresh-token",
        scope: "gmail-scope",
      });
    },
  });

  assert.equal(result.refreshToken, "refresh-token");
  assert.equal(request.options.body.get("grant_type"), "authorization_code");
  assert.equal(request.options.body.get("redirect_uri"), "http://localhost:5173");
});

test("exchanges an iOS code without a redirect URI", async () => {
  let requestBody;
  const result = await exchangeAuthorizationCode({
    clientId: "client-id",
    clientSecret: "client-secret",
    code: "ios-server-authorization-code",
    redirectUri: "",
    fetchImpl: async (url, options) => {
      requestBody = options.body;
      return jsonResponse({
        access_token: "access-token",
        expires_in: 3600,
        refresh_token: "refresh-token",
        scope: "gmail-scope",
      });
    },
  });

  assert.equal(result.refreshToken, "refresh-token");
  assert.equal(requestBody.get("grant_type"), "authorization_code");
  assert.equal(requestBody.get("redirect_uri"), "");
});

test("refreshes a Google access token", async () => {
  let requestBody;
  const result = await refreshGoogleAccessToken({
    clientId: "client-id",
    clientSecret: "client-secret",
    refreshToken: "refresh-token",
    fetchImpl: async (url, options) => {
      requestBody = options.body;
      return jsonResponse({access_token: "new-access-token", expires_in: 1800});
    },
  });

  assert.equal(result.accessToken, "new-access-token");
  assert.equal(requestBody.get("grant_type"), "refresh_token");
  assert.equal(requestBody.get("refresh_token"), "refresh-token");
});

test("surfaces Google token endpoint errors", async () => {
  await assert.rejects(
      () => refreshGoogleAccessToken({
        clientId: "client-id",
        clientSecret: "client-secret",
        refreshToken: "revoked-token",
        fetchImpl: async () => jsonResponse(
            {error: "invalid_grant", error_description: "Token revoked"},
            400,
        ),
      }),
      (error) => {
        assert.ok(error instanceof GoogleOAuthError);
        assert.equal(error.code, "invalid_grant");
        return true;
      },
  );
});

test("accepts an already invalid token while disconnecting", async () => {
  await revokeGoogleToken({
    token: "already-invalid",
    fetchImpl: async () => jsonResponse({error: "invalid_token"}, 400),
  });
});

/**
 * Builds the minimal fetch response used by these unit tests.
 * @param {object} payload JSON response body.
 * @param {number} status HTTP status.
 * @return {object} Minimal fetch response.
 */
function jsonResponse(payload, status = 200) {
  return {
    json: async () => payload,
    ok: status >= 200 && status < 300,
    status,
  };
}
