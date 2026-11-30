/* eslint-disable require-jsdoc */
"use strict";

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;
const MIN_DAYS = 1;
const MAX_DAYS = 60;

function createGmailWindow(days, nowMs = Date.now()) {
  if (!Number.isInteger(days) || days < MIN_DAYS || days > MAX_DAYS) {
    throw new RangeError(
        `days debe ser un entero entre ${MIN_DAYS} y ${MAX_DAYS}.`,
    );
  }

  if (!Number.isFinite(nowMs)) {
    throw new TypeError("nowMs debe ser un timestamp valido.");
  }

  return {
    days,
    fromMs: nowMs - (days * MILLISECONDS_PER_DAY),
    toMs: nowMs,
  };
}

function buildGmailDateQuery(window) {
  // Gmail's after/before operators are exclusive and work with whole seconds.
  // Search one second wider, then enforce the exact millisecond window locally.
  const after = Math.floor(window.fromMs / 1000) - 1;
  const before = Math.ceil(window.toMs / 1000) + 1;

  return [
    `after:${after}`,
    `before:${before}`,
    "-in:sent",
    "-in:drafts",
  ].join(" ");
}

function isMessageWithinWindow(message, window) {
  const receivedAtMs = Number(message && message.internalDate);

  return Number.isFinite(receivedAtMs) &&
    receivedAtMs >= window.fromMs &&
    receivedAtMs <= window.toMs;
}

function toEmailSummary(message) {
  const receivedAtMs = Number(message && message.internalDate);
  const headers = getHeaders(message);

  return {
    id: String(message && message.id || ""),
    threadId: String(message && message.threadId || ""),
    from: headers.from || "Remitente desconocido",
    subject: headers.subject || "(Sin asunto)",
    receivedAt: Number.isFinite(receivedAtMs) ?
      new Date(receivedAtMs).toISOString() :
      null,
  };
}

function getHeaders(message) {
  const headers = message && message.payload && message.payload.headers;
  const headerList = Array.isArray(headers) ? headers : [];

  return {
    date: getHeaderValue(headerList, "date"),
    from: getHeaderValue(headerList, "from"),
    subject: getHeaderValue(headerList, "subject"),
  };
}

function getHeaderValue(headers, headerName) {
  const normalizedName = String(headerName || "").toLowerCase();
  const header = headers.find(
      (candidate) =>
        String(candidate.name || "").toLowerCase() === normalizedName,
  );

  return header ? String(header.value || "") : "";
}

function findBodyPart(payload, mimeType) {
  const candidates = collectParts(payload).filter(
      (part) => String(part.mimeType || "").toLowerCase() === mimeType,
  );

  return candidates.find((part) => !part.filename) || candidates[0] || null;
}

function collectParts(payload) {
  if (!payload) return [];

  const children = Array.isArray(payload.parts) ?
    payload.parts.flatMap(collectParts) :
    [];

  return [payload, ...children];
}

function decodeBase64Url(data) {
  if (!data) return "";

  const normalizedData = String(data).replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalizedData, "base64").toString("utf8");
}

function plainTextToHtml(text) {
  return `<pre style="white-space:pre-wrap;font-family:system-ui,sans-serif">${
    escapeHtml(text)
  }</pre>`;
}

function escapeHtml(value) {
  return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
}

module.exports = {
  MAX_DAYS,
  MIN_DAYS,
  buildGmailDateQuery,
  createGmailWindow,
  decodeBase64Url,
  findBodyPart,
  getHeaders,
  isMessageWithinWindow,
  plainTextToHtml,
  toEmailSummary,
};
