/* eslint-disable require-jsdoc */
"use strict";

function buildExpensePreview({
  association,
  category,
  categoryError,
  duplicate,
  email,
  matchedRule,
  parsed,
}) {
  const parserReady = parsed &&
    parsed.status === "parsed" &&
    parsed.confidence === "high";
  const status = resolveExpensePreviewStatus({
    association,
    category,
    categoryError,
    duplicate,
    parsed,
  });

  return {
    id: email.id,
    threadId: email.threadId || null,
    from: email.from,
    subject: email.subject,
    receivedAt: email.receivedAt,
    matchedRule,
    association: association ? {...association} : null,
    category: category ? {...category} : null,
    status,
    parser: {
      confidence: parsed && parsed.confidence || null,
      missingFields: Array.isArray(parsed && parsed.missingFields) ?
        parsed.missingFields :
        [],
      status: parsed && parsed.status || "processing-error",
    },
    transaction: parserReady ? {
      ...parsed.transaction,
      categoryId: category && category.id || null,
      categoryName: category && category.name || null,
    } : null,
  };
}

function resolveExpensePreviewStatus({
  association,
  category,
  categoryError,
  duplicate,
  parsed,
}) {
  if (!parsed || parsed.status !== "parsed") {
    return parsed && parsed.status || "processing-error";
  }

  if (parsed.confidence !== "high") return "needs-review";
  if (duplicate) return "duplicate";
  if (!association) return "missing-association";
  if (categoryError) return categoryError;
  if (!category) return "missing-category";
  if (category.source === "ai" && category.confidence !== "high" &&
      category.reviewed !== true) {
    return "needs-category-review";
  }

  return "ready";
}

module.exports = {
  buildExpensePreview,
  resolveExpensePreviewStatus,
};
