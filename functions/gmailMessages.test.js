"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildGmailDateQuery,
  createGmailWindow,
  decodeBase64Url,
  findBodyPart,
  isMessageWithinWindow,
  plainTextToHtml,
  toEmailSummary,
} = require("./gmailMessages");

test("creates an exact rolling window in multiples of 24 hours", () => {
  const nowMs = Date.parse("2026-08-22T20:00:00.250Z");
  const window = createGmailWindow(2, nowMs);

  assert.equal(window.toMs, nowMs);
  assert.equal(window.fromMs, Date.parse("2026-08-20T20:00:00.250Z"));
  assert.match(
      buildGmailDateQuery(window),
      /^after:\d+ before:\d+ -in:sent -in:drafts$/,
  );
});

test("rejects days outside the supported range", () => {
  assert.throws(() => createGmailWindow(0), RangeError);
  assert.throws(() => createGmailWindow(61), RangeError);
  assert.throws(() => createGmailWindow(1.5), RangeError);
});

test("filters messages using Gmail internalDate", () => {
  const window = createGmailWindow(1, 200000000);

  assert.equal(
      isMessageWithinWindow({internalDate: String(window.fromMs)}, window),
      true,
  );
  assert.equal(
      isMessageWithinWindow({internalDate: String(window.fromMs - 1)}, window),
      false,
  );
});

test("normalizes the fields needed by the emails table", () => {
  const message = {
    id: "message-1",
    threadId: "thread-1",
    internalDate: "1787428800250",
    payload: {
      headers: [
        {name: "From", value: "Banco <alertas@example.com>"},
        {name: "Subject", value: "Consumo realizado"},
      ],
    },
  };

  assert.deepEqual(toEmailSummary(message), {
    id: "message-1",
    threadId: "thread-1",
    from: "Banco <alertas@example.com>",
    subject: "Consumo realizado",
    receivedAt: new Date(1787428800250).toISOString(),
  });
});

test("finds nested HTML and safely renders a plain-text fallback", () => {
  const encodedHtml = Buffer.from("<strong>Compra</strong>")
      .toString("base64url");
  const payload = {
    mimeType: "multipart/alternative",
    parts: [
      {mimeType: "text/plain", body: {data: "VGV4dG8"}},
      {mimeType: "text/html", body: {data: encodedHtml}},
    ],
  };

  assert.equal(
      decodeBase64Url(findBodyPart(payload, "text/html").body.data),
      "<strong>Compra</strong>",
  );
  assert.match(plainTextToHtml("Monto < S/ 10"), /Monto &lt; S\/ 10/);
});
