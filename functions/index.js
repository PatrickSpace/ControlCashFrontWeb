/* eslint-disable require-jsdoc */
/**
 * Import function triggers from their respective submodules:
 *
 * const {onCall} = require("firebase-functions/v2/https");
 * const {onDocumentWritten} = require("firebase-functions/v2/firestore");
 *
 * See a full list of supported triggers at https://firebase.google.com/docs/functions
 */

const admin = require("firebase-admin");
const {setGlobalOptions} = require("firebase-functions");
const {HttpsError, onCall} = require("firebase-functions/https");
const {onSchedule} = require("firebase-functions/v2/scheduler");
const {beforeUserCreated} = require("firebase-functions/v2/identity");
const {assertRegistrationAllowed} = require("./registrationPolicy");
const {createAccountDeletionHandler, DELETIONS_COLLECTION} =
  require("./accountDeletion");
const logger = require("firebase-functions/logger");
const {defineBoolean, defineSecret, defineString} =
  require("firebase-functions/params");
const {AI_CONSENT_VERSION, AI_MODEL, DAILY_LIMIT, classifyExpenseWithOpenAI,
  hasAiConsent, nextQuotaState} = require("./openAiCategoryClassifier");
const {
  GenericProvisionalEmailParser,
  selectParser,
  matchCard: matchCardSafely,
} = require("./gmailParsers");
const {
  buildGmailDateQuery,
  createGmailWindow,
  decodeBase64Url,
  findBodyPart,
  isMessageWithinWindow,
  plainTextToHtml,
  toEmailSummary,
} = require("./gmailMessages");
const {
  buildGmailRuleQuery,
  findMatchingRule,
  prepareAndSortFilterRules,
  toMatchedRule,
} = require("./gmailFilterRules");
const {parseGmailExpense} = require("./gmailExpenseParser");
const {buildExpensePreview, countScheduledGmailTransactions} =
  require("./gmailExpensePreview");
const {gmailNotificationForDevice, scheduledNotification} =
  require("./gmailPushNotifications");
const {monthlyBudgetNotificationText, readMonthlyBudgetRemaining} =
  require("./monthlyBudgetBalance");
const {
  categoryAssignmentFromRule,
  categoryAssignmentFromUser,
  categoryAssignmentForImport,
  findMatchingCategoryRule,
  prepareAndSortCategoryRules,
} = require("./gmailCategoryClassifier");
const {
  GoogleOAuthError,
  decryptRefreshToken,
  encryptRefreshToken,
  exchangeAuthorizationCode,
  refreshGoogleAccessToken,
  revokeGoogleToken,
} = require("./gmailOAuth");

// For cost control, you can set the maximum number of containers that can be
// running at the same time. This helps mitigate the impact of unexpected
// traffic spikes by instead downgrading performance. This limit is a
// per-function limit. You can override the limit for each function using the
// `maxInstances` option in the function's options, e.g.
// `onRequest({ maxInstances: 5 }, (req, res) => { ... })`.
// NOTE: setGlobalOptions does not apply to functions using the v1 API. V1
// functions should each use functions.runWith({ maxInstances: 10 }) instead.
// In the v1 API, each function can only serve one request per container, so
// this will be the maximum concurrent request count.
setGlobalOptions({maxInstances: 10});

admin.initializeApp();

const db = admin.firestore();
const USERS_COLLECTION = "users";
const ACCOUNTS_COLLECTION = "accounts";
const CARDS_COLLECTION = "cards";
const CATEGORIES_COLLECTION = "categories";
const GMAIL_CATEGORY_RULES_COLLECTION = "gmailCategoryRules";
const GMAIL_FILTER_RULES_COLLECTION = "gmailFilterRules";
const GMAIL_OAUTH_CONNECTIONS_COLLECTION = "gmailOAuthConnections";
const PUSH_DEVICES_COLLECTION = "pushDevices";
const TRANSACTIONS_COLLECTION = "transactions";
const GOOGLE_OAUTH_CLIENT_ID = defineString("GOOGLE_OAUTH_CLIENT_ID");
const GOOGLE_OAUTH_CLIENT_SECRET = defineSecret("GOOGLE_OAUTH_CLIENT_SECRET");
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");
const GMAIL_AI_ENABLED = defineBoolean("GMAIL_AI_ENABLED", {default: false});
const GMAIL_TOKEN_ENCRYPTION_KEY = defineSecret(
    "GMAIL_TOKEN_ENCRYPTION_KEY",
);
const GMAIL_MESSAGES_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages";
const GMAIL_PROFILE_URL = "https://gmail.googleapis.com/gmail/v1/users/me/profile";
const GMAIL_READONLY_SCOPE =
  "https://www.googleapis.com/auth/gmail.readonly";
const GMAIL_MESSAGE_PAGE_SIZE = 100;
const GMAIL_MESSAGE_LIMIT = 500;
const GMAIL_READ_CONCURRENCY = 10;
const GMAIL_EXPENSE_PROCESS_CONCURRENCY = 6;
const GMAIL_EXPENSE_IMPORT_DEFAULT_LIMIT = 50;
const GMAIL_EXPENSE_IMPORT_MAX_LIMIT = 100;
const GMAIL_SCHEDULED_SYNC_DAYS = 1;
const GMAIL_SCHEDULED_USER_CONCURRENCY = 2;
const MAX_EMAIL_HTML_CHARACTERS = 2000000;
const DEFAULT_GMAIL_QUERY = [
  "newer_than:30d",
  "(tarjeta OR compra OR consumo OR cargo OR VISA OR Mastercard OR soles)",
].join(" ");
const gmailAccessTokenCache = new Map();

// Firebase identifies the verified sign-in method in the event type.
exports.validateRegistrationEmail = beforeUserCreated(async (event) => {
  const appleSignUpEvent =
    "providers/cloud.auth/eventTypes/user.beforeCreate:apple.com";
  if (event.eventType === appleSignUpEvent) return;

  await assertRegistrationAllowed(event.data, db);
});

exports.deleteAccount = onCall({
  secrets: [GMAIL_TOKEN_ENCRYPTION_KEY],
  timeoutSeconds: 540,
}, createAccountDeletionHandler({
  db,
  auth: admin.auth(),
  now: () => admin.firestore.FieldValue.serverTimestamp(),
  clearCache: (uid) => gmailAccessTokenCache.delete(uid),
  revokeGmail: async (data) => {
    await revokeGoogleToken({token: readStoredRefreshToken(data)});
  },
}));

exports.getGmailConnectionStatus = onCall(async (request) => {
  await assertAuthenticated(request);

  const connection = await getGmailConnectionDocument(request.auth.uid).get();
  const data = connection.exists ? connection.data() : null;

  return {
    clientId: readGoogleOAuthClientId(),
    connected: Boolean(
        data && data.status === "connected" && data.refreshToken,
    ),
    email: data && data.email ? String(data.email) : null,
    requiresReauthorization: Boolean(
        data && data.status === "reauthorization_required",
    ),
  };
});

exports.getGmailAiSettings = onCall(async (request) => {
  await assertAuthenticated(request);
  const ref = getGmailConnectionDocument(request.auth.uid);
  const connection = await ref.get();
  const data = connection.exists ? connection.data() : null;
  return {
    available: GMAIL_AI_ENABLED.value(),
    connected: Boolean(data && data.status === "connected"),
    enabled: Boolean(data && data.aiConsentEnabled === true),
    version: AI_CONSENT_VERSION,
    dailyLimit: DAILY_LIMIT,
    model: AI_MODEL,
  };
});

exports.setGmailAiConsent = onCall(async (request) => {
  await assertAuthenticated(request);
  const data = request.data || {};
  if (typeof data.enabled !== "boolean" ||
      Object.keys(data).some((key) => !["enabled", "version"].includes(key)) ||
      (data.enabled && data.version !== AI_CONSENT_VERSION)) {
    throw new HttpsError("invalid-argument", "Consentimiento inválido.");
  }
  if (data.enabled && !GMAIL_AI_ENABLED.value()) {
    throw new HttpsError("failed-precondition", "IA no disponible todavía.");
  }
  const uid = request.auth.uid;
  const ref = getGmailConnectionDocument(uid);
  await db.runTransaction(async (transaction) => {
    await assertAccountActive(uid, transaction);
    const connection = await transaction.get(ref);
    if (!connection.exists ||
        data.enabled && connection.get("status") !== "connected") {
      if (!data.enabled) return;
      throw new HttpsError("failed-precondition", "Conecta Gmail primero.");
    }
    transaction.update(ref, {
      aiConsentEnabled: data.enabled,
      aiConsentVersion: data.enabled ? AI_CONSENT_VERSION : null,
      aiConsentUpdatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  });
  return {enabled: data.enabled};
});

exports.connectGmail = onCall({
  secrets: [GOOGLE_OAUTH_CLIENT_SECRET, GMAIL_TOKEN_ENCRYPTION_KEY],
}, async (request) => {
  await assertAuthenticated(request);

  const uid = request.auth.uid;
  const code = readGmailAuthorizationCode(request.data);
  const redirectUri = readGmailOAuthRedirectUri(request);
  const connectionRef = getGmailConnectionDocument(uid);

  try {
    const tokens = await exchangeAuthorizationCode({
      clientId: readGoogleOAuthClientId(),
      clientSecret: GOOGLE_OAUTH_CLIENT_SECRET.value(),
      code,
      redirectUri,
    });
    const profile = await assertGmailMatchesAuthenticatedUser(
        tokens.accessToken,
        request.auth.token,
    );
    const existingConnection = await connectionRef.get();
    const existingData = existingConnection.exists ?
      existingConnection.data() :
      null;
    const refreshToken = tokens.refreshToken || readStoredRefreshToken(
        existingData,
    );

    if (!refreshToken) {
      throw new HttpsError(
          "failed-precondition",
          "Google no entregó una credencial renovable. Revoca el acceso " +
            "anterior de ControlCash en tu cuenta de Google e inténtalo " +
            "otra vez.",
          {reason: "gmail-refresh-token-missing"},
      );
    }

    if (
      tokens.scope &&
      !tokens.scope.split(/\s+/).includes(GMAIL_READONLY_SCOPE)
    ) {
      throw new HttpsError(
          "permission-denied",
          "Debes conceder el permiso de lectura de Gmail.",
          {reason: "gmail-scope-missing"},
      );
    }

    const now = admin.firestore.FieldValue.serverTimestamp();
    await db.runTransaction(async (transaction) => {
      await assertAccountActive(uid, transaction);
      transaction.set(connectionRef, {
        connectedAt: existingData && existingData.connectedAt ?
        existingData.connectedAt :
        now,
        email: profile.emailAddress || request.auth.token.email || null,
        refreshToken: encryptRefreshToken(
            refreshToken,
            GMAIL_TOKEN_ENCRYPTION_KEY.value(),
        ),
        scope: tokens.scope || GMAIL_READONLY_SCOPE,
        status: "connected",
        updatedAt: now,
      }, {merge: true});
    });

    cacheGmailAccessToken(uid, tokens);

    logger.info("Gmail OAuth connection created", {
      email: profile.emailAddress || null,
      platform: redirectUri ? "web" : "ios",
      uid,
    });

    return {
      connected: true,
      email: profile.emailAddress || request.auth.token.email || null,
    };
  } catch (error) {
    handleGmailOAuthCallableError(
        error,
        "No se pudo conectar Gmail.",
        uid,
    );
  }
});

exports.disconnectGmail = onCall({
  secrets: [GMAIL_TOKEN_ENCRYPTION_KEY],
}, async (request) => {
  await assertAuthenticated(request);

  const uid = request.auth.uid;
  const connectionRef = getGmailConnectionDocument(uid);
  const connection = await connectionRef.get();

  if (connection.exists) {
    try {
      const refreshToken = readStoredRefreshToken(connection.data());
      if (refreshToken) await revokeGoogleToken({token: refreshToken});
    } catch (error) {
      logger.warn("Google could not revoke the Gmail token", {
        error: error.message,
        uid,
      });
    }

    await connectionRef.delete();
  }

  gmailAccessTokenCache.delete(uid);
  logger.info("Gmail OAuth connection removed", {uid});

  return {connected: false};
});

exports.registerPushDevice = onCall(async (request) => {
  await assertAuthenticated(request);

  const deviceId = readPushDeviceId(request.data);
  const token = readPushToken(request.data);
  const platform = readPushPlatform(request.data);

  await db.runTransaction(async (transaction) => {
    await assertAccountActive(request.auth.uid, transaction);
    transaction.set(db.collection(PUSH_DEVICES_COLLECTION).doc(deviceId), {
      enabled: true,
      platform,
      scheduledGmailSync: platform === "ios" &&
        request.data.scheduledGmailSync === true,
      token,
      uid: request.auth.uid,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, {merge: true});
  });

  return {registered: true};
});

exports.unregisterPushDevice = onCall(async (request) => {
  await assertAuthenticated(request);

  const deviceId = readPushDeviceId(request.data);
  const deviceRef = db.collection(PUSH_DEVICES_COLLECTION).doc(deviceId);
  await db.runTransaction(async (transaction) => {
    const device = await transaction.get(deviceRef);
    if (device.exists && device.data().uid === request.auth.uid) {
      transaction.delete(deviceRef);
    }
  });

  return {registered: false};
});

exports.importGmailCreditCardTransactions = onCall({
  secrets: [GOOGLE_OAUTH_CLIENT_SECRET, GMAIL_TOKEN_ENCRYPTION_KEY],
}, async (request) => {
  if (!request.auth) {
    throw new HttpsError(
        "unauthenticated",
        "Debes iniciar sesion para importar correos de Gmail.",
    );
  }

  const maxResults = readMaxResults(request.data);
  const customQuery = readOptionalString(request.data, "query");
  const query = customQuery || DEFAULT_GMAIL_QUERY;
  await assertAccountActive(request.auth.uid);
  const uid = request.auth.uid;

  try {
    const accessToken = await getGmailAccessToken(uid);
    await assertGmailMatchesAuthenticatedUser(accessToken, request.auth.token);

    const [messages, cards] = await Promise.all([
      listGmailMessages(accessToken, query, maxResults),
      listUserCards(uid),
    ]);

    const result = {
      imported: 0,
      skipped: 0,
      scanned: messages.length,
      errors: [],
    };

    for (const message of messages) {
      try {
        const gmailMessage = await getGmailMessage(accessToken, message.id);
        const parsedTransaction = parseCreditCardTransaction(gmailMessage);

        if (!parsedTransaction) {
          result.skipped += 1;
          continue;
        }

        const matchedCard = matchCardSafely(parsedTransaction, cards);

        if (!matchedCard) {
          result.skipped += 1;
          result.errors.push(
              `Correo ${message.id}: no se encontro una tarjeta compatible.`,
          );
          continue;
        }

        const created = await createCardPurchase(uid, {
          ...parsedTransaction,
          cardId: matchedCard.id,
          gmailMessageId: message.id,
          gmailThreadId: gmailMessage.threadId || null,
          gmailReceivedAt: gmailMessage.internalDate || null,
        });
        if (created) result.imported += 1;
        else result.skipped += 1;
      } catch (error) {
        result.skipped += 1;
        result.errors.push(
            `Correo ${message.id}: ${error.message || "no se pudo procesar"}.`,
        );
        logger.warn("Gmail message import failed", {
          error: error.message,
          messageId: message.id,
          uid,
        });
      }
    }

    logger.info("Gmail import completed", {
      imported: result.imported,
      scanned: result.scanned,
      skipped: result.skipped,
      uid,
    });

    return result;
  } catch (error) {
    if (error instanceof HttpsError) {
      throw error;
    }

    logger.error("Gmail import failed", {
      error: error.message,
      uid,
    });

    throw new HttpsError(
        "internal",
        error.message || "No se pudieron importar correos de Gmail.",
    );
  }
});

exports.importGmailExpenseTransactions = onCall({
  memory: "512MiB",
  secrets: [
    GOOGLE_OAUTH_CLIENT_SECRET,
    GMAIL_TOKEN_ENCRYPTION_KEY,
    OPENAI_API_KEY,
  ],
  timeoutSeconds: 540,
}, handleGmailExpenseTransactions);

async function handleGmailExpenseTransactions(request, options = {}) {
  const startedAtMs = Date.now();
  await assertAuthenticated(request);

  const window = readGmailWindow(request.data);
  const maxResults = readExpenseImportLimit(request.data);
  const previewOnly = request.data && request.data.previewOnly === true;
  const automatic = options.automatic === true;
  const selectedImports = readSelectedImportItems(
      request.data,
      previewOnly,
      automatic,
  );
  const uid = request.auth.uid;

  try {
    const accessToken = await getGmailAccessToken(uid);
    await assertGmailMatchesAuthenticatedUser(accessToken, request.auth.token);

    const [filterContext, categorizationContext] = await Promise.all([
      loadGmailFilterContext(uid),
      loadGmailCategorizationContext(uid),
    ]);

    if (filterContext.rules.length === 0) {
      throw new HttpsError(
          "failed-precondition",
          "Configura al menos una regla de Gmail activa antes de " +
            "analizar o importar.",
      );
    }

    if (!automatic && categorizationContext.categories.length === 0) {
      throw new HttpsError(
          "failed-precondition",
          "Crea al menos una categoria de gasto activa antes de analizar " +
            "o importar correos.",
      );
    }

    validateSelectedImportCategories(
        selectedImports,
        categorizationContext.categories,
    );

    const ruleQuery = buildGmailRuleQuery(filterContext.rules);
    const gmailQuery = [buildGmailDateQuery(window), ruleQuery]
        .filter(Boolean)
        .join(" ");
    const listedMessages = await listGmailMessageIds(
        accessToken,
        gmailQuery,
        GMAIL_MESSAGE_LIMIT,
    );

    let metadataFailures = 0;
    const detailedMessages = await mapWithConcurrency(
        listedMessages.messages,
        GMAIL_READ_CONCURRENCY,
        async (message) => {
          try {
            return await getGmailMessageMetadata(accessToken, message.id);
          } catch (error) {
            metadataFailures += 1;
            logger.warn("Gmail import metadata could not be read", {
              messageId: message.id,
              status: error.code || error.message,
              uid,
            });
            return null;
          }
        },
    );
    const matchedEmails = detailedMessages
        .filter((message) => message && isMessageWithinWindow(message, window))
        .map(toEmailSummary)
        .map((email) => ({
          email,
          rule: findMatchingRule(email, filterContext.rules),
        }))
        .filter((candidate) => Boolean(candidate.rule))
        .sort((first, second) =>
          String(second.email.receivedAt)
              .localeCompare(String(first.email.receivedAt)),
        );
    const selectedCandidates = previewOnly || automatic ?
      matchedEmails :
      matchedEmails.filter(({email}) => selectedImports.has(email.id));

    if (
      !previewOnly &&
      !automatic &&
      selectedCandidates.length !== selectedImports.size
    ) {
      throw new HttpsError(
          "failed-precondition",
          "Uno o mas correos seleccionados ya no estan disponibles. " +
            "Actualiza la vista previa antes de importar.",
      );
    }

    const candidates = previewOnly || automatic ?
      selectedCandidates.slice(0, maxResults) :
      selectedCandidates;
    const result = {
      days: window.days,
      window: {
        from: new Date(window.fromMs).toISOString(),
        to: new Date(window.toMs).toISOString(),
      },
      scanned: listedMessages.messages.length,
      activeRuleCount: filterContext.rules.length,
      activeCategoryCount: categorizationContext.categories.length,
      activeCategoryRuleCount: categorizationContext.rules.length,
      matched: matchedEmails.length,
      processed: candidates.length,
      previewOnly,
      automatic,
      requested: automatic ? candidates.length : selectedImports.size,
      ready: 0,
      imported: 0,
      duplicates: 0,
      skipped: 0,
      missingAssociation: 0,
      categoryReviews: 0,
      categoryFailures: 0,
      unsupported: 0,
      failed: metadataFailures,
      remaining: previewOnly || automatic ?
        Math.max(0, matchedEmails.length - candidates.length) :
        0,
      truncated: (previewOnly || automatic) && (
        listedMessages.truncated || matchedEmails.length > maxResults
      ),
      transactions: [],
      previews: [],
      errors: [],
    };
    const categoryCache = new Map();

    await mapWithConcurrency(
        candidates,
        GMAIL_EXPENSE_PROCESS_CONCURRENCY,
        async (candidate, candidateIndex) => {
          const {email, rule} = candidate;
          let preview = null;

          try {
            const association = getExpenseAssociation(
                rule,
                filterContext.associationIds,
            );
            const [duplicate, gmailMessage] = await Promise.all([
              gmailTransactionExists(uid, email.id),
              getGmailMessage(accessToken, email.id),
            ]);
            const body = await readGmailMessageBody(accessToken, gmailMessage);
            const parsed = parseGmailExpense({
              bank: rule.bank,
              bodyText: stripHtml(body.html),
              from: email.from,
              htmlBody: body.html,
              receivedAt: email.receivedAt,
              subject: email.subject,
            });
            let category = null;
            let categoryError = null;
            const selectedImport = selectedImports.get(email.id);
            const parserReady = parsed.status === "parsed" &&
              parsed.confidence === "high";

            if (parserReady && association && !duplicate) {
              try {
                if (selectedImport) {
                  // Explicit manual choice must work even if IA is down.
                  const suggestion = await getExpenseCategoryAssignment({
                    cache: categoryCache,
                    context: categorizationContext,
                    transaction: parsed.transaction,
                    uid,
                  }).catch(() => null);
                  category = categoryAssignmentForImport(
                      selectedImport.categoryId,
                      categorizationContext.categories,
                      suggestion,
                  );
                } else {
                  category = await getExpenseCategoryAssignment({
                    cache: categoryCache,
                    context: categorizationContext,
                    transaction: parsed.transaction,
                    uid,
                  });
                }
              } catch (error) {
                categoryError = "category-classification-error";
                logger.warn("Gmail expense category classification failed", {
                  error: error.message,
                  messageId: email.id,
                  uid,
                });
              }
            }
            preview = buildExpensePreview({
              association,
              category,
              categoryError,
              duplicate,
              email,
              matchedRule: toMatchedRule(rule, Boolean(association)),
              parsed,
            });
            result.previews[candidateIndex] = preview;

            if (preview.status === "duplicate") {
              result.duplicates += 1;
              result.skipped += 1;
              return;
            }

            if (preview.status === "missing-association") {
              result.missingAssociation += 1;
              result.skipped += 1;
              result.errors.push({
                messageId: email.id,
                reason: preview.status,
              });
              return;
            }

            if (preview.status === "needs-category-review") {
              result.categoryReviews += 1;
              result.skipped += 1;
              result.errors.push({
                messageId: email.id,
                reason: preview.status,
              });
              return;
            }

            const categoryFailed = preview.status === "missing-category" ||
              preview.status === "category-classification-error";
            if (categoryFailed) {
              result.categoryFailures += 1;
              result.skipped += 1;
              result.errors.push({
                messageId: email.id,
                reason: preview.status,
              });
              return;
            }

            if (preview.status !== "ready") {
              result.unsupported += 1;
              result.skipped += 1;
              result.errors.push({
                messageId: email.id,
                reason: preview.status,
              });
              return;
            }

            result.ready += 1;
            if (previewOnly) return;

            const transactionId = await createGmailExpense(uid, {
              ...parsed.transaction,
              ...association,
              categoryId: category.id,
              categoryClassification: category,
              bank: parsed.transaction.bank || rule.bank || null,
              gmailMessageId: email.id,
              gmailThreadId: gmailMessage.threadId || null,
              gmailReceivedAt: gmailMessage.internalDate || null,
              matchedRuleId: rule.id,
              matchedRuleName: rule.name,
            });

            if (!transactionId) {
              preview.status = "duplicate";
              result.ready -= 1;
              result.duplicates += 1;
              result.skipped += 1;
              return;
            }

            result.imported += 1;
            preview.status = "imported";
            preview.transactionId = transactionId;
            result.transactions.push({
              gmailMessageId: email.id,
              id: transactionId,
            });
          } catch (error) {
            result.failed += 1;
            result.skipped += 1;
            result.errors.push({
              messageId: email.id,
              reason: "processing-error",
            });
            if (preview) {
              if (preview.status === "ready") result.ready -= 1;
              preview.status = "processing-error";
              delete preview.transactionId;
            } else {
              result.previews[candidateIndex] = buildExpensePreview({
                association: null,
                duplicate: false,
                email,
                matchedRule: toMatchedRule(rule, false),
                parsed: {status: "processing-error"},
              });
            }
            logger.warn("Gmail expense could not be imported", {
              error: error.message,
              messageId: email.id,
              uid,
            });
          }
        },
    );

    if (!automatic && !previewOnly && result.imported > 0) {
      try {
        await sendGmailPush(uid, result.imported);
      } catch (error) {
        logger.warn("Gmail import push could not be sent", {
          error: error.message,
          imported: result.imported,
          uid,
        });
      }
    }

    logger.info("Gmail expense import completed", {
      durationMs: Date.now() - startedAtMs,
      duplicates: result.duplicates,
      failed: result.failed,
      imported: result.imported,
      matched: result.matched,
      missingAssociation: result.missingAssociation,
      categoryFailures: result.categoryFailures,
      categoryReviews: result.categoryReviews,
      previewOnly,
      automatic,
      processed: result.processed,
      ready: result.ready,
      scanned: result.scanned,
      uid,
      unsupported: result.unsupported,
    });

    return result;
  } catch (error) {
    handleGmailCallableError(
        error,
        "No se pudieron importar los gastos desde Gmail.",
        uid,
    );
  }
}

exports.syncGmailExpensesScheduled = onSchedule({
  maxInstances: 1,
  memory: "512MiB",
  retryCount: 1,
  // Half-hour runs use a second Scheduler job targeting this same function.
  // See syncGmailExpensesScheduled in README.md before changing the schedule.
  schedule: "0 16,19,21 * * *",
  secrets: [
    GOOGLE_OAUTH_CLIENT_SECRET,
    GMAIL_TOKEN_ENCRYPTION_KEY,
    OPENAI_API_KEY,
  ],
  timeZone: "America/Lima",
  timeoutSeconds: 1800,
}, async (event) => {
  const connections = await db
      .collection(GMAIL_OAUTH_CONNECTIONS_COLLECTION)
      .where("status", "==", "connected")
      .get();
  const summaries = await mapWithConcurrency(
      connections.docs,
      GMAIL_SCHEDULED_USER_CONCURRENCY,
      async (connection) => {
        const summary = await runScheduledGmailSyncForConnection(connection);
        try {
          const currentConnection = await connection.ref.get();
          const currentStatus = currentConnection.get("status");
          if (currentStatus === "connected" ||
              currentStatus === "reauthorization_required") {
            await sendGmailPush(connection.id, summary.imported,
                scheduledNotification(event, connection.id, summary));
          }
        } catch (error) {
          logger.warn("Scheduled Gmail sync push could not be sent", {
            error: error.message,
            uid: connection.id,
          });
        }
        return summary;
      },
  );
  const totals = summaries.reduce((result, summary) => ({
    failedUsers: result.failedUsers + (summary.ok ? 0 : 1),
    imported: result.imported + summary.imported,
    processed: result.processed + summary.processed,
    successfulUsers: result.successfulUsers + (summary.ok ? 1 : 0),
  }), {
    failedUsers: 0,
    imported: 0,
    processed: 0,
    successfulUsers: 0,
  });

  logger.info("Scheduled Gmail expense sync completed", {
    connectedUsers: connections.size,
    ...totals,
  });
});

async function runScheduledGmailSyncForConnection(connection) {
  const uid = connection.id;
  const email = normalizeEmail(connection.data().email);

  let result;
  try {
    if (!email) {
      throw new HttpsError("failed-precondition", "Falta el correo de Gmail.",
          {reason: "gmail-connection-email-missing"});
    }
    result = await handleGmailExpenseTransactions({
      auth: {token: {email}, uid},
      data: {
        days: GMAIL_SCHEDULED_SYNC_DAYS,
        maxResults: GMAIL_EXPENSE_IMPORT_MAX_LIMIT,
        previewOnly: false,
      },
    }, {automatic: true});
  } catch (error) {
    const reason = error.details && error.details.reason ||
      error.code ||
      "scheduled-sync-failed";
    try {
      await recordScheduledGmailSyncFailure(connection.ref, reason);
    } catch (statusError) {
      logger.warn("Scheduled Gmail sync failure status could not be saved", {
        error: statusError.message,
        uid,
      });
    }
    logger.warn("Scheduled Gmail sync failed for user", {
      error: error.message,
      reason,
      uid,
    });
    const status = reason === "gmail-reauthorization-required" ?
      "reauthorization-required" : "failed";
    return {
      imported: 0,
      importedWithoutCategory: 0,
      importedWithAI: 0,
      ok: false,
      pending: null,
      processed: 0,
      status,
    };
  }

  const counts = countScheduledGmailTransactions(result.previews);
  try {
    const summary = {
      ...counts,
      categoryReviews: result.categoryReviews,
      duplicates: result.duplicates,
      failed: result.failed,
      imported: result.imported,
      matched: result.matched,
      processed: result.processed,
      skipped: result.skipped,
      unsupported: result.unsupported,
    };

    await updateGmailConnectionIfActive(connection.ref, {
      lastSuccessfulSyncAt: admin.firestore.FieldValue.serverTimestamp(),
      lastSyncAt: admin.firestore.FieldValue.serverTimestamp(),
      lastSyncError: admin.firestore.FieldValue.delete(),
      lastSyncResult: summary,
      lastSyncStatus: "success",
    }, {merge: true});
  } catch (error) {
    logger.warn("Scheduled Gmail sync result could not be saved", {
      error: error.message,
      uid,
    });
  }

  return {
    ...counts,
    imported: result.imported,
    ok: true,
    processed: result.processed,
    status: result.failed > 0 || result.truncated ? "partial" : "success",
  };
}

async function updateGmailConnectionIfActive(ref, data, options) {
  await db.runTransaction(async (transaction) => {
    const deletion = await transaction.get(
        db.collection(DELETIONS_COLLECTION).doc(ref.id),
    );
    const connection = await transaction.get(ref);
    if (deletion.exists || !connection.exists ||
        connection.data().status !== "connected") return;
    transaction.set(ref, data, options);
  });
}

async function recordScheduledGmailSyncFailure(connectionRef, reason) {
  await updateGmailConnectionIfActive(connectionRef, {
    lastSyncAt: admin.firestore.FieldValue.serverTimestamp(),
    lastSyncError: String(reason).slice(0, 160),
    lastSyncStatus: "failed",
  }, {merge: true});
}

exports.getGmailEmails = onCall({
  memory: "512MiB",
  secrets: [GOOGLE_OAUTH_CLIENT_SECRET, GMAIL_TOKEN_ENCRYPTION_KEY],
  timeoutSeconds: 300,
}, async (request) => {
  await assertAuthenticated(request);

  const window = readGmailWindow(request.data);
  const uid = request.auth.uid;

  try {
    const accessToken = await getGmailAccessToken(uid);
    await assertGmailMatchesAuthenticatedUser(accessToken, request.auth.token);

    const filterContext = await loadGmailFilterContext(uid);
    const ruleQuery = buildGmailRuleQuery(filterContext.rules);
    const gmailQuery = [buildGmailDateQuery(window), ruleQuery]
        .filter(Boolean)
        .join(" ");
    const listedMessages = await listGmailMessageIds(
        accessToken,
        gmailQuery,
        GMAIL_MESSAGE_LIMIT,
    );
    let failed = 0;
    const detailedMessages = await mapWithConcurrency(
        listedMessages.messages,
        GMAIL_READ_CONCURRENCY,
        async (message) => {
          try {
            return await getGmailMessageMetadata(accessToken, message.id);
          } catch (error) {
            failed += 1;
            logger.warn("Gmail message metadata could not be read", {
              messageId: message.id,
              status: error.code || error.message,
              uid,
            });
            return null;
          }
        },
    );
    const emailsWithinWindow = detailedMessages
        .filter((message) => message && isMessageWithinWindow(message, window))
        .map(toEmailSummary);
    let invalidAssociations = 0;
    const emails = emailsWithinWindow
        .flatMap((email) => {
          if (filterContext.rules.length === 0) {
            return [{...email, matchedRule: null}];
          }

          const matchedRule = findMatchingRule(email, filterContext.rules);
          if (!matchedRule) return [];

          const associationValid = isRuleAssociationValid(
              matchedRule,
              filterContext.associationIds,
          );
          if (!associationValid) invalidAssociations += 1;

          return [{
            ...email,
            matchedRule: toMatchedRule(matchedRule, associationValid),
          }];
        })
        .sort((first, second) =>
          String(second.receivedAt).localeCompare(String(first.receivedAt)),
        );
    const filteringActive = filterContext.rules.length > 0;

    logger.info("Gmail email listing completed", {
      activeRules: filterContext.rules.length,
      failed,
      filteredOut: filteringActive ?
        emailsWithinWindow.length - emails.length :
        0,
      invalidAssociations,
      returned: emails.length,
      scanned: listedMessages.messages.length,
      truncated: listedMessages.truncated,
      uid,
    });

    return {
      days: window.days,
      window: {
        from: new Date(window.fromMs).toISOString(),
        to: new Date(window.toMs).toISOString(),
      },
      scanned: listedMessages.messages.length,
      withinWindow: emailsWithinWindow.length,
      returned: emails.length,
      failed,
      truncated: listedMessages.truncated,
      filtering: {
        active: filteringActive,
        activeRuleCount: filterContext.rules.length,
        filteredOut: filteringActive ?
          emailsWithinWindow.length - emails.length :
          0,
        invalidAssociations,
      },
      emails,
    };
  } catch (error) {
    handleGmailCallableError(
        error,
        "No se pudieron recuperar los correos.",
        uid,
    );
  }
});

exports.getGmailEmailHtml = onCall({
  memory: "256MiB",
  secrets: [GOOGLE_OAUTH_CLIENT_SECRET, GMAIL_TOKEN_ENCRYPTION_KEY],
  timeoutSeconds: 120,
}, async (request) => {
  await assertAuthenticated(request);

  const messageId = readGmailMessageId(request.data);
  const uid = request.auth.uid;

  try {
    const accessToken = await getGmailAccessToken(uid);
    await assertGmailMatchesAuthenticatedUser(accessToken, request.auth.token);

    const message = await getGmailMessage(accessToken, messageId);
    const body = await readGmailMessageBody(accessToken, message);
    const htmlWasTruncated = body.html.length > MAX_EMAIL_HTML_CHARACTERS;
    const html = htmlWasTruncated ?
      `${body.html.slice(0, MAX_EMAIL_HTML_CHARACTERS)}\n` +
        "<p><strong>Vista previa truncada por seguridad.</strong></p>" :
      body.html;

    logger.info("Gmail email HTML retrieved", {
      bodyType: body.bodyType,
      htmlWasTruncated,
      messageId,
      uid,
    });

    return {
      email: toEmailSummary(message),
      html,
      bodyType: body.bodyType,
      truncated: htmlWasTruncated,
    };
  } catch (error) {
    handleGmailCallableError(
        error,
        "No se pudo recuperar el contenido del correo.",
        uid,
    );
  }
});

async function assertAuthenticated(request) {
  if (!request.auth) {
    throw new HttpsError(
        "unauthenticated",
        "Debes iniciar sesion para acceder a Gmail.",
    );
  }
  await assertAccountActive(request.auth.uid);
}

async function assertAccountActive(uid, transaction = null) {
  const ref = db.collection(DELETIONS_COLLECTION).doc(uid);
  const state = await (transaction ? transaction.get(ref) : ref.get());
  if (state.exists) {
    throw new HttpsError("failed-precondition",
        "La cuenta está en proceso de eliminación. Reintenta eliminarla.");
  }
}

function getGmailConnectionDocument(uid) {
  return db.collection(GMAIL_OAUTH_CONNECTIONS_COLLECTION).doc(uid);
}

function readGoogleOAuthClientId() {
  const clientId = String(GOOGLE_OAUTH_CLIENT_ID.value() || "").trim();

  if (!clientId) {
    throw new HttpsError(
        "failed-precondition",
        "La conexión OAuth de Gmail aún no está configurada.",
        {reason: "gmail-oauth-not-configured"},
    );
  }

  return clientId;
}

function readGmailAuthorizationCode(data) {
  const code = readRequiredString(data, "code").trim();

  if (code.length > 4096 || /[\r\n]/.test(code)) {
    throw new HttpsError(
        "invalid-argument",
        "El código de autorización de Gmail no es válido.",
    );
  }

  return code;
}

function readGmailOAuthRedirectUri(request) {
  if (request.data && request.data.platform === "ios") {
    return "";
  }

  const value = readRequiredString(request.data, "redirectUri").trim();
  let redirectUrl;

  try {
    redirectUrl = new URL(value);
  } catch (error) {
    throw new HttpsError(
        "invalid-argument",
        "El origen de autorización de Gmail no es válido.",
    );
  }

  const localDevelopment = ["localhost", "127.0.0.1", "[::1]"]
      .includes(redirectUrl.hostname);
  if (redirectUrl.protocol !== "https:" && !localDevelopment) {
    throw new HttpsError(
        "invalid-argument",
        "La autorización de Gmail requiere un origen HTTPS.",
    );
  }

  if (value !== redirectUrl.origin) {
    throw new HttpsError(
        "invalid-argument",
        "redirectUri debe contener solamente el origen de la aplicación.",
    );
  }

  const requestOrigin = String(
      request.rawRequest && request.rawRequest.headers.origin || "",
  ).trim();
  if (!requestOrigin || requestOrigin !== redirectUrl.origin) {
    throw new HttpsError(
        "permission-denied",
        "El origen de la autorización de Gmail no coincide con la aplicación.",
    );
  }

  return redirectUrl.origin;
}

function readPushDeviceId(data) {
  const value = readRequiredString(data, "deviceId").trim();

  if (!/^[A-Za-z0-9_-]{16,128}$/.test(value)) {
    throw new HttpsError(
        "invalid-argument",
        "deviceId no es valido.",
    );
  }

  return value;
}

function readPushToken(data) {
  const value = readRequiredString(data, "token").trim();

  if (value.length < 20 || value.length > 4096 || /[\r\n]/.test(value)) {
    throw new HttpsError(
        "invalid-argument",
        "El token de notificaciones no es valido.",
    );
  }

  return value;
}

function readPushPlatform(data) {
  const value = readRequiredString(data, "platform").trim().toLowerCase();

  if (!["ios", "android", "web"].includes(value)) {
    throw new HttpsError(
        "invalid-argument",
        "La plataforma de notificaciones no es valida.",
    );
  }

  return value;
}

async function getGmailAccessToken(uid) {
  await assertAccountActive(uid);
  const cached = gmailAccessTokenCache.get(uid);
  if (cached && cached.expiresAt > Date.now()) return cached.accessToken;

  const connectionRef = getGmailConnectionDocument(uid);
  const connection = await connectionRef.get();
  const data = connection.exists ? connection.data() : null;

  if (!data || data.status !== "connected" || !data.refreshToken) {
    const reason = data && data.status === "reauthorization_required" ?
      "gmail-reauthorization-required" :
      "gmail-not-connected";
    throw new HttpsError(
        "failed-precondition",
        reason === "gmail-not-connected" ?
          "Conecta Gmail antes de consultar tus correos." :
          "La autorización de Gmail venció. Vuelve a conectar tu cuenta.",
        {reason},
    );
  }

  let refreshToken;
  try {
    refreshToken = readStoredRefreshToken(data);
  } catch (error) {
    logger.error("Stored Gmail credential could not be decrypted", {
      error: error.message,
      uid,
    });
    throw new HttpsError(
        "failed-precondition",
        "La credencial guardada de Gmail no es válida. " +
          "Vuelve a conectar Gmail.",
        {reason: "gmail-reauthorization-required"},
    );
  }

  try {
    const tokens = await refreshGoogleAccessToken({
      clientId: readGoogleOAuthClientId(),
      clientSecret: GOOGLE_OAUTH_CLIENT_SECRET.value(),
      refreshToken,
    });

    if (tokens.refreshToken) {
      await updateGmailConnectionIfActive(connectionRef, {
        refreshToken: encryptRefreshToken(
            tokens.refreshToken,
            GMAIL_TOKEN_ENCRYPTION_KEY.value(),
        ),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, {merge: true});
    }

    cacheGmailAccessToken(uid, tokens);
    return tokens.accessToken;
  } catch (error) {
    if (error instanceof GoogleOAuthError && error.code === "invalid_grant") {
      gmailAccessTokenCache.delete(uid);
      await updateGmailConnectionIfActive(connectionRef, {
        status: "reauthorization_required",
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, {merge: true});
      throw new HttpsError(
          "failed-precondition",
          "La autorización de Gmail venció o fue revocada. " +
            "Vuelve a conectarla.",
          {reason: "gmail-reauthorization-required"},
      );
    }

    logger.error("Gmail access token refresh failed", {
      error: error.message,
      uid,
    });
    throw new HttpsError(
        "unavailable",
        "No pudimos renovar temporalmente el acceso a Gmail. " +
          "Inténtalo de nuevo.",
        {reason: "gmail-refresh-temporary-failure"},
    );
  }
}

function readStoredRefreshToken(connection) {
  if (!connection || !connection.refreshToken) return "";

  return decryptRefreshToken(
      connection.refreshToken,
      GMAIL_TOKEN_ENCRYPTION_KEY.value(),
  );
}

function cacheGmailAccessToken(uid, tokens) {
  const usableForMs = Math.max(5000, (tokens.expiresIn * 1000) - 60000);
  gmailAccessTokenCache.set(uid, {
    accessToken: tokens.accessToken,
    expiresAt: Date.now() + usableForMs,
  });
}

function handleGmailOAuthCallableError(error, fallbackMessage, uid) {
  if (error instanceof HttpsError) throw error;

  logger.error("Gmail OAuth connection failed", {
    code: error.code || null,
    error: error.message,
    uid,
  });

  if (error instanceof GoogleOAuthError) {
    throw new HttpsError(
        "failed-precondition",
        "Google rechazó la autorización. Inténtalo nuevamente.",
        {reason: "gmail-oauth-code-rejected"},
    );
  }

  throw new HttpsError("internal", error.message || fallbackMessage);
}

function readGmailWindow(data) {
  const days = data && data.days;

  try {
    return createGmailWindow(days);
  } catch (error) {
    throw new HttpsError(
        "invalid-argument",
        "days debe ser un numero entero entre 1 y 60.",
    );
  }
}

function readGmailMessageId(data) {
  const messageId = readRequiredString(data, "messageId").trim();

  if (!/^[A-Za-z0-9_-]{1,256}$/.test(messageId)) {
    throw new HttpsError("invalid-argument", "messageId no es valido.");
  }

  return messageId;
}

function handleGmailCallableError(error, fallbackMessage, uid) {
  if (error instanceof HttpsError) {
    throw error;
  }

  logger.error("Gmail callable failed", {
    error: error.message,
    uid,
  });

  throw new HttpsError("internal", error.message || fallbackMessage);
}

function readRequiredString(data, field) {
  const value = data && data[field];

  if (!value || typeof value !== "string") {
    throw new HttpsError("invalid-argument", `${field} es obligatorio.`);
  }

  return value;
}

function readOptionalString(data, field) {
  const value = data && data[field];

  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function readMaxResults(data) {
  const value = Number(data && data.maxResults);

  if (!Number.isFinite(value)) {
    return 10;
  }

  return Math.min(Math.max(Math.trunc(value), 1), 25);
}

function readExpenseImportLimit(data) {
  const value = data && data.maxResults;

  if (value === undefined || value === null || value === "") {
    return GMAIL_EXPENSE_IMPORT_DEFAULT_LIMIT;
  }

  const normalizedValue = Number(value);
  if (!Number.isInteger(normalizedValue) || normalizedValue < 1) {
    throw new HttpsError(
        "invalid-argument",
        "maxResults debe ser un numero entero positivo.",
    );
  }

  return Math.min(normalizedValue, GMAIL_EXPENSE_IMPORT_MAX_LIMIT);
}

function readSelectedImportItems(data, previewOnly, automatic = false) {
  if (previewOnly || automatic) return new Map();

  const items = data && data.items;
  if (!Array.isArray(items) || items.length === 0) {
    throw new HttpsError(
        "invalid-argument",
        "Selecciona al menos una transaccion para importar.",
    );
  }

  if (items.length > GMAIL_EXPENSE_IMPORT_MAX_LIMIT) {
    throw new HttpsError(
        "invalid-argument",
        `Solo puedes importar hasta ${GMAIL_EXPENSE_IMPORT_MAX_LIMIT} ` +
          "transacciones por solicitud.",
    );
  }

  const selectedImports = new Map();
  for (const item of items) {
    const gmailMessageId = String(item && item.gmailMessageId || "").trim();
    const categoryId = String(item && item.categoryId || "").trim();

    if (!/^[A-Za-z0-9_-]{1,256}$/.test(gmailMessageId)) {
      throw new HttpsError(
          "invalid-argument",
          "Uno de los correos seleccionados no es valido.",
      );
    }
    if (!categoryId || categoryId.length > 160 || categoryId.includes("/")) {
      throw new HttpsError(
          "invalid-argument",
          "Cada transaccion seleccionada debe tener una categoria valida.",
      );
    }
    if (selectedImports.has(gmailMessageId)) {
      throw new HttpsError(
          "invalid-argument",
          "No se puede importar el mismo correo mas de una vez.",
      );
    }

    selectedImports.set(gmailMessageId, {categoryId, gmailMessageId});
  }

  return selectedImports;
}

function validateSelectedImportCategories(selectedImports, categories) {
  for (const item of selectedImports.values()) {
    try {
      categoryAssignmentFromUser(item.categoryId, categories);
    } catch (error) {
      throw new HttpsError("invalid-argument", error.message);
    }
  }
}

async function listGmailMessages(accessToken, query, maxResults) {
  const url = new URL(GMAIL_MESSAGES_URL);
  url.searchParams.set("q", query);
  url.searchParams.set("maxResults", String(maxResults));

  const response = await fetchGmail(accessToken, url);
  const payload = await response.json();

  return Array.isArray(payload.messages) ? payload.messages : [];
}

async function listGmailMessageIds(accessToken, query, limit) {
  const messages = [];
  let pageToken = "";
  let nextPageToken = "";

  do {
    const url = new URL(GMAIL_MESSAGES_URL);
    const remaining = limit - messages.length;
    url.searchParams.set("q", query);
    url.searchParams.set(
        "maxResults",
        String(Math.min(GMAIL_MESSAGE_PAGE_SIZE, remaining)),
    );
    if (pageToken) url.searchParams.set("pageToken", pageToken);

    const response = await fetchGmail(accessToken, url);
    const payload = await response.json();
    const pageMessages = Array.isArray(payload.messages) ?
      payload.messages :
      [];
    messages.push(...pageMessages.slice(0, remaining));
    nextPageToken = String(payload.nextPageToken || "");
    pageToken = nextPageToken;
  } while (pageToken && messages.length < limit);

  return {
    messages,
    truncated: Boolean(nextPageToken && messages.length >= limit),
  };
}

async function getGmailMessage(accessToken, messageId) {
  const url = new URL(`${GMAIL_MESSAGES_URL}/${encodeURIComponent(messageId)}`);
  url.searchParams.set("format", "full");

  const response = await fetchGmail(accessToken, url);

  return response.json();
}

async function getGmailMessageMetadata(accessToken, messageId) {
  const url = new URL(`${GMAIL_MESSAGES_URL}/${encodeURIComponent(messageId)}`);
  url.searchParams.set("format", "metadata");
  url.searchParams.append("metadataHeaders", "From");
  url.searchParams.append("metadataHeaders", "Subject");

  const response = await fetchGmail(accessToken, url);

  return response.json();
}

async function getGmailAttachmentData(accessToken, messageId, attachmentId) {
  const url = new URL(
      `${GMAIL_MESSAGES_URL}/${encodeURIComponent(messageId)}` +
      `/attachments/${encodeURIComponent(attachmentId)}`,
  );
  const response = await fetchGmail(accessToken, url);
  const payload = await response.json();

  return String(payload.data || "");
}

async function readGmailMessageBody(accessToken, message) {
  const htmlPart = findBodyPart(message.payload, "text/html");
  const html = await readGmailPart(accessToken, message.id, htmlPart);

  if (html) {
    return {bodyType: "html", html};
  }

  const plainTextPart = findBodyPart(message.payload, "text/plain");
  const plainText = await readGmailPart(
      accessToken,
      message.id,
      plainTextPart,
  );

  if (plainText) {
    return {
      bodyType: "plain",
      html: plainTextToHtml(plainText),
    };
  }

  return {
    bodyType: "empty",
    html: "<p>Este correo no contiene un cuerpo que se pueda mostrar.</p>",
  };
}

async function readGmailPart(accessToken, messageId, part) {
  if (!part || !part.body) return "";

  if (part.body.data) {
    return decodeBase64Url(part.body.data);
  }

  if (part.body.attachmentId) {
    const data = await getGmailAttachmentData(
        accessToken,
        messageId,
        part.body.attachmentId,
    );
    return decodeBase64Url(data);
  }

  return "";
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await mapper(items[currentIndex], currentIndex);
    }
  }

  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(Array.from({length: workerCount}, worker));

  return results;
}

async function sendGmailPush(uid, imported, scheduled = null) {
  await assertAccountActive(uid);
  const devices = await db
      .collection(PUSH_DEVICES_COLLECTION)
      .where("uid", "==", uid)
      .get();
  const targets = devices.docs.flatMap((snapshot) => {
    const device = snapshot.data();
    const token = String(device.token || "").trim();
    if (device.enabled === false || !token) return [];
    const payload = gmailNotificationForDevice(device, imported, scheduled);
    return payload ? [{message: {...payload, token}, snapshot}] : [];
  })
      .slice(0, 500);

  if (targets.length === 0) return;

  if (scheduled) {
    const scheduledTargets = targets.filter(({message}) =>
      message.data.type === scheduled.data.type,
    );
    if (scheduledTargets.length > 0) {
      let budgetText = "No se pudo consultar el presupuesto del mes.";
      try {
        const remaining = await readMonthlyBudgetRemaining(
            db.collection(USERS_COLLECTION).doc(uid),
        );
        budgetText = monthlyBudgetNotificationText(remaining);
      } catch (error) {
        logger.warn("Monthly budget could not be read for Gmail push", {
          error: error.message,
          uid,
        });
      }
      for (const {message} of scheduledTargets) {
        message.notification = {
          ...message.notification,
          body: `${budgetText}\n${message.notification.body}`,
        };
      }
    }
  }

  const response = await admin.messaging().sendEach(
      targets.map(({message}) => message),
  );
  const invalidTokenCodes = [
    "messaging/invalid-registration-token",
    "messaging/registration-token-not-registered",
  ];
  await Promise.all(response.responses.map(async (item, index) => {
    if (!item.error || !invalidTokenCodes.includes(item.error.code)) return;
    const {snapshot} = targets[index];
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(snapshot.ref);
      if (current.get("uid") === uid &&
          current.get("token") === snapshot.get("token")) {
        transaction.delete(snapshot.ref);
      }
    });
  }));

  logger.info("Gmail push completed", {
    failed: response.failureCount,
    failureCodes: [...new Set(response.responses
        .filter((item) => item.error).map((item) => item.error.code))],
    imported,
    scheduled: Boolean(scheduled),
    sent: response.successCount,
    uid,
  });
}

async function fetchGmail(accessToken, url) {
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (response.status === 401) {
    throw new HttpsError(
        "failed-precondition",
        "Gmail rechazó la credencial renovada. Vuelve a conectar tu cuenta.",
        {reason: "gmail-reauthorization-required"},
    );
  }

  if (response.status === 403) {
    throw new HttpsError(
        "permission-denied",
        "Gmail rechazó esta consulta. Revisa los permisos o inténtalo después.",
        {reason: "gmail-request-forbidden"},
    );
  }

  if (!response.ok) {
    const details = await response.text();
    throw new Error(`Gmail respondio con HTTP ${response.status}: ${details}`);
  }

  return response;
}

async function assertGmailMatchesAuthenticatedUser(accessToken, authToken) {
  const identities = authToken && authToken.firebase &&
    authToken.firebase.identities || {};
  const appleAccount = Boolean(identities["apple.com"]);
  const expectedEmail = appleAccount ? "" :
    normalizeEmail(authToken && authToken.email);
  const response = await fetchGmail(accessToken, new URL(GMAIL_PROFILE_URL));
  const profile = await response.json();
  const gmailEmail = normalizeEmail(profile.emailAddress);

  if (expectedEmail && gmailEmail && gmailEmail !== expectedEmail) {
    throw new HttpsError(
        "permission-denied",
        "El Gmail autorizado no coincide con tu usuario de ControlCash.",
        {reason: "gmail-account-mismatch"},
    );
  }

  return profile;
}

async function loadGmailFilterContext(uid) {
  const userRef = db.collection(USERS_COLLECTION).doc(uid);
  const rulesSnapshot = await userRef
      .collection(GMAIL_FILTER_RULES_COLLECTION)
      .get();
  const rules = prepareAndSortFilterRules(
      rulesSnapshot.docs.map((documentSnapshot) => ({
        id: documentSnapshot.id,
        ...documentSnapshot.data(),
      })),
  );
  const associationTypes = new Set(
      rules.map((rule) => rule.associationType).filter(Boolean),
  );
  const associationIds = {
    account: new Set(),
    card: new Set(),
  };
  const reads = [];

  if (associationTypes.has("account")) {
    reads.push(
        userRef.collection(ACCOUNTS_COLLECTION).get()
            .then((snapshot) => {
              snapshot.docs.forEach((documentSnapshot) => {
                if (documentSnapshot.data().isActive !== false) {
                  associationIds.account.add(documentSnapshot.id);
                }
              });
            }),
    );
  }

  if (associationTypes.has("card")) {
    reads.push(
        userRef.collection(CARDS_COLLECTION).get()
            .then((snapshot) => {
              snapshot.docs.forEach((documentSnapshot) => {
                if (documentSnapshot.data().isActive !== false) {
                  associationIds.card.add(documentSnapshot.id);
                }
              });
            }),
    );
  }

  await Promise.all(reads);

  return {associationIds, rules};
}

async function loadGmailCategorizationContext(uid) {
  const userRef = db.collection(USERS_COLLECTION).doc(uid);
  const [categoriesSnapshot, rulesSnapshot] = await Promise.all([
    userRef.collection(CATEGORIES_COLLECTION).get(),
    userRef.collection(GMAIL_CATEGORY_RULES_COLLECTION).get(),
  ]);
  const categories = categoriesSnapshot.docs
      .map((documentSnapshot) => ({
        id: documentSnapshot.id,
        ...documentSnapshot.data(),
      }))
      .filter((category) =>
        category.isActive !== false &&
        (category.type || "expense") === "expense" &&
        String(category.name || "").trim(),
      )
      .map((category) => ({
        id: category.id,
        name: String(category.name).trim().slice(0, 120),
      }))
      .sort((first, second) => first.name.localeCompare(second.name, "es"));
  const rules = prepareAndSortCategoryRules(
      rulesSnapshot.docs.map((documentSnapshot) => ({
        id: documentSnapshot.id,
        ...documentSnapshot.data(),
      })),
      categories,
  );

  return {categories, rules};
}

async function getExpenseCategoryAssignment({
  cache, context, transaction, uid,
}) {
  const rule = findMatchingCategoryRule(transaction, context.rules);
  if (rule) return categoryAssignmentFromRule(rule);
  if (!GMAIL_AI_ENABLED.value()) return null;
  const ref = getGmailConnectionDocument(uid);
  const stillAuthorized = async () => {
    await assertAccountActive(uid);
    const connection = await ref.get();
    return connection.exists && hasAiConsent(connection.data());
  };
  if (!(await stillAuthorized())) return null;
  const cacheKey = transaction.merchant;
  if (cache && cache.has(cacheKey)) return cache.get(cacheKey);
  const authorize = () => db.runTransaction(async (tx) => {
    await assertAccountActive(uid, tx);
    const connection = await tx.get(ref);
    if (!connection.exists) return false;
    const day = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Lima", year: "numeric", month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const quota = nextQuotaState(connection.data(), day);
    if (!quota) return false;
    tx.update(ref, quota);
    return true;
  });
  const classification = classifyExpenseWithOpenAI({
    apiKey: OPENAI_API_KEY.value(),
    categories: context.categories,
    transaction,
    authorize,
    stillAuthorized,
  });
  if (cache) cache.set(cacheKey, classification);
  return classification;
}

function isRuleAssociationValid(rule, associationIds) {
  if (!rule.associationType) return true;
  if (!rule.associationId) return false;

  return associationIds[rule.associationType].has(rule.associationId);
}

function getExpenseAssociation(rule, associationIds) {
  if (
    !rule.associationType ||
    !rule.associationId ||
    !isRuleAssociationValid(rule, associationIds)
  ) {
    return null;
  }

  if (rule.associationType === "card") {
    return {
      accountId: null,
      cardId: rule.associationId,
      paymentMethod: "credit",
    };
  }

  return {
    accountId: rule.associationId,
    cardId: null,
    paymentMethod: "debit",
  };
}

async function gmailTransactionExists(uid, gmailMessageId) {
  const snapshot = await db
      .collection(USERS_COLLECTION)
      .doc(uid)
      .collection(TRANSACTIONS_COLLECTION)
      .where("gmailMessageId", "==", gmailMessageId)
      .limit(1)
      .get();

  return !snapshot.empty;
}

async function createGmailExpense(uid, transaction) {
  if (!transaction.categoryId) {
    throw new Error("La categoria es obligatoria para importar el gasto.");
  }

  const transactionRef = db
      .collection(USERS_COLLECTION)
      .doc(uid)
      .collection(TRANSACTIONS_COLLECTION)
      .doc(`gmail_${transaction.gmailMessageId}`);

  return db.runTransaction(async (firestoreTransaction) => {
    await assertAccountActive(uid, firestoreTransaction);
    const existing = await firestoreTransaction.get(transactionRef);
    if (existing.exists) return null;

    firestoreTransaction.create(transactionRef, {
      id: transactionRef.id,
      type: "expense",
      amount: transaction.amount,
      date: transaction.date,
      description: transaction.description,
      categoryId: transaction.categoryId,
      accountId: transaction.accountId,
      destinationAccountId: null,
      cardId: transaction.cardId,
      paymentMethod: transaction.paymentMethod,
      currency: transaction.currency,
      source: "gmail",
      isRecurring: false,
      bank: transaction.bank,
      gmailMessageId: transaction.gmailMessageId,
      gmailThreadId: transaction.gmailThreadId,
      gmailReceivedAt: transaction.gmailReceivedAt,
      gmailImportedAt: admin.firestore.FieldValue.serverTimestamp(),
      gmailFilterRuleId: transaction.matchedRuleId,
      gmailFilterRuleName: transaction.matchedRuleName,
      gmailParserVersion: transaction.parserVersion,
      gmailParserId: transaction.parserId || null,
      gmailMerchant: transaction.merchant,
      gmailCardLastFour: transaction.cardLastFour,
      gmailBankOperationId: transaction.bankOperationId || null,
      gmailTransactionTime: transaction.time || null,
      gmailCategorySource: transaction.categoryClassification.source,
      categorySource: transaction.categoryClassification.source === "user" ?
        "manual" : transaction.categoryClassification.source,
      gmailCategoryReviewed:
        transaction.categoryClassification.reviewed === true,
      gmailCategoryConfidence: transaction.categoryClassification.confidence,
      gmailCategoryReason: transaction.categoryClassification.reason || null,
      gmailCategoryRuleId: transaction.categoryClassification.ruleId || null,
      gmailCategoryRuleName:
        transaction.categoryClassification.ruleName || null,
      gmailCategoryModel: transaction.categoryClassification.model || null,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    return transactionRef.id;
  });
}

async function listUserCards(uid) {
  const snapshot = await db
      .collection(USERS_COLLECTION)
      .doc(uid)
      .collection(CARDS_COLLECTION)
      .where("isActive", "==", true)
      .get();

  return snapshot.docs.map((documentSnapshot) => ({
    id: documentSnapshot.id,
    ...documentSnapshot.data(),
  }));
}

async function createCardPurchase(uid, transaction) {
  const transactionRef = db
      .collection(USERS_COLLECTION)
      .doc(uid)
      .collection(TRANSACTIONS_COLLECTION)
      .doc(`gmail_${transaction.gmailMessageId}`);

  return db.runTransaction(async (firestoreTransaction) => {
    await assertAccountActive(uid, firestoreTransaction);
    const existing = await firestoreTransaction.get(transactionRef);
    if (existing.exists) return false;
    firestoreTransaction.create(transactionRef, {
      id: transactionRef.id,
      type: "card_purchase",
      amount: transaction.amount,
      date: transaction.date,
      description: transaction.description,
      categoryId: null,
      accountId: null,
      destinationAccountId: null,
      cardId: transaction.cardId,
      paymentMethod: "credit",
      currency: transaction.currency,
      gmailMessageId: transaction.gmailMessageId,
      gmailThreadId: transaction.gmailThreadId,
      gmailReceivedAt: transaction.gmailReceivedAt,
      gmailImportedAt: admin.firestore.FieldValue.serverTimestamp(),
      source: "gmail",
      bank: transaction.bank || null,
      cardLastFour: transaction.cardLastFour || null,
      parserVersion: transaction.parserVersion || "generic-provisional-v1",
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    return true;
  });
}

function parseCreditCardTransaction(message) {
  const headers = getHeaders(message);
  const text = [
    headers.subject,
    headers.from,
    decodePayloadText(message.payload),
  ].join("\n");
  const amount = extractAmount(text);

  if (!amount) {
    return null;
  }

  const parserResult = selectParser(
      {text, headers},
      [new GenericProvisionalEmailParser()],
  );
  if (parserResult.status !== "parsed") return null;

  return {
    amount: amount.value,
    currency: amount.currency,
    date: extractTransactionDate(text, headers.date, message.internalDate),
    description: extractDescription(text, headers.subject),
    lookupText: normalizeLookupText(text),
    parserVersion: parserResult.transaction.parserVersion,
  };
}

function getHeaders(message) {
  const headers = message && message.payload && message.payload.headers;
  const headerMap = Array.isArray(headers) ? headers : [];

  return {
    date: getHeaderValue(headerMap, "date"),
    from: getHeaderValue(headerMap, "from"),
    subject: getHeaderValue(headerMap, "subject"),
  };
}

function getHeaderValue(headers, headerName) {
  const header = headers.find(
      (item) => String(item.name || "").toLowerCase() === headerName,
  );

  return header ? String(header.value || "") : "";
}

function decodePayloadText(payload) {
  if (!payload) {
    return "";
  }

  const ownText = decodeBody(payload.body && payload.body.data);
  const childText = Array.isArray(payload.parts) ?
    payload.parts.map(decodePayloadText).join("\n") :
    "";

  if (payload.mimeType === "text/html") {
    return stripHtml(`${ownText}\n${childText}`);
  }

  return `${ownText}\n${childText}`;
}

function decodeBody(data) {
  if (!data) {
    return "";
  }

  const normalizedData = data.replace(/-/g, "+").replace(/_/g, "/");

  return Buffer.from(normalizedData, "base64").toString("utf8");
}

function stripHtml(value) {
  return value
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:div|p|li|tr|table|h[1-6])>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/[ \t]+/g, " ")
      .replace(/\n\s+/g, "\n");
}

function extractAmount(text) {
  const patterns = [
    /\b(S\/\.?|PEN|SOLES?)\s*([0-9][0-9.,]*)/i,
    /\b(US\$|USD|\$)\s*([0-9][0-9.,]*)/i,
    /\b([0-9][0-9.,]*)\s*(S\/\.?|PEN|SOLES?|USD|US\$|\$)\b/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);

    if (!match) {
      continue;
    }

    const firstTokenIsNumber = /^[0-9]/.test(match[1]);
    const rawAmount = firstTokenIsNumber ? match[1] : match[2];
    const rawCurrency = firstTokenIsNumber ? match[2] : match[1];
    const value = normalizeAmount(rawAmount);

    if (value > 0) {
      return {
        currency: normalizeCurrency(rawCurrency),
        value,
      };
    }
  }

  return null;
}

function normalizeAmount(value) {
  const cleanValue = String(value).replace(/[^\d.,]/g, "");
  const hasDecimalComma = cleanValue.includes(",") && !cleanValue.includes(".");
  const decimalSeparator = hasDecimalComma ?
    "," :
    ".";
  const normalizedValue = decimalSeparator === "," ?
    cleanValue.replace(/\./g, "").replace(",", ".") :
    cleanValue.replace(/,/g, "");

  return Number(normalizedValue);
}

function normalizeCurrency(value) {
  return /US|\$|USD/i.test(value) ? "USD" : "PEN";
}

function extractTransactionDate(text, headerDate, internalDate) {
  const dateMatch = text.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/);

  if (dateMatch) {
    const day = dateMatch[1].padStart(2, "0");
    const month = dateMatch[2].padStart(2, "0");
    const year = normalizeYear(dateMatch[3]);

    return `${year}-${month}-${day}`;
  }

  const timestamp = Number(internalDate);
  const fallbackDate = Number.isFinite(timestamp) ?
    new Date(timestamp) :
    new Date(headerDate);

  if (Number.isNaN(fallbackDate.getTime())) {
    return new Date().toISOString().slice(0, 10);
  }

  return fallbackDate.toISOString().slice(0, 10);
}

function normalizeYear(value) {
  if (value.length === 2) {
    return `20${value}`;
  }

  return value;
}

function extractDescription(text, subject) {
  const normalizedLines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  const merchantLine = normalizedLines.find((line) =>
    /\b(comercio|establecimiento|consumo en|compra en)\b/i.test(line),
  );
  const source = merchantLine || subject || "Compra con tarjeta";
  const description = source
      .replace(/\s+/g, " ")
      .replace(/^(comercio|establecimiento)\s*:?\s*/i, "")
      .trim();

  return description.slice(0, 180) || "Compra con tarjeta";
}

function normalizeLookupText(value) {
  return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}
