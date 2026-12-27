/* eslint-disable require-jsdoc */
"use strict";

const MAX_HTML_CHARACTERS = 2000000;
const BBVA_PARSER = Object.freeze({
  id: "bbva-card-consumption",
  version: 1,
});
const BCP_PARSER = Object.freeze({
  id: "bcp-card-consumption",
  version: 1,
});
const SIP_PARSER = Object.freeze({
  id: "sip-card-consumption",
  version: 2,
});
const SCOTIA_PARSER = Object.freeze({
  id: "scotiabank-card-consumption",
  version: 1,
});
const SCOTIA_SENDER = "alertas@scotiabank.com.pe";
const SCOTIA_SUBJECT = "notificacion de consumo - scotiabank";
const SIP_SENDER = "no-reply@servicioalcliente.sip.pe";
const SIP_SUBJECT = "sip, realizaste un consumo con tu tarjeta de credito sip";
const SIP_NON_EXPENSE_EVENT = new RegExp(
    "\\b(?:anulad[ao]|declinad[ao]|devolucion|reembolso|" +
    "rechazad[ao]|reversad[ao])\\b",
);
const SIP_COMBINED_DATE_TIME = new RegExp(
    "^(\\d{1,2}[/-]\\d{1,2}[/-]\\d{2,4})\\s*" +
    "(?:(?:-|,)|a\\s+las)?\\s*" +
    "(\\d{1,2}:\\d{2}(?::\\d{2})?\\s*(?:am|pm)?)$",
    "i",
);
const SPANISH_MONTHS = Object.freeze({
  enero: 1,
  febrero: 2,
  marzo: 3,
  abril: 4,
  mayo: 5,
  junio: 6,
  julio: 7,
  agosto: 8,
  septiembre: 9,
  setiembre: 9,
  octubre: 10,
  noviembre: 11,
  diciembre: 12,
});

function parseBankExpense(context) {
  if (isBbvaConsumption(context)) return parseBbvaConsumption(context);
  if (isBcpConsumption(context)) return parseBcpConsumption(context);
  if (isScotiaConsumption(context)) return parseScotiaConsumption(context);
  if (isSipConsumption(context)) return parseSipConsumption(context);
  return null;
}

function isBbvaConsumption(context) {
  return extractSenderAddress(context && context.from) ===
      "procesos@bbva.com.pe" &&
    normalizeLookupText(context && context.subject)
        .includes("has realizado un consumo con tu tarjeta bbva");
}

function isBcpConsumption(context) {
  return extractSenderAddress(context && context.from) ===
      "notificaciones@notificacionesbcp.com.pe" &&
    normalizeLookupText(context && context.subject)
        .includes("realizaste un consumo con tu tarjeta de credito bcp");
}

function isSipConsumption(context) {
  if (normalizeLookupText(context && context.bank) === "sip") return true;

  return extractSenderAddress(context && context.from) === SIP_SENDER &&
    normalizeLookupText(context && context.subject).includes(SIP_SUBJECT);
}

function parseBbvaConsumption(context) {
  const tokens = htmlToTextTokens(context && context.htmlBody);
  const rawFields = {
    merchant: readFollowingToken(tokens, "Comercio"),
    amount: readFollowingToken(tokens, "Monto"),
    currency: readFollowingToken(tokens, "Moneda"),
    date: readFollowingToken(tokens, "Fecha"),
    time: readFollowingToken(tokens, "Hora"),
  };
  const cardText = tokens.find((token) =>
    normalizeLookupText(token).includes("tarjeta terminada en"),
  );
  const amount = parseNumber(rawFields.amount);
  const currency = parseCurrency(rawFields.currency);
  const date = parseNumericDate(rawFields.date);
  const time = parse24HourTime(rawFields.time);
  const cardLastFour = extractLastFour(cardText);
  const missingFields = listMissingFields({
    amount,
    cardLastFour,
    currency,
    date,
    merchant: rawFields.merchant,
    time,
  });

  if (missingFields.length > 0) {
    return extractionFailure(BBVA_PARSER, "missing-fields", missingFields);
  }

  return extractionSuccess(BBVA_PARSER, {
    amount,
    bank: "BBVA",
    bankOperationId: null,
    cardLastFour,
    currency,
    date,
    merchant: cleanMerchant(rawFields.merchant),
    time,
  });
}

function parseBcpConsumption(context) {
  const tokens = htmlToTextTokens(context && context.htmlBody);
  const operationType = readFollowingToken(tokens, "Operacion realizada");

  if (
    normalizeLookupText(operationType) !== "consumo tarjeta de credito"
  ) {
    return extractionFailure(BCP_PARSER, "unsupported-event", [
      "operationType",
    ]);
  }

  const amountWithCurrency = parseAmountWithCurrency(
      readFollowingToken(tokens, "Total del consumo"),
  );
  const dateTime = parseBcpDateTime(
      readFollowingToken(tokens, "Fecha y hora"),
  );
  const merchant = cleanMerchant(readFollowingToken(tokens, "Empresa"));
  const cardLastFour = extractLastFour(
      readFollowingToken(tokens, "Numero de Tarjeta de Credito"),
  );
  const bankOperationId = cleanOperationId(
      readFollowingToken(tokens, "Numero de operacion"),
  );
  const fields = {
    amount: amountWithCurrency && amountWithCurrency.amount,
    bankOperationId,
    cardLastFour,
    currency: amountWithCurrency && amountWithCurrency.currency,
    date: dateTime && dateTime.date,
    merchant,
    time: dateTime && dateTime.time,
  };
  const missingFields = listMissingFields(fields);

  if (missingFields.length > 0) {
    return extractionFailure(BCP_PARSER, "missing-fields", missingFields);
  }

  return extractionSuccess(BCP_PARSER, {
    ...fields,
    bank: "BCP",
  });
}

function isScotiaConsumption(context) {
  const from = cleanText(context && context.from);
  const angleAddress = from.match(/<([^<>]+)>$/);
  const bareAddress = from.match(/(?:^|\s)([A-Z0-9._%+-]+@[A-Z0-9.-]+)$/i);
  const address = angleAddress ? angleAddress[1].trim().toLowerCase() :
    (bareAddress ? bareAddress[1].toLowerCase() : "");
  return address === SCOTIA_SENDER &&
    normalizeLookupText(context && context.subject) === SCOTIA_SUBJECT;
}

function parseScotiaConsumption(context) {
  const html = context && context.htmlBody;
  const bodyText = context && context.bodyText;
  const source = cleanText(html ? htmlToTextTokens(html).join(" ") : bodyText);
  // Restrict extraction to the bank's explicit approved-consumption sentence.
  const pattern = new RegExp(
      "Has realizado un consumo con tu Tarjeta de Cr[eé]dito de Scotiabank " +
      "que termina en (\\d{4}) por " +
      "(S/\\.?|PEN|US\\$|USD|\\$)\\s*([0-9][0-9.,]*) en " +
      "(.{2,120}?) el (\\d{1,2})/(\\d{1,2})(?:/(\\d{4}))? " +
      "a las (\\d{1,2}:\\d{2}(?::\\d{2})?)(?:\\s*([ap]m))?" +
      "(?=\\s*(?:[.]|$))",
      "gi",
  );
  const matches = Array.from(new Map(
      Array.from(source.matchAll(pattern), (match) => [match[0], match]),
  ).values());
  if (matches.length !== 1) {
    return extractionFailure(SCOTIA_PARSER, "missing-fields", ["template"]);
  }
  const match = matches[0];
  if (SIP_NON_EXPENSE_EVENT.test(normalizeLookupText(source))) {
    return extractionFailure(SCOTIA_PARSER, "unsupported-event", ["eventType"]);
  }
  // Reject malformed separators instead of silently interpreting them.
  const amountPatterns = [
    /^\d+(?:[.,]\d{2})?$/,
    /^\d{1,3}(?:,\d{3})+(?:\.\d{2})?$/,
    /^\d{1,3}(?:\.\d{3})+(?:,\d{2})?$/,
  ];
  const amount = amountPatterns.some((item) => item.test(match[3])) ?
    parseNumber(match[3]) : null;
  const fields = {
    amount,
    bank: "Scotiabank",
    bankOperationId: null,
    cardLastFour: match[1],
    currency: parseCurrency(match[2]),
    date: parseScotiaDate(match[5], match[6], match[7], context.receivedAt),
    merchant: cleanMerchant(match[4]),
    time: parseFlexibleTime(match[8] + (match[9] || "")),
  };
  const missingFields = listMissingFields({
    amount: fields.amount,
    cardLastFour: fields.cardLastFour,
    currency: fields.currency,
    date: fields.date,
    merchant: fields.merchant,
    time: fields.time,
  });
  if (missingFields.length > 0) {
    return extractionFailure(SCOTIA_PARSER, "missing-fields", missingFields);
  }
  return extractionSuccess(SCOTIA_PARSER, fields);
}

function parseScotiaDate(day, month, year, receivedAt) {
  // The observed alerts omit the year. Anchor it to Gmail receipt in Lima,
  // including a recent December purchase delivered on January 1.
  if (!receivedAt) return null;
  const received = new Date(receivedAt);
  if (!Number.isFinite(received.getTime())) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(received).map((part) => [part.type, part.value]));
  const receiptDate = [parts.year, parts.month, parts.day].join("-");
  let date = toIsoDate(year || parts.year, month, day);
  if (!year && date && date > receiptDate) {
    date = toIsoDate(Number(parts.year) - 1, month, day);
  }
  if (!date || date > receiptDate) return null;
  const age = (Date.parse(receiptDate) - Date.parse(date)) / 86400000;
  return age <= 7 ? date : null;
}

function parseSipConsumption(context) {
  const tokens = htmlToTextTokens(context && context.htmlBody);
  const searchableText = normalizeLookupText([
    context && context.subject,
    ...tokens,
  ].filter(Boolean).join(" "));

  if (SIP_NON_EXPENSE_EVENT.test(searchableText)) {
    return extractionFailure(SIP_PARSER, "unsupported-event", ["eventType"]);
  }

  const amountText = readFirstLabeledToken(tokens, [
    "Monto de la operación",
    "Monto de la operacion",
    "Monto del consumo",
    "Total del consumo",
    "Importe",
    "Monto",
    "Total",
  ]);
  const amountWithCurrency = parseAmountWithCurrency(amountText);
  const dateText = readFirstLabeledToken(tokens, [
    "Fecha y hora",
    "Fecha de operación",
    "Fecha de operacion",
    "Fecha de la operación",
    "Fecha de la operacion",
    "Fecha del consumo",
    "Fecha",
  ]);
  const timeText = readFirstLabeledToken(tokens, [
    "Hora de la operación",
    "Hora de la operacion",
    "Hora del consumo",
    "Hora",
  ]);
  const dateTime = parseSipDateTime(dateText, timeText);
  const merchant = cleanMerchant(readFirstLabeledToken(tokens, [
    "Nombre del comercio",
    "Establecimiento",
    "Comercio",
    "Empresa",
  ]));
  const cardLastFour = extractLastFour(readFirstLabeledToken(tokens, [
    "Tarjeta Titular",
    "Número de tarjeta",
    "Numero de tarjeta",
    "Tarjeta utilizada",
    "Tarjeta",
  ]));
  const bankOperationId = cleanOperationId(readFirstLabeledToken(tokens, [
    "Número de operación",
    "Numero de operacion",
    "Código de operación",
    "Codigo de operacion",
    "ID de operación",
    "ID de operacion",
  ]));
  const fields = {
    amount: amountWithCurrency && amountWithCurrency.amount ||
      parseNumber(amountText),
    bankOperationId,
    cardLastFour,
    currency: amountWithCurrency && amountWithCurrency.currency ||
      parseCurrency(readFirstLabeledToken(tokens, ["Moneda"])),
    date: dateTime && dateTime.date,
    merchant,
    time: dateTime && dateTime.time,
  };
  const requiredFields = {
    amount: fields.amount,
    cardLastFour: fields.cardLastFour,
    currency: fields.currency,
    date: fields.date,
    merchant: fields.merchant,
    time: fields.time,
  };
  const missingFields = listMissingFields(requiredFields);

  if (missingFields.length > 0) {
    return extractionFailure(SIP_PARSER, "missing-fields", missingFields);
  }

  return extractionSuccess(SIP_PARSER, {
    ...fields,
    bank: "SIP",
  });
}

function extractionSuccess(parser, fields) {
  return {
    status: "parsed",
    confidence: "high",
    parser,
    warnings: [],
    transaction: {
      amount: fields.amount,
      bank: fields.bank,
      bankOperationId: fields.bankOperationId,
      cardLastFour: fields.cardLastFour,
      currency: fields.currency,
      date: fields.date,
      description: fields.merchant.slice(0, 180),
      merchant: fields.merchant,
      parserId: parser.id,
      parserVersion: `${parser.id}-v${parser.version}`,
      time: fields.time,
    },
  };
}

function extractionFailure(parser, status, missingFields) {
  return {
    status,
    confidence: "none",
    parser,
    missingFields,
    warnings: [],
  };
}

function htmlToTextTokens(html) {
  const source = String(html || "").slice(0, MAX_HTML_CHARACTERS)
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, "\n");

  return source
      .split(/\r?\n/)
      .map(decodeHtmlEntities)
      .map(cleanText)
      .filter(Boolean);
}

function decodeHtmlEntities(value) {
  const namedEntities = {
    aacute: "á",
    amp: "&",
    apos: "'",
    eacute: "é",
    gt: ">",
    iacute: "í",
    lt: "<",
    nbsp: " ",
    ntilde: "ñ",
    oacute: "ó",
    quot: "\"",
    uacute: "ú",
    uuml: "ü",
  };

  return String(value || "").replace(
      /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
      (entity, code) => {
        if (code.startsWith("#x")) {
          return String.fromCodePoint(Number.parseInt(code.slice(2), 16));
        }
        if (code.startsWith("#")) {
          return String.fromCodePoint(Number.parseInt(code.slice(1), 10));
        }
        return namedEntities[code.toLowerCase()] || entity;
      },
  );
}

function readFollowingToken(tokens, label) {
  const normalizedLabel = normalizeLookupText(label).replace(/:$/, "");
  const index = tokens.findIndex((token) =>
    normalizeLookupText(token).replace(/:$/, "") === normalizedLabel,
  );

  return index >= 0 ? tokens[index + 1] || "" : "";
}

function readFirstLabeledToken(tokens, labels) {
  for (const label of labels) {
    const value = readLabeledToken(tokens, label);
    if (value) return value;
  }

  return "";
}

function readLabeledToken(tokens, label) {
  const normalizedLabel = normalizeLookupText(label).replace(/:$/, "");

  for (let index = 0; index < tokens.length; index += 1) {
    const token = cleanText(tokens[index]);
    const separatorIndex = token.indexOf(":");
    const tokenLabel = separatorIndex >= 0 ?
      token.slice(0, separatorIndex) :
      token;

    if (normalizeLookupText(tokenLabel).replace(/:$/, "") !== normalizedLabel) {
      continue;
    }

    if (separatorIndex >= 0) {
      const inlineValue = cleanText(token.slice(separatorIndex + 1));
      if (inlineValue) return inlineValue;
    }

    return tokens[index + 1] || "";
  }

  return "";
}

function parseAmountWithCurrency(value) {
  const source = cleanText(value);
  const prefixMatch = source.match(
      /^(S\/\.?|PEN|SOLES?|US\$|USD|\$)\s*([0-9][0-9.,]*)$/i,
  );
  const suffixMatch = source.match(
      /^([0-9][0-9.,]*)\s*(S\/\.?|PEN|SOLES?|US\$|USD|\$)$/i,
  );
  const match = prefixMatch || suffixMatch;

  if (!match) return null;
  const currencyValue = prefixMatch ? match[1] : match[2];
  const amountValue = prefixMatch ? match[2] : match[1];
  const amount = parseNumber(amountValue);
  const currency = parseCurrency(currencyValue);

  return amount && currency ? {amount, currency} : null;
}

function parseNumber(value) {
  const clean = String(value || "").replace(/[^\d.,]/g, "");
  const lastComma = clean.lastIndexOf(",");
  const lastDot = clean.lastIndexOf(".");
  let normalized = clean;

  if (lastComma >= 0 && lastDot >= 0) {
    const decimalSeparator = lastComma > lastDot ? "," : ".";
    const thousandsSeparator = decimalSeparator === "," ? "." : ",";
    normalized = clean.replaceAll(thousandsSeparator, "")
        .replace(decimalSeparator, ".");
  } else if (lastComma >= 0) {
    const decimalDigits = clean.length - lastComma - 1;
    normalized = decimalDigits === 2 ?
      clean.replace(",", ".") :
      clean.replaceAll(",", "");
  } else if (lastDot >= 0) {
    const decimalDigits = clean.length - lastDot - 1;
    normalized = decimalDigits === 2 ? clean : clean.replaceAll(".", "");
  }

  const amount = Number(normalized);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function parseCurrency(value) {
  const currency = normalizeLookupText(value);
  if (["pen", "sol", "soles", "s/", "s/."].includes(currency)) return "PEN";
  if (["usd", "us$", "$", "dolar", "dolares"].includes(currency)) return "USD";
  return null;
}

function parseNumericDate(value) {
  const match = cleanText(value).match(
      /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/,
  );
  if (!match) return null;

  const year = match[3].length === 2 ? `20${match[3]}` : match[3];
  return toIsoDate(year, match[2], match[1]);
}

function parse24HourTime(value) {
  const match = cleanText(value).match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] || 0);
  if (hours > 23 || minutes > 59 || seconds > 59) return null;

  return [hours, minutes, seconds]
      .map((part) => String(part).padStart(2, "0"))
      .join(":");
}

function parseBcpDateTime(value) {
  const normalizedValue = normalizeLookupText(value);
  const match = normalizedValue.match(
      /^(\d{1,2}) de ([a-z]+) de (\d{4}) - (\d{1,2}):(\d{2})\s*(am|pm)$/,
  );
  if (!match) return null;

  const month = SPANISH_MONTHS[match[2]];
  const date = toIsoDate(match[3], month, match[1]);
  let hours = Number(match[4]);
  const minutes = Number(match[5]);
  if (!date || hours < 1 || hours > 12 || minutes > 59) return null;

  if (hours === 12) hours = 0;
  if (match[6] === "pm") hours += 12;

  return {
    date,
    time: `${String(hours).padStart(2, "0")}:${match[5]}:00`,
  };
}

function parseSipDateTime(dateValue, timeValue) {
  const longDateTime = parseBcpDateTime(dateValue);
  if (longDateTime) return longDateTime;

  const combinedMatch = cleanText(dateValue).match(SIP_COMBINED_DATE_TIME);
  const date = parseNumericDate(combinedMatch ? combinedMatch[1] : dateValue);
  const time = parseFlexibleTime(combinedMatch ? combinedMatch[2] : timeValue);

  return date && time ? {date, time} : null;
}

function parseFlexibleTime(value) {
  const time24 = parse24HourTime(value);
  if (time24) return time24;

  const match = normalizeLookupText(value).match(
      /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)$/,
  );
  if (!match) return null;

  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] || 0);
  if (hours < 1 || hours > 12 || minutes > 59 || seconds > 59) return null;

  if (hours === 12) hours = 0;
  if (match[4] === "pm") hours += 12;

  return [hours, minutes, seconds]
      .map((part) => String(part).padStart(2, "0"))
      .join(":");
}

function toIsoDate(yearValue, monthValue, dayValue) {
  const year = Number(yearValue);
  const month = Number(monthValue);
  const day = Number(dayValue);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    !year || !month || !day ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return [year, String(month).padStart(2, "0"), String(day).padStart(2, "0")]
      .join("-");
}

function extractLastFour(value) {
  const matches = cleanText(value).match(/(\d{4})(?!.*\d)/);
  return matches ? matches[1] : null;
}

function cleanOperationId(value) {
  const operationId = cleanText(value).replace(/\s+/g, "");
  return /^[A-Z0-9-]{4,80}$/i.test(operationId) ? operationId : null;
}

function cleanMerchant(value) {
  return cleanText(value).replace(/[.;,]+$/, "").slice(0, 120);
}

function listMissingFields(fields) {
  return Object.entries(fields)
      .filter(([, value]) => value === null || value === "")
      .map(([field]) => field);
}

function extractSenderAddress(value) {
  const match = String(value || "").match(
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+/i,
  );
  return match ? match[0].toLowerCase() : "";
}

function normalizeLookupText(value) {
  return cleanText(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
}

function cleanText(value) {
  return String(value || "")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\s+/g, " ")
      .trim();
}

module.exports = {
  BCP_PARSER,
  BBVA_PARSER,
  SIP_PARSER,
  SCOTIA_PARSER,
  htmlToTextTokens,
  isBcpConsumption,
  isBbvaConsumption,
  isSipConsumption,
  isScotiaConsumption,
  parseBankExpense,
  parseBcpConsumption,
  parseBbvaConsumption,
  parseSipConsumption,
  parseScotiaConsumption,
};
