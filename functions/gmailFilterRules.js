/* eslint-disable require-jsdoc */
"use strict";

const ASSOCIATION_TYPES = new Set(["account", "card"]);
const MAX_TERMS = 20;
const MAX_GMAIL_QUERY_SENDERS = 50;

function prepareFilterRule(rule) {
  if (!rule || rule.enabled === false) return null;

  const senderEmails = normalizeList(rule.senderEmails, normalizeEmail);
  const senderDomains = normalizeList(rule.senderDomains, normalizeDomain);
  const useExactSubject = rule.useExactSubject === true;
  const exactSubject = normalizeExactSubject(rule.exactSubject);
  const subjectIncludesAny = normalizeList(
      rule.subjectIncludesAny,
      normalizeSearchText,
  );
  const subjectExcludesAny = normalizeList(
      rule.subjectExcludesAny,
      normalizeSearchText,
  );

  if (senderEmails.length === 0 && senderDomains.length === 0) return null;
  if (useExactSubject && !exactSubject) return null;
  if (!useExactSubject && subjectIncludesAny.length === 0) return null;

  const associationType = ASSOCIATION_TYPES.has(rule.associationType) ?
    rule.associationType :
    null;
  const name = String(rule.name || "").trim().slice(0, 80);

  return {
    id: String(rule.id || ""),
    name: name || "Regla sin nombre",
    bank: String(rule.bank || "").trim().slice(0, 80),
    enabled: true,
    priority: normalizePriority(rule.priority),
    senderEmails,
    senderDomains,
    useExactSubject,
    exactSubject,
    subjectIncludesAny: useExactSubject ? [] : subjectIncludesAny,
    subjectExcludesAny: useExactSubject ? [] : subjectExcludesAny,
    associationType,
    associationId: associationType && rule.associationId ?
      String(rule.associationId) :
      null,
  };
}

function prepareAndSortFilterRules(rules) {
  return (Array.isArray(rules) ? rules : [])
      .map(prepareFilterRule)
      .filter(Boolean)
      .sort(compareRules);
}

function compareRules(first, second) {
  const priorityDifference = first.priority - second.priority;
  if (priorityDifference !== 0) return priorityDifference;

  const specificityDifference = getSpecificity(second) - getSpecificity(first);
  if (specificityDifference !== 0) return specificityDifference;

  return first.id.localeCompare(second.id);
}

function getSpecificity(rule) {
  const exactSubjectScore = rule.useExactSubject ? 2 : 0;
  const exactSenderScore = rule.senderEmails.length > 0 ? 1 : 0;
  return exactSubjectScore + exactSenderScore;
}

function findMatchingRule(email, preparedRules) {
  const senderAddress = extractSenderAddress(email && email.from);
  const exactSubject = normalizeExactSubject(email && email.subject);
  const searchableSubject = normalizeSearchText(email && email.subject);

  return preparedRules.find((rule) =>
    matchesSender(senderAddress, rule) &&
    matchesSubject(exactSubject, searchableSubject, rule),
  ) || null;
}

function buildGmailRuleQuery(preparedRules) {
  const senders = new Set();

  for (const rule of Array.isArray(preparedRules) ? preparedRules : []) {
    for (const email of rule.senderEmails || []) {
      if (isSafeEmail(email)) senders.add(email);
    }
    for (const domain of rule.senderDomains || []) {
      if (isSafeDomain(domain)) senders.add(domain);
    }
  }

  if (senders.size === 0 || senders.size > MAX_GMAIL_QUERY_SENDERS) return "";

  const terms = [...senders].map((sender) => `from:${sender}`);
  return terms.length === 1 ? terms[0] : `{${terms.join(" ")}}`;
}

function matchesSender(senderAddress, rule) {
  if (!senderAddress) return false;
  if (rule.senderEmails.includes(senderAddress)) return true;

  const atIndex = senderAddress.lastIndexOf("@");
  if (atIndex < 0) return false;
  const senderDomain = senderAddress.slice(atIndex + 1);

  return rule.senderDomains.some((domain) =>
    senderDomain === domain || senderDomain.endsWith(`.${domain}`),
  );
}

function matchesSubject(exactSubject, searchableSubject, rule) {
  if (rule.useExactSubject) {
    return exactSubject === rule.exactSubject;
  }

  const includesRequiredTerm = rule.subjectIncludesAny.some((term) =>
    searchableSubject.includes(term),
  );
  const includesExcludedTerm = rule.subjectExcludesAny.some((term) =>
    searchableSubject.includes(term),
  );

  return includesRequiredTerm && !includesExcludedTerm;
}

function extractSenderAddress(value) {
  const sender = String(value || "").trim();
  const angleBracketMatch = sender.match(/<([^<>]+)>/);
  const candidate = angleBracketMatch ? angleBracketMatch[1] : sender;
  const emailMatch = candidate.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+/i);

  return emailMatch ? normalizeEmail(emailMatch[0]) : "";
}

function normalizeExactSubject(value) {
  return String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function normalizeSearchText(value) {
  return normalizeExactSubject(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizeDomain(value) {
  return String(value || "").trim().toLowerCase()
      .replace(/^@/, "")
      .replace(/\.$/, "");
}

function normalizeList(values, normalizer) {
  const normalizedValues = (Array.isArray(values) ? values : [])
      .map(normalizer)
      .filter(Boolean)
      .slice(0, MAX_TERMS);

  return [...new Set(normalizedValues)];
}

function normalizePriority(value) {
  const priority = Number(value);
  return Number.isInteger(priority) && priority > 0 ? priority : 999999;
}

function isSafeEmail(value) {
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+$/i.test(value);
}

function isSafeDomain(value) {
  const domainPattern =
    /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
  return domainPattern.test(value);
}

function toMatchedRule(rule, associationValid = true) {
  const hasAssociation = associationValid &&
    rule.associationType &&
    rule.associationId;

  return {
    id: rule.id,
    name: rule.name,
    bank: rule.bank || null,
    priority: rule.priority,
    associationType: hasAssociation ? rule.associationType : null,
    associationId: hasAssociation ? rule.associationId : null,
    associationValid: rule.associationType ? Boolean(hasAssociation) : true,
  };
}

module.exports = {
  buildGmailRuleQuery,
  extractSenderAddress,
  findMatchingRule,
  normalizeExactSubject,
  normalizeSearchText,
  prepareAndSortFilterRules,
  prepareFilterRule,
  toMatchedRule,
};
