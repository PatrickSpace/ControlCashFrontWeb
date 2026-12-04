/* eslint-disable require-jsdoc */
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildExpensePreview,
  countScheduledGmailTransactions,
  resolveExpensePreviewStatus,
} = require("./gmailExpensePreview");

const parsed = {
  status: "parsed",
  confidence: "high",
  transaction: {
    amount: 42.5,
    bank: "BBVA",
    currency: "PEN",
    date: "2026-09-03",
    merchant: "COMERCIO DEMO",
  },
};
const association = {
  accountId: null,
  cardId: "card-1",
  paymentMethod: "credit",
};
const category = {
  id: "category-1",
  name: "Entretenimiento",
  source: "rule",
  confidence: "high",
};

test("marks a high-confidence new transaction as ready", () => {
  assert.equal(resolveExpensePreviewStatus({
    association,
    category,
    parsed,
  }), "ready");
});

test("prioritizes parser, duplicate and association blockers", () => {
  assert.equal(resolveExpensePreviewStatus({
    association,
    category,
    duplicate: true,
    parsed: {status: "missing-fields"},
  }), "missing-fields");
  assert.equal(resolveExpensePreviewStatus({
    association,
    category,
    duplicate: true,
    parsed,
  }), "duplicate");
  assert.equal(resolveExpensePreviewStatus({
    association: null,
    category,
    duplicate: false,
    parsed,
  }), "missing-association");
  assert.equal(resolveExpensePreviewStatus({
    association,
    category,
    parsed: {...parsed, confidence: "provisional"},
  }), "needs-review");
});

test("requires a category and reviews uncertain AI suggestions", () => {
  assert.equal(
      resolveExpensePreviewStatus({association, parsed}),
      "missing-category",
  );
  assert.equal(resolveExpensePreviewStatus({
    association,
    category: {...category, source: "ai", confidence: "medium"},
    parsed,
  }), "needs-category-review");
  assert.equal(resolveExpensePreviewStatus({
    association,
    category,
    categoryError: "category-classification-error",
    parsed,
  }), "category-classification-error");
});

test("builds a safe preview with the extracted transaction", () => {
  const preview = buildExpensePreview({
    association,
    category,
    duplicate: false,
    email: {
      id: "message-1",
      threadId: "thread-1",
      from: "Banco <banco@example.com>",
      subject: "Consumo",
      receivedAt: "2026-09-03T12:00:00.000Z",
    },
    matchedRule: {id: "rule-1", name: "BBVA"},
    parsed,
  });

  assert.equal(preview.status, "ready");
  assert.deepEqual(preview.association, association);
  assert.deepEqual(preview.transaction, {
    ...parsed.transaction,
    categoryId: category.id,
    categoryName: category.name,
  });
  assert.deepEqual(preview.category, category);
  assert.equal(preview.parser.status, "parsed");
});

test("does not expose provisional parser data as importable", () => {
  const preview = buildExpensePreview({
    association,
    category,
    email: {id: "message-2", from: "", subject: "", receivedAt: null},
    matchedRule: {id: "rule-1"},
    parsed: {...parsed, confidence: "provisional"},
  });

  assert.equal(preview.status, "needs-review");
  assert.equal(preview.transaction, null);
});

test("reviewed AI is importable after explicit confirmation", () => {
  const uncertain = {...category, source: "ai", confidence: "low"};
  assert.equal(resolveExpensePreviewStatus({
    association, category: uncertain, parsed,
  }), "needs-category-review");
  assert.equal(resolveExpensePreviewStatus({
    association, category: {...uncertain, reviewed: true}, parsed,
  }), "ready");
  assert.equal(resolveExpensePreviewStatus({
    association, category: {...uncertain, reviewed: "true"}, parsed,
  }), "needs-category-review");
});

test("counts pending, uncategorized and AI-classified transactions", () => {
  const categorized = {categoryId: category.id};
  const uncategorized = {categoryId: null};
  const ai = {...category, source: "ai"};
  const previews = [
    {status: "imported", transaction: categorized, category},
    {status: "imported", transaction: categorized, category: ai},
    {status: "imported", transaction: uncategorized},
    {status: "duplicate", transaction: uncategorized},
    {status: "duplicate", transaction: categorized, category: ai},
    {status: "missing-association", transaction: uncategorized},
    {status: "missing-category", transaction: uncategorized},
    {status: "needs-category-review", transaction: categorized, category: ai},
    {status: "processing-error", transaction: categorized},
    {status: "processing-error", transaction: null},
    {status: "needs-review", transaction: null},
    {status: "unsupported-event", transaction: null},
  ];
  assert.deepEqual(countScheduledGmailTransactions(previews), {
    importedWithoutCategory: 1,
    importedWithAI: 1,
    pending: 4,
  });
});
