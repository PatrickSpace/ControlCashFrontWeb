"use strict";

/* eslint-disable require-jsdoc */

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildGmailRuleQuery,
  findMatchingRule,
  prepareAndSortFilterRules,
  toMatchedRule,
} = require("./gmailFilterRules");

function createRule(overrides = {}) {
  return {
    id: "rule-1",
    name: "Consumos",
    enabled: true,
    priority: 10,
    senderEmails: ["alertas@banco.pe"],
    senderDomains: [],
    useExactSubject: false,
    exactSubject: "",
    subjectIncludesAny: ["consumo"],
    subjectExcludesAny: ["rechazado"],
    associationType: "card",
    associationId: "card-1",
    ...overrides,
  };
}

test("matches sender and accent-insensitive included subject terms", () => {
  const rules = prepareAndSortFilterRules([createRule({
    subjectIncludesAny: ["operación"],
  })]);
  const matchedRule = findMatchingRule({
    from: "Banco <alertas@banco.pe>",
    subject: "Realizaste una OPERACION con tu tarjeta",
  }, rules);

  assert.equal(matchedRule.id, "rule-1");
});

test("does not match a subject containing an excluded term", () => {
  const rules = prepareAndSortFilterRules([createRule()]);
  const matchedRule = findMatchingRule({
    from: "alertas@banco.pe",
    subject: "Consumo rechazado",
  }, rules);

  assert.equal(matchedRule, null);
});

test("exact subject ignores case and repeated outer whitespace", () => {
  const rules = prepareAndSortFilterRules([createRule({
    useExactSubject: true,
    exactSubject: "Realizaste un consumo con tu tarjeta",
    subjectIncludesAny: [],
    subjectExcludesAny: [],
  })]);
  const matchedRule = findMatchingRule({
    from: "alertas@banco.pe",
    subject: "  REALIZASTE  UN CONSUMO CON TU TARJETA ",
  }, rules);

  assert.equal(matchedRule.id, "rule-1");
});

test("matches configured domains and their subdomains", () => {
  const rules = prepareAndSortFilterRules([createRule({
    senderEmails: [],
    senderDomains: ["banco.pe"],
  })]);
  const matchedRule = findMatchingRule({
    from: "Alertas <operaciones@mail.banco.pe>",
    subject: "Nuevo consumo",
  }, rules);

  assert.equal(matchedRule.id, "rule-1");
});

test("uses priority to resolve overlapping rules", () => {
  const rules = prepareAndSortFilterRules([
    createRule({id: "general", priority: 10}),
    createRule({
      id: "exact",
      priority: 20,
      useExactSubject: true,
      exactSubject: "Consumo aprobado",
    }),
  ]);
  const matchedRule = findMatchingRule({
    from: "alertas@banco.pe",
    subject: "Consumo aprobado",
  }, rules);

  assert.equal(matchedRule.id, "general");
});

test("prefers exact subject and then exact sender when priorities tie", () => {
  const rules = prepareAndSortFilterRules([
    createRule({
      id: "contains-exact-sender",
      priority: 10,
    }),
    createRule({
      id: "exact-domain",
      priority: 10,
      senderEmails: [],
      senderDomains: ["banco.pe"],
      useExactSubject: true,
      exactSubject: "Consumo aprobado",
    }),
    createRule({
      id: "exact-email",
      priority: 10,
      useExactSubject: true,
      exactSubject: "Consumo aprobado",
    }),
  ]);
  const matchedRule = findMatchingRule({
    from: "alertas@banco.pe",
    subject: "Consumo aprobado",
  }, rules);

  assert.equal(matchedRule.id, "exact-email");
});

test("ignores disabled and incomplete rules", () => {
  const rules = prepareAndSortFilterRules([
    createRule({id: "disabled", enabled: false}),
    createRule({id: "missing-sender", senderEmails: []}),
    createRule({id: "missing-terms", subjectIncludesAny: []}),
  ]);

  assert.deepEqual(rules, []);
});

test("does not expose an association id when the target is invalid", () => {
  const [rule] = prepareAndSortFilterRules([createRule()]);
  const matchedRule = toMatchedRule(rule, false);

  assert.equal(matchedRule.associationType, null);
  assert.equal(matchedRule.associationId, null);
  assert.equal(matchedRule.associationValid, false);
});

test("builds a Gmail sender query from all active rules", () => {
  const rules = prepareAndSortFilterRules([
    createRule({
      id: "email-rule",
      senderEmails: ["alertas@banco.pe"],
    }),
    createRule({
      id: "domain-rule",
      senderEmails: [],
      senderDomains: ["notificaciones.example.com"],
    }),
  ]);

  assert.equal(
      buildGmailRuleQuery(rules),
      "{from:alertas@banco.pe from:notificaciones.example.com}",
  );
});

test("does not add unsafe user input to a Gmail query", () => {
  assert.equal(buildGmailRuleQuery([{
    senderEmails: ["from:attacker@example.com"],
    senderDomains: ["invalid domain"],
  }]), "");
});
