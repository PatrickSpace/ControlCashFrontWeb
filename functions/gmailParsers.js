/* eslint-disable require-jsdoc */
"use strict";

const PARSER_VERSION = "generic-provisional-v1";

class EmailParser {
  canParse() {
    return false;
  }

  parse() {
    return {status: "unsupported_email"};
  }
}

// Placeholders stay inactive until real email fixtures are available.
class BBVAEmailParser extends EmailParser {}
class BCPEmailParser extends EmailParser {}
class ScotiabankEmailParser extends EmailParser {}

class GenericProvisionalEmailParser extends EmailParser {
  canParse(context) {
    return Boolean(extractAmount(context.text));
  }

  parse(context) {
    const amount = extractAmount(context.text);
    if (!amount) return {status: "missing_amount"};

    return {
      status: "parsed",
      confidence: "provisional",
      transaction: {
        amount: amount.value,
        currency: amount.currency,
        parserVersion: PARSER_VERSION,
      },
    };
  }
}

function selectParser(context, parsers = []) {
  const parser = parsers.find((candidate) => candidate.canParse(context));
  if (!parser) return {status: "unrecognized_bank"};
  return parser.parse(context);
}

function extractAmount(text) {
  const patterns = [
    /\b(S\/\.?|PEN|SOLES?)\s*([0-9][0-9.,]*)/i,
    /\b(US\$|USD|\$)\s*([0-9][0-9.,]*)/i,
    /\b([0-9][0-9.,]*)\s*(S\/\.?|PEN|SOLES?|USD|US\$|\$)\b/i,
  ];
  for (const pattern of patterns) {
    const match = String(text || "").match(pattern);
    if (!match) continue;
    const firstTokenIsNumber = /^[0-9]/.test(match[1]);
    const rawAmount = firstTokenIsNumber ? match[1] : match[2];
    const rawCurrency = firstTokenIsNumber ? match[2] : match[1];
    const value = normalizeAmount(rawAmount);
    if (value > 0) return {currency: normalizeCurrency(rawCurrency), value};
  }
  return null;
}

function normalizeAmount(value) {
  const clean = String(value).replace(/[^\d.,]/g, "");
  const decimalComma = clean.includes(",") && !clean.includes(".");
  const normalized = decimalComma ?
    clean.replace(/\./g, "").replace(",", ".") :
    clean.replace(/,/g, "");
  return Number(normalized);
}

function normalizeCurrency(value) {
  return /US|\$|USD/i.test(value) ? "USD" : "PEN";
}

function matchCard(transaction, cards) {
  if (cards.length === 1) return cards[0];
  const lastFour = transaction.cardLastFour;
  const currency = transaction.currency;
  const bank = normalizeLookupText(transaction.bank);
  const matches = cards.filter((card) => {
    if (lastFour && card.lastFour !== lastFour) return false;
    if (currency && card.currency && card.currency !== currency) return false;
    if (bank && normalizeLookupText(card.bank) !== bank) return false;
    return Boolean(lastFour || bank);
  });
  return matches.length === 1 ? matches[0] : null;
}

function normalizeLookupText(value) {
  return String(value || "").normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

module.exports = {
  EmailParser,
  BBVAEmailParser,
  BCPEmailParser,
  ScotiabankEmailParser,
  GenericProvisionalEmailParser,
  selectParser,
  extractAmount,
  matchCard,
  PARSER_VERSION,
};
