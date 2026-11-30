/* eslint-disable require-jsdoc */
"use strict";

const {parseBankExpense} = require("./gmailBankExpenseParsers");

const PARSER_VERSION = "generic-expense-v1";
const POSITIVE_AMOUNT_CONTEXT = [
  /\bcompra\b/i,
  /\bconsumo\b/i,
  /\bcargo\b/i,
  /\bmonto\b/i,
  /\bimporte\b/i,
  /\bpagaste\b/i,
  /\boperaci[oó]n\b/i,
  /\btransacci[oó]n\b/i,
];
const NEGATIVE_AMOUNT_CONTEXT = [
  /\bsaldo\b/i,
  /\bl[ií]nea (?:disponible|de cr[eé]dito)\b/i,
  /\bdeuda\b/i,
  /\bpuntos?\b/i,
  /\bmillas?\b/i,
  /\btipo de cambio\b/i,
];
const NON_EXPENSE_EVENT = new RegExp(
    "\\b(?:anulad[ao]|declinad[ao]|devoluci[oó]n|reembolso|" +
    "rechazad[ao]|reversad[ao])\\b",
    "i",
);

function parseGmailExpense(context) {
  const bankResult = parseBankExpense(context);
  if (bankResult) return bankResult;

  const subject = cleanText(context && context.subject);
  const bodyText = String(context && context.bodyText || "");
  const searchableText = `${subject}\n${bodyText}`;

  if (NON_EXPENSE_EVENT.test(searchableText)) {
    return {status: "non-expense-event"};
  }

  const amount = extractExpenseAmount(searchableText);

  if (!amount) {
    return {status: "missing_amount"};
  }

  const merchant = extractMerchant(bodyText);
  const description = buildDescription(
      merchant,
      subject,
      context && context.bank,
  );

  return {
    status: "parsed",
    confidence: "provisional",
    transaction: {
      amount: amount.value,
      currency: amount.currency,
      date: extractExpenseDate(searchableText, context && context.receivedAt),
      description,
      merchant: merchant || null,
      cardLastFour: extractCardLastFour(searchableText),
      parserVersion: PARSER_VERSION,
    },
  };
}

function extractExpenseAmount(text) {
  const source = String(text || "");
  const candidates = [
    ...collectAmountCandidates(
        source,
        /(S\/\.?|PEN|SOLES?|US\$|USD|\$)\s*([0-9][0-9.,]*)/gi,
        1,
        2,
    ),
    ...collectAmountCandidates(
        source,
        /([0-9][0-9.,]*)\s*(S\/\.?|PEN|SOLES?|US\$|USD|\$)\b/gi,
        2,
        1,
    ),
  ];

  if (candidates.length === 0) return null;

  candidates.sort((first, second) =>
    second.score - first.score || first.index - second.index,
  );

  const bestCandidate = candidates[0];
  return {
    currency: normalizeCurrency(bestCandidate.currency),
    value: bestCandidate.value,
  };
}

function collectAmountCandidates(text, pattern, currencyGroup, amountGroup) {
  const candidates = [];
  let match;

  while ((match = pattern.exec(text)) !== null) {
    const value = normalizeAmount(match[amountGroup]);
    if (!Number.isFinite(value) || value <= 0) continue;

    candidates.push({
      currency: match[currencyGroup],
      index: match.index,
      score: scoreAmountContext(text, match.index, match[0].length),
      value,
    });
  }

  return candidates;
}

function scoreAmountContext(text, index, length) {
  const nearbyText = text.slice(
      Math.max(0, index - 100),
      Math.min(text.length, index + length + 100),
  );
  const sameLineStart = text.lastIndexOf("\n", index) + 1;
  const nextLineBreak = text.indexOf("\n", index + length);
  const sameLine = text.slice(
      sameLineStart,
      nextLineBreak < 0 ? text.length : nextLineBreak,
  );
  const positiveScore = POSITIVE_AMOUNT_CONTEXT.reduce(
      (score, pattern) => score + (pattern.test(nearbyText) ? 4 : 0),
      0,
  );
  const lineScore = POSITIVE_AMOUNT_CONTEXT.some((pattern) =>
    pattern.test(sameLine),
  ) ? 6 : 0;
  const negativeScore = NEGATIVE_AMOUNT_CONTEXT.reduce(
      (score, pattern) => score + (pattern.test(nearbyText) ? 5 : 0),
      0,
  );

  return positiveScore + lineScore - negativeScore;
}

function normalizeAmount(value) {
  const clean = String(value || "").replace(/[^\d.,]/g, "");
  const lastComma = clean.lastIndexOf(",");
  const lastDot = clean.lastIndexOf(".");

  if (lastComma >= 0 && lastDot >= 0) {
    const decimalSeparator = lastComma > lastDot ? "," : ".";
    const thousandsSeparator = decimalSeparator === "," ? "." : ",";
    return Number(
        clean.replaceAll(thousandsSeparator, "")
            .replace(decimalSeparator, "."),
    );
  }

  if (lastComma >= 0) {
    const decimalDigits = clean.length - lastComma - 1;
    return Number(decimalDigits === 2 ? clean.replace(",", ".") :
      clean.replaceAll(",", ""));
  }

  if (lastDot >= 0) {
    const decimalDigits = clean.length - lastDot - 1;
    return Number(decimalDigits === 2 ? clean : clean.replaceAll(".", ""));
  }

  return Number(clean);
}

function normalizeCurrency(value) {
  return /US\$|USD|^\$$/i.test(String(value || "")) ? "USD" : "PEN";
}

function extractExpenseDate(text, receivedAt) {
  const source = String(text || "");
  const isoMatch = source.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoMatch) {
    const date = toIsoDate(isoMatch[1], isoMatch[2], isoMatch[3]);
    if (date) return date;
  }

  const localMatch = source.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/);
  if (localMatch) {
    const year = localMatch[3].length === 2 ?
      `20${localMatch[3]}` :
      localMatch[3];
    const date = toIsoDate(year, localMatch[2], localMatch[1]);
    if (date) return date;
  }

  return formatDateInLima(receivedAt);
}

function toIsoDate(yearValue, monthValue, dayValue) {
  const year = Number(yearValue);
  const month = Number(monthValue);
  const day = Number(dayValue);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return "";
  }

  return [year, String(month).padStart(2, "0"), String(day).padStart(2, "0")]
      .join("-");
}

function formatDateInLima(value) {
  const date = new Date(value || Date.now());
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "America/Lima",
    year: "numeric",
  }).formatToParts(safeDate);
  const fields = Object.fromEntries(
      parts.map((part) => [part.type, part.value]),
  );

  return `${fields.year}-${fields.month}-${fields.day}`;
}

function extractMerchant(text) {
  const lines = String(text || "")
      .split(/\r?\n/)
      .map(cleanText)
      .filter(Boolean);
  const patterns = [
    /(?:comercio|establecimiento|merchant)\s*:?\s*(.{2,120})$/i,
    /(?:compra|consumo|cargo|operaci[oó]n).{0,45}\s+en\s+(.{2,120})$/i,
  ];

  for (const line of lines) {
    for (const pattern of patterns) {
      const match = line.match(pattern);
      const merchant = cleanMerchant(match && match[1]);
      if (merchant) return merchant;
    }
  }

  return "";
}

function cleanMerchant(value) {
  const merchant = cleanText(value)
      .replace(
          /\s+(?:por|monto|importe)\s+(?:S\/\.?|PEN|US\$|USD|\$).*$/i,
          "",
      )
      .replace(/\s+el\s+\d{1,2}[/-]\d{1,2}[/-]\d{2,4}.*$/i, "")
      .replace(/[.;,]+$/, "")
      .trim();

  if (!merchant || /\btu tarjeta\b/i.test(merchant)) return "";
  return merchant.slice(0, 120);
}

function buildDescription(merchant, subject, bank) {
  const cleanBank = cleanText(bank);
  const fallback = cleanText(subject) ||
    (cleanBank ? `Gasto ${cleanBank}` : "Gasto importado de Gmail");

  return (merchant || fallback).slice(0, 180);
}

function extractCardLastFour(text) {
  const match = String(text || "").match(
      /(?:tarjeta|card).{0,35}(?:\*{2,}|x{2,}|terminad[ao]\s+en\s+)(\d{4})/i,
  );

  return match ? match[1] : null;
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  PARSER_VERSION,
  extractExpenseAmount,
  extractExpenseDate,
  parseGmailExpense,
};
