/* eslint-disable require-jsdoc */
"use strict";

const {HttpsError} = require("firebase-functions/https");
const DELETIONS_COLLECTION = "accountDeletions";
const RECENT_AUTH_SECONDS = 5 * 60;

function assertRecentAuthentication(request, nowSeconds = Date.now() / 1000) {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Debes iniciar sesión.");
  }
  const authTime = Number(request.auth.token.auth_time);
  if (!Number.isFinite(authTime) || nowSeconds - authTime >
      RECENT_AUTH_SECONDS || authTime > nowSeconds + 60) {
    throw new HttpsError("failed-precondition",
        "Verifica tu identidad de nuevo antes de eliminar la cuenta.",
        {reason: "requires-recent-login"});
  }
  // No UID, email or document path supplied by a client is ever accepted.
  if (request.data && Object.keys(request.data).length) {
    throw new HttpsError("invalid-argument",
        "La eliminación no admite datos de otra cuenta.");
  }
}

function createAccountDeletionHandler(dependencies) {
  const {db, auth, revokeGmail, clearCache, now} = dependencies;
  return async (request) => {
    assertRecentAuthentication(request);
    const uid = request.auth.uid;
    const job = db.collection(DELETIONS_COLLECTION).doc(uid);
    const connection = db.collection("gmailOAuthConnections").doc(uid);
    try {
      const state = await job.get();
      if (state.exists && state.data().completed === true) {
        return {deleted: true};
      }
      // The marker is server-only. Security rules and all backend writers read
      // it so in-flight imports and stale ID tokens cannot restore data.
      await job.set({startedAt: now()}, {merge: true});
      clearCache(uid);
      const gmail = await connection.get();
      if (gmail.exists) {
        await connection.update({status: "deleting"});
        // Do not delete the renewable credential unless revocation succeeded.
        if (gmail.data().refreshToken) await revokeGmail(gmail.data());
        await db.recursiveDelete(connection);
      }
      const devices = await db.collection("pushDevices")
          .where("uid", "==", uid).get();
      for (const device of devices.docs) await db.recursiveDelete(device.ref);
      await db.recursiveDelete(db.collection("users").doc(uid));
      // Authentication is last so failures above can be retried by the owner.
      try {
        await auth.deleteUser(uid);
      } catch (error) {
        if (error.code !== "auth/user-not-found") throw error;
      }
      // A minimal security tombstone (no email, credentials or financial data)
      // blocks stale ID tokens even after Firebase Auth has deleted the user.
      await job.set({completed: true, completedAt: now()});
      return {deleted: true};
    } catch (error) {
      throw new HttpsError("unavailable",
          "La eliminación quedó incompleta. Vuelve a intentarlo.",
          {reason: "account-deletion-incomplete"});
    }
  };
}

module.exports = {
  assertRecentAuthentication,
  createAccountDeletionHandler,
  DELETIONS_COLLECTION,
};
