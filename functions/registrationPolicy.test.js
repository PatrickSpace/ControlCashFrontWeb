"use strict";

/* eslint-disable require-jsdoc */

const assert = require("node:assert/strict");
const test = require("node:test");
const {assertRegistrationAllowed} = require("./registrationPolicy");

function createDatabase(entries, readError) {
  const filters = [];
  return {
    collection(name) {
      assert.equal(name, "registrationAllowlist");
      return {
        where(field, operator, value) {
          assert.equal(operator, "==");
          filters.push([field, value]);
          return this;
        },
        limit(count) {
          assert.equal(count, 1);
          return this;
        },
        async get() {
          if (readError) throw readError;
          return {
            empty: !entries.some((entry) => filters.every(
                ([field, value]) => entry[field] === value,
            )),
          };
        },
      };
    },
  };
}

function isRegistrationDenied(error) {
  assert.equal(error.code, "permission-denied");
  assert.equal(error.message, "REGISTRATION_EMAIL_NOT_ALLOWED");
  return true;
}

for (const providerId of ["password", "google.com", "apple.com"]) {
  test(`allows an authorized email for ${providerId}`, async () => {
    const db = createDatabase([
      {email: "invitado@example.com", enabled: true},
    ]);
    await assertRegistrationAllowed({
      email: "  Invitado@Example.com  ",
      providerData: [{providerId}],
    }, db);
  });

  test(`blocks an unauthorized email for ${providerId}`, async () => {
    const db = createDatabase([
      {email: "otro@example.com", enabled: true},
    ]);
    await assert.rejects(assertRegistrationAllowed({
      email: "invitado@example.com",
      providerData: [{providerId}],
    }, db), isRegistrationDenied);
  });
}

test("blocks registration when the allowlist is empty", async () => {
  await assert.rejects(assertRegistrationAllowed({
    email: "invitado@example.com",
  }, createDatabase([])), isRegistrationDenied);
});

for (const enabled of [false, undefined, null, "true", 1]) {
  test(`requires an explicit boolean permission: ${enabled}`, async () => {
    await assert.rejects(assertRegistrationAllowed({
      email: "invitado@example.com",
    }, createDatabase([
      {email: "invitado@example.com", enabled},
    ])), isRegistrationDenied);
  });
}

test("rejects missing emails without reading the database", async () => {
  for (const user of [undefined, {}, {email: "  "}, {email: 123}]) {
    await assert.rejects(
        assertRegistrationAllowed(user, {}),
        isRegistrationDenied,
    );
  }
});

test("does not allow registration when Firestore is unavailable", async () => {
  const readError = new Error("Firestore unavailable");
  const db = createDatabase([], readError);
  await assert.rejects(assertRegistrationAllowed({
    email: "invitado@example.com",
  }, db), (error) => error === readError);
});

test("registers the restriction only before account creation", () => {
  const functions = require("./index");
  assert.equal(
      functions.validateRegistrationEmail.__endpoint.blockingTrigger.eventType,
      "providers/cloud.auth/eventTypes/user.beforeCreate",
  );
  assert.ok(!Object.values(functions).some((fn) => {
    const endpoint = fn.__endpoint;
    return endpoint && endpoint.blockingTrigger &&
      endpoint.blockingTrigger.eventType.endsWith("beforeSignIn");
  }));
});

test("allows Apple registration with an unlisted relay email", async () => {
  const {validateRegistrationEmail} = require("./index");
  const result = await validateRegistrationEmail.run({
    eventType: "providers/cloud.auth/eventTypes/user.beforeCreate:apple.com",
    data: {
      providerData: [{
        providerId: "apple.com",
        email: "private-test@privaterelay.appleid.com",
      }],
    },
  });
  assert.equal(result, undefined);
});

test("requires the allowlist for other sign-in methods", async () => {
  const {validateRegistrationEmail} = require("./index");
  for (const method of ["password", "google.com", "oidc.apple.com"]) {
    await assert.rejects(validateRegistrationEmail.run({
      eventType: "providers/cloud.auth/eventTypes/user.beforeCreate:" + method,
      data: {providerData: [{providerId: "apple.com"}]},
    }), isRegistrationDenied);
  }
});
