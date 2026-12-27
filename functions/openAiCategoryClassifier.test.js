"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {
  AI_CONSENT_VERSION, DAILY_LIMIT, AI_MODEL, buildInput,
  classifyExpenseWithOpenAI, nextQuotaState, hasAiConsent,
} = require("./openAiCategoryClassifier");
const categories = [{id: "secret-id-1", name: "Alimentación"},
  {id: "secret-id-2", name: "Transporte"}];
const transaction = {merchant: "CAFÉ DEMO", amount: 55, date: "2026-12-26",
  cardLastFour: "1234", description: "personal-secret", gmailMessageId: "abc"};
const completed = (value) => ({status: "completed", output: [{
  type: "message", content: [{type: "output_text",
    text: JSON.stringify(value)}],
}]});
const base = {
  apiKey: "test-placeholder", categories, transaction,
  authorize: async () => true,
  stillAuthorized: async () => true,
};

test("consent absent or disabled never calls provider", async () => {
  let calls = 0;
  const fetchImpl = () => {
    calls++; throw Error("unexpected");
  };
  assert.equal(await classifyExpenseWithOpenAI({...base, authorize: async () =>
    false, fetchImpl}), null);
  assert.equal(await classifyExpenseWithOpenAI({
    ...base, apiKey: "", fetchImpl,
  }), null);
  assert.equal(calls, 0);
});

test("only merchant and category labels cross the API boundary", async () => {
  let sent;
  const value = await classifyExpenseWithOpenAI({...base, fetchImpl:
    async (url, req) => {
      assert.equal(url, "https://api.openai.com/v1/responses");
      sent = JSON.parse(req.body);
      return {ok: true, json: async () => completed({
        option: 1, confidence: "high",
      })};
    },
  });
  assert.equal(sent.model, AI_MODEL);
  assert.equal(sent.store, false);
  assert.deepEqual(JSON.parse(sent.input), {merchant: "CAFÉ DEMO",
    categories: [{option: 1, label: "Alimentación"},
      {option: 2, label: "Transporte"}]});
  assert.doesNotMatch(JSON.stringify(sent),
      /1234|secret-id|personal-secret|2026-12-26/);
  assert.equal(value.id, "secret-id-1");
  assert.equal(value.source, "ai");
  assert.equal(value.confidence, "high");
});

test("ambiguous, fake categories, and invalid output abstain", async () => {
  for (const response of [{option: 99, confidence: "high"},
    {option: null, confidence: "low"}, {option: 1, confidence: "bad"}]) {
    const fetchImpl = async () =>
      ({ok: true, json: async () => completed(response)});
    assert.equal(await classifyExpenseWithOpenAI({...base, fetchImpl}), null);
  }
});

test("low confidence remains reviewable but never automatic", async () => {
  const {resolveExpensePreviewStatus} = require("./gmailExpensePreview");
  const fetchImpl = async () => ({ok: true, json: async () => completed({
    option: 2, confidence: "low",
  })});
  const category = await classifyExpenseWithOpenAI({...base, fetchImpl});
  assert.equal(resolveExpensePreviewStatus({category, association: {},
    parsed: {status: "parsed", confidence: "high"}}), "needs-category-review");
});

test("revocation while in flight discards result", async () => {
  assert.equal(await classifyExpenseWithOpenAI({...base,
    stillAuthorized: async () => false, fetchImpl: async () =>
      ({ok: true, json: async () => completed({
        option: 1, confidence: "high",
      })})}), null);
});

test("provider failure does not leak provider body or key", async () => {
  await assert.rejects(classifyExpenseWithOpenAI({...base,
    fetchImpl: async () => {
      throw Error("test-placeholder private data");
    },
  }), {message: "ai-category-provider-unavailable"});
});

test("merchant with sensitive numeric or email text is rejected", () => {
  for (const merchant of ["SAMPLE 1234", "x@demo.test", "1234-5678-9012",
    "<script>"]) {
    assert.equal(buildInput({merchant}, categories), null);
  }
});

test("versioned consent and quota fail closed", () => {
  const c = {status: "connected", aiConsentEnabled: true,
    aiConsentVersion: AI_CONSENT_VERSION};
  assert.equal(hasAiConsent({...c, aiConsentVersion: "old"}), false);
  assert.equal(nextQuotaState({...c, aiConsentEnabled: false},
      "tomorrow"), null);
  assert.equal(nextQuotaState({...c, aiQuotaDay: "today",
    aiQuotaCount: DAILY_LIMIT}, "today"), null);
  assert.deepEqual(nextQuotaState({...c, aiQuotaDay: "today",
    aiQuotaCount: DAILY_LIMIT}, "tomorrow"),
  {aiQuotaDay: "tomorrow", aiQuotaCount: 1});
});

test("manual and scheduled functions share gated classifier", () => {
  const fs = require("node:fs");
  const source = fs.readFileSync(require.resolve("./index"), "utf8");
  assert.match(source, /if \(!GMAIL_AI_ENABLED.value\(\)\) return null/);
  assert.match(source, /if \(!\(await stillAuthorized\(\)\)\) return null/);
  assert.match(source, /if \(rule\) return categoryAssignmentFromRule\(rule\)/);
  assert.match(source, /exports.syncGmailExpensesScheduled = onSchedule/);
  assert.match(source, /if \(parserReady && association && !duplicate\)/);
});
