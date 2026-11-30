/* eslint-disable require-jsdoc */
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  categoryAssignmentFromRule,
  categoryAssignmentFromUser,
  findMatchingCategoryRule,
  normalizeAiCategoryAssignment,
  prepareAndSortCategoryRules,
} = require("./gmailCategoryClassifier");

const categories = [
  {id: "entertainment", name: "Entretenimiento"},
  {id: "food", name: "Alimentacion"},
];

test("matches normalized merchant text and respects priority", () => {
  const rules = prepareAndSortCategoryRules([
    {
      id: "generic",
      name: "Generica",
      matchText: "net",
      categoryId: "food",
      priority: 20,
    },
    {
      id: "netflix",
      name: "Netflix",
      matchText: "NÉTFLIX.COM",
      categoryId: "entertainment",
      priority: 10,
    },
  ], categories);

  const matched = findMatchingCategoryRule({
    merchant: "NETFLIX.COM",
    description: "Consumo en Netflix",
  }, rules);
  const assignment = categoryAssignmentFromRule(matched);

  assert.equal(matched.id, "netflix");
  assert.equal(assignment.id, "entertainment");
  assert.equal(assignment.source, "rule");
});

test("ignores inactive rules and rules with unavailable categories", () => {
  const rules = prepareAndSortCategoryRules([
    {
      id: "inactive",
      isActive: false,
      matchText: "netflix",
      categoryId: "entertainment",
    },
    {
      id: "missing",
      matchText: "netflix",
      categoryId: "missing-category",
    },
  ], categories);

  assert.deepEqual(rules, []);
});

test("accepts an AI category only when it belongs to the current list", () => {
  const assignment = normalizeAiCategoryAssignment({
    categoryId: "food",
    confidence: "medium",
    reason: "El comercio parece un restaurante.",
  }, categories, "gpt-test");

  assert.deepEqual(assignment, {
    id: "food",
    name: "Alimentacion",
    source: "ai",
    confidence: "medium",
    reason: "El comercio parece un restaurante.",
    ruleId: null,
    ruleName: null,
    model: "gpt-test",
  });
  assert.throws(() => normalizeAiCategoryAssignment({
    categoryId: "invented",
    confidence: "high",
  }, categories, "gpt-test"), /no disponible/);
});

test("accepts only current expense categories selected by the user", () => {
  const assignment = categoryAssignmentFromUser("food", categories);

  assert.equal(assignment.id, "food");
  assert.equal(assignment.name, "Alimentacion");
  assert.equal(assignment.source, "user");
  assert.throws(
      () => categoryAssignmentFromUser("missing", categories),
      /no esta activa/,
  );
});
