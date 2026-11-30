"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {classifyExpenseWithOpenAI} = require("./openAiCategoryClassifier");

test("AI never calls the network even with credentials", async () => {
  let calls = 0;
  const result = await classifyExpenseWithOpenAI({
    apiKey: "test-placeholder",
    categories: [{id: "food", name: "Comida"}],
    transaction: {merchant: "Ficticio"},
    fetchImpl: () => {
      calls++; throw new Error("External call forbidden");
    },
  });
  assert.equal(result, null);
  assert.equal(calls, 0);
});

test("manual and scheduled imports have no AI module or secret binding", () => {
  const fs = require("node:fs");
  const source = fs.readFileSync(require.resolve("./index"), "utf8");
  assert.doesNotMatch(source, /OPENAI_API_KEY|classifyExpenseWithOpenAI/);
  assert.doesNotMatch(source,
      /api\.openai\.com|generativelanguage\.googleapis/);
  const functions = require("./index");
  for (const name of [
    "importGmailExpenseTransactions", "syncGmailExpensesScheduled",
  ]) {
    const endpoint = functions[name].__endpoint;
    assert.ok(!(endpoint.secretEnvironmentVariables || [])
        .some((entry) => entry.key === "OPENAI_API_KEY"));
  }
});
