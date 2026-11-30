/* eslint-disable require-jsdoc */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  assertRecentAuthentication,
  createAccountDeletionHandler,
} = require("./accountDeletion");
const request = (data = null) => ({
  auth: {uid: "disposable", token: {auth_time: Date.now() / 1000}}, data,
});

test("rejects missing, old and future authentication and target UIDs", () => {
  for (const input of [
    {}, {auth: {token: {auth_time: 0}}},
    {auth: {token: {auth_time: Date.now() / 1000 + 3600}}},
    request({uid: "other-user"}),
  ]) assert.throws(() => assertRecentAuthentication(input));
  assert.doesNotThrow(() => assertRecentAuthentication(request()));
});

function fixture(failAt = null) {
  const docs = new Map([
    ["users/disposable", {email: "fictional@example.invalid"}],
    ["users/disposable/categories/food", {name: "Ficticio"}],
    ["users/disposable/transactions/t/nested/detail", {amount: 1}],
    ["users/other/transactions/t", {amount: 999}],
    ["gmailOAuthConnections/disposable", {refreshToken: "encrypted"}],
    ["pushDevices/ours", {uid: "disposable"}],
    ["pushDevices/other", {uid: "other"}],
  ]);
  const events = [];
  const users = new Set(["disposable", "other"]);
  let failure = failAt;
  const maybeFail = (stage) => {
    if (failure === stage) {
      failure = null; throw new Error(stage);
    }
  };
  function ref(path) {
    return {
      path,
      get: async () => ({exists: docs.has(path), data: () => docs.get(path)}),
      set: async (data, options) => {
        events.push("marker");
        docs.set(path, options ? {...docs.get(path), ...data} : data);
      },
      update: async (data) => {
        events.push("stop-sync");
        docs.set(path, {...docs.get(path), ...data});
      },
    };
  }
  const db = {
    collection: (name) => ({
      doc: (id) => ref(name + "/" + id),
      where: (key, op, uid) => ({get: async () => ({
        docs: Array.from(docs).filter(([path, data]) =>
          path.startsWith(name + "/") && data[key] === uid,
        ).map(([path]) => ({ref: ref(path)})),
      })}),
    }),
    recursiveDelete: async (target) => {
      events.push("delete:" + target.path);
      maybeFail("data");
      for (const path of docs.keys()) {
        if (path === target.path || path.startsWith(target.path + "/")) {
          docs.delete(path);
        }
      }
    },
  };
  const handler = createAccountDeletionHandler({
    db,
    auth: {deleteUser: async (uid) => {
      events.push("auth"); maybeFail("auth"); users.delete(uid);
    }},
    clearCache: () => events.push("cache"),
    now: () => "timestamp",
    revokeGmail: async () => {
      events.push("revoke"); maybeFail("revoke");
    },
  });
  return {docs, events, handler, users};
}

test("deletes owner recursively after revoking Gmail", async () => {
  const f = fixture();
  assert.deepEqual(await f.handler(request()), {deleted: true});
  assert.equal(f.docs.has("users/disposable/categories/food"), false);
  assert.equal(
      f.docs.has("users/disposable/transactions/t/nested/detail"), false);
  assert.equal(f.docs.has("gmailOAuthConnections/disposable"), false);
  assert.equal(f.docs.has("pushDevices/ours"), false);
  assert.equal(f.docs.has("users/other/transactions/t"), true);
  assert.equal(f.docs.has("pushDevices/other"), true);
  assert.deepEqual(Array.from(f.users), ["other"]);
  assert.ok(f.events.indexOf("stop-sync") < f.events.indexOf("revoke"));
  assert.ok(f.events.indexOf("revoke") <
      f.events.indexOf("delete:gmailOAuthConnections/disposable"));
  assert.ok(f.events.indexOf("delete:users/disposable") <
      f.events.indexOf("auth"));
  assert.deepEqual(await f.handler(request()), {deleted: true});
});
for (const stage of ["revoke", "data", "auth"]) {
  test("retries incomplete deletion at " + stage, async () => {
    const f = fixture(stage);
    await assert.rejects(f.handler(request()), (error) => {
      assert.equal(error.details.reason, "account-deletion-incomplete");
      return true;
    });
    assert.equal(f.users.has("disposable"), true);
    if (stage === "revoke") {
      assert.ok(f.docs.has("gmailOAuthConnections/disposable"));
    }
    assert.notEqual(f.docs.get("accountDeletions/disposable").completed, true);
    assert.deepEqual(await f.handler(request()), {deleted: true});
    assert.equal(f.users.has("disposable"), false);
  });
}
