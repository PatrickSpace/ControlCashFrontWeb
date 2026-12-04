/* eslint-disable require-jsdoc */
"use strict";

const VALID_CONFIDENCE_LEVELS = new Set(["high", "medium", "low"]);

function prepareAndSortCategoryRules(rules, categories) {
  const categoryById = new Map(
      (Array.isArray(categories) ? categories : [])
          .map((category) => [String(category.id || ""), category]),
  );

  return (Array.isArray(rules) ? rules : [])
      .map((rule) => prepareCategoryRule(rule, categoryById))
      .filter(Boolean)
      .sort(compareCategoryRules);
}

function prepareCategoryRule(rule, categoryById) {
  if (!rule || rule.isActive === false) return null;

  const categoryId = String(rule.categoryId || "").trim();
  const category = categoryById.get(categoryId);
  const matchText = normalizeCategoryLookupText(rule.matchText);

  if (!category || !matchText) return null;

  return {
    id: String(rule.id || ""),
    name: String(rule.name || "").trim().slice(0, 80) || "Regla sin nombre",
    categoryId,
    categoryName: String(category.name || "").trim(),
    matchText,
    priority: normalizePriority(rule.priority),
  };
}

function compareCategoryRules(first, second) {
  const priorityDifference = first.priority - second.priority;
  if (priorityDifference !== 0) return priorityDifference;

  const specificityDifference =
    second.matchText.length - first.matchText.length;
  if (specificityDifference !== 0) return specificityDifference;

  return first.id.localeCompare(second.id);
}

function findMatchingCategoryRule(transaction, preparedRules) {
  const lookupText = normalizeCategoryLookupText([
    transaction && transaction.merchant,
    transaction && transaction.description,
  ].filter(Boolean).join("\n"));

  if (!lookupText) return null;

  return (Array.isArray(preparedRules) ? preparedRules : [])
      .find((rule) => lookupText.includes(rule.matchText)) || null;
}

function categoryAssignmentFromRule(rule) {
  if (!rule) return null;

  return {
    id: rule.categoryId,
    name: rule.categoryName,
    source: "rule",
    confidence: "high",
    reason: `Coincidio con la regla "${rule.name}".`,
    ruleId: rule.id,
    ruleName: rule.name,
    model: null,
  };
}

function categoryAssignmentFromUser(categoryId, categories) {
  const normalizedCategoryId = String(categoryId || "").trim();
  const category = (Array.isArray(categories) ? categories : [])
      .find((item) => String(item.id || "") === normalizedCategoryId);

  if (!category) {
    throw new Error(
        "La categoria seleccionada no esta activa o no es de gasto.",
    );
  }

  return {
    id: normalizedCategoryId,
    name: String(category.name || "").trim(),
    source: "user",
    confidence: "high",
    reason: "Categoria confirmada por el usuario antes de importar.",
    ruleId: null,
    ruleName: null,
    model: null,
  };
}

function categoryAssignmentForImport(categoryId, categories, suggestion) {
  const manual = categoryAssignmentFromUser(categoryId, categories);
  // Keep a server-generated assignment when the user accepts its category.
  if (suggestion && suggestion.id === manual.id &&
      ["ai", "rule"].includes(suggestion.source)) {
    return {...suggestion, reviewed: true};
  }
  return {...manual, reviewed: true};
}

function normalizeAiCategoryAssignment(result, categories, model) {
  const categoryById = new Map(
      (Array.isArray(categories) ? categories : [])
          .map((category) => [String(category.id || ""), category]),
  );
  const categoryId = String(result && result.categoryId || "").trim();
  const category = categoryById.get(categoryId);

  if (!category) {
    throw new Error("OpenAI devolvio una categoria no disponible.");
  }

  const confidence = String(result.confidence || "").toLowerCase();
  if (!VALID_CONFIDENCE_LEVELS.has(confidence)) {
    throw new Error("OpenAI devolvio un nivel de confianza no valido.");
  }

  return {
    id: categoryId,
    name: String(category.name || "").trim(),
    source: "ai",
    confidence,
    reason: String(result.reason || "").trim().slice(0, 300),
    ruleId: null,
    ruleName: null,
    model,
  };
}

function normalizeCategoryLookupText(value) {
  return String(value || "")
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ");
}

function normalizePriority(value) {
  const priority = Number(value);
  return Number.isInteger(priority) && priority > 0 ? priority : 999999;
}

module.exports = {
  categoryAssignmentFromRule,
  categoryAssignmentFromUser,
  categoryAssignmentForImport,
  findMatchingCategoryRule,
  normalizeAiCategoryAssignment,
  normalizeCategoryLookupText,
  prepareAndSortCategoryRules,
};
