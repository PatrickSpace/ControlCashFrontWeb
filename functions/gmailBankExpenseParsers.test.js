/* eslint-disable max-len */
/* eslint-disable require-jsdoc */
"use strict";

const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const test = require("node:test");
const {
  parseBankExpense,
  parseBcpConsumption,
  parseBbvaConsumption,
  parseSipConsumption,
} = require("./gmailBankExpenseParsers");

function readFixture(name) {
  return readFileSync(join(__dirname, "testFixtures", name), "utf8");
}

test("extracts a BBVA PEN consumption from stable labels", () => {
  const result = parseBankExpense({
    from: "BBVA <procesos@bbva.com.pe>",
    subject: "Has realizado un consumo con tu tarjeta BBVA",
    htmlBody: readFixture("bbva-consumption-pen.html"),
  });

  assert.equal(result.status, "parsed");
  assert.equal(result.confidence, "high");
  assert.deepEqual(result.transaction, {
    amount: 1234.5,
    bank: "BBVA",
    bankOperationId: null,
    cardLastFour: "1234",
    currency: "PEN",
    date: "2026-08-22",
    description: "TIENDA DEMO",
    merchant: "TIENDA DEMO",
    parserId: "bbva-card-consumption",
    parserVersion: "bbva-card-consumption-v1",
    time: "18:35:12",
  });
});

test("extracts a BBVA USD consumption", () => {
  const result = parseBbvaConsumption({
    htmlBody: readFixture("bbva-consumption-usd.html"),
  });

  assert.equal(result.transaction.amount, 49.99);
  assert.equal(result.transaction.currency, "USD");
  assert.equal(result.transaction.cardLastFour, "5678");
});

test("extracts a BCP PEN consumption without reading warning boilerplate", () => {
  const result = parseBankExpense({
    from: "notificaciones@notificacionesbcp.com.pe",
    subject: "Realizaste un consumo con tu Tarjeta de Crédito BCP - Servicio de Notificaciones BCP",
    htmlBody: readFixture("bcp-consumption-pen.html"),
  });

  assert.equal(result.status, "parsed");
  assert.equal(result.confidence, "high");
  assert.deepEqual(result.transaction, {
    amount: 1234.5,
    bank: "BCP",
    bankOperationId: "9876543210",
    cardLastFour: "1234",
    currency: "PEN",
    date: "2026-05-18",
    description: "CAFETERIA DEMO",
    merchant: "CAFETERIA DEMO",
    parserId: "bcp-card-consumption",
    parserVersion: "bcp-card-consumption-v1",
    time: "10:35:00",
  });
});

test("extracts BCP USD and converts 12 PM to 24-hour time", () => {
  const result = parseBcpConsumption({
    htmlBody: readFixture("bcp-consumption-usd.html"),
  });

  assert.equal(result.transaction.currency, "USD");
  assert.equal(result.transaction.date, "2026-09-01");
  assert.equal(result.transaction.time, "12:05:00");
  assert.equal(result.transaction.bankOperationId, "ABCD-123456");
});

test("does not fall back to generic extraction for a recognized incomplete template", () => {
  const htmlBody = readFixture("bbva-consumption-pen.html")
      .replace("<p class=\"valorTitle\">Moneda:</p>", "");
  const result = parseBankExpense({
    from: "procesos@bbva.com.pe",
    subject: "Has realizado un consumo con tu tarjeta BBVA",
    htmlBody,
  });

  assert.equal(result.status, "missing-fields");
  assert.deepEqual(result.missingFields, ["currency"]);
});

test("requires the explicit BCP operation type", () => {
  const htmlBody = readFixture("bcp-consumption-pen.html")
      .replace("Consumo Tarjeta de Crédito", "Devolución Tarjeta de Crédito");
  const result = parseBcpConsumption({htmlBody});

  assert.equal(result.status, "unsupported-event");
});

test("routes a SIP rule to its dedicated parser", () => {
  const result = parseBankExpense({
    bank: "SIP",
    from: "alertas@dominio-sip.example",
    subject: "Consumo realizado con tu tarjeta",
    htmlBody: readFixture("sip-consumption-template.html"),
  });

  assert.equal(result.status, "parsed");
  assert.equal(result.confidence, "high");
  assert.deepEqual(result.transaction, {
    amount: 245.9,
    bank: "SIP",
    bankOperationId: null,
    cardLastFour: "4321",
    currency: "PEN",
    date: "2026-09-14",
    description: "COMERCIO SIP DEMO",
    merchant: "COMERCIO SIP DEMO",
    parserId: "sip-card-consumption",
    parserVersion: "sip-card-consumption-v2",
    time: "20:17:00",
  });
});

test("recognizes the official SIP sender and subject without a bank hint", () => {
  const result = parseBankExpense({
    from: "Sip <no-reply@servicioalcliente.sip.pe>",
    subject: "Sip, realizaste un consumo con tu Tarjeta de Crédito Sip",
    htmlBody: readFixture("sip-consumption-template.html"),
  });

  assert.equal(result.parser.id, "sip-card-consumption");
  assert.equal(result.transaction.cardLastFour, "4321");
});

test("extracts the three observed SIP PEN layout variants", () => {
  const template = readFixture("sip-consumption-template.html");
  const samples = [
    {amount: 1, merchant: "TRANSPORTE DEMO", time: "21:28"},
    {amount: 15.8, merchant: "SUPERMERCADO DEMO", time: "16:24"},
    {amount: 8.3, merchant: "TIENDA DEMO", time: "21:45"},
  ];

  for (const sample of samples) {
    const htmlBody = template
        .replace("COMERCIO SIP DEMO", sample.merchant)
        .replace("S/. 245.90", `S/. ${sample.amount.toFixed(2)}`)
        .replace("20:17", sample.time);
    const result = parseSipConsumption({htmlBody});

    assert.equal(result.status, "parsed");
    assert.equal(result.transaction.amount, sample.amount);
    assert.equal(result.transaction.currency, "PEN");
    assert.equal(result.transaction.merchant, sample.merchant);
    assert.equal(result.transaction.time, `${sample.time}:00`);
  }
});

test("extracts a SIP USD amount using the dollar symbol", () => {
  const htmlBody = readFixture("sip-consumption-template.html")
      .replace("S/. 245.90", "$ 49.99");
  const result = parseSipConsumption({htmlBody});

  assert.equal(result.status, "parsed");
  assert.equal(result.transaction.amount, 49.99);
  assert.equal(result.transaction.currency, "USD");
});

test("keeps an incomplete SIP template out of automatic imports", () => {
  const htmlBody = readFixture("sip-consumption-template.html")
      .replace("S/. 245.90", "245.90");
  const result = parseSipConsumption({htmlBody});

  assert.equal(result.status, "missing-fields");
  assert.deepEqual(result.missingFields, ["currency"]);
});

test("rejects reversed SIP events", () => {
  const result = parseSipConsumption({
    subject: "Consumo reversado",
    htmlBody: readFixture("sip-consumption-template.html"),
  });

  assert.equal(result.status, "unsupported-event");
});
