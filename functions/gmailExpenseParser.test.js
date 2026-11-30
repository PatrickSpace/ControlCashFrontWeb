/* eslint-disable max-len */
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  extractExpenseAmount,
  extractExpenseDate,
  parseGmailExpense,
} = require("./gmailExpenseParser");

test("prefers the amount surrounded by purchase context", () => {
  const amount = extractExpenseAmount([
    "Tu linea disponible es S/ 8,000.00",
    "Realizaste una compra por S/ 125.90",
  ].join("\n"));

  assert.deepEqual(amount, {currency: "PEN", value: 125.9});
});

test("supports decimal comma and USD amounts", () => {
  assert.deepEqual(
      extractExpenseAmount("Importe de la operacion: USD 1.234,50"),
      {currency: "USD", value: 1234.5},
  );
});

test("extracts a transaction date and falls back to Lima received date", () => {
  assert.equal(extractExpenseDate("Fecha 22/08/2026", null), "2026-08-22");
  assert.equal(
      extractExpenseDate("Sin fecha", "2026-08-23T02:30:00.000Z"),
      "2026-08-22",
  );
});

test("extracts an expense transaction from a matching bank email", () => {
  const result = parseGmailExpense({
    bank: "Banco Demo",
    bodyText: [
      "Comercio: TIENDA CENTRAL",
      "Monto de la compra: S/ 48.30",
      "Fecha: 21/08/2026",
      "Tarjeta terminada en 1234",
    ].join("\n"),
    receivedAt: "2026-08-22T01:00:00.000Z",
    subject: "Realizaste una compra",
  });

  assert.equal(result.status, "parsed");
  assert.deepEqual(result.transaction, {
    amount: 48.3,
    currency: "PEN",
    date: "2026-08-21",
    description: "TIENDA CENTRAL",
    merchant: "TIENDA CENTRAL",
    cardLastFour: "1234",
    parserVersion: "generic-expense-v1",
  });
});

test("does not create a transaction without an amount", () => {
  assert.equal(parseGmailExpense({subject: "Compra aprobada"}).status, "missing_amount");
});

test("does not import declined, reversed or refunded purchases as expenses", () => {
  for (const subject of [
    "Compra rechazada por S/ 20.00",
    "Consumo reversado por S/ 20.00",
    "Devolucion de compra por S/ 20.00",
  ]) {
    assert.equal(parseGmailExpense({subject}).status, "non-expense-event");
  }
});
