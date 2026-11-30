/* eslint-disable max-len */
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  GenericProvisionalEmailParser,
  selectParser,
  extractAmount,
  matchCard,
} = require("./gmailParsers");

test("reports an unrecognized bank when no parser accepts the email", () => {
  assert.equal(selectParser({text: "Aviso sin datos"}, []).status, "unrecognized_bank");
});

test("reports unsupported email without an amount", () => {
  const parser = new GenericProvisionalEmailParser();
  assert.equal(parser.canParse({text: "Compra sin monto"}), false);
});

test("extracts basic PEN and USD variants", () => {
  assert.deepEqual(extractAmount("Importe S/ 1,234.50"), {currency: "PEN", value: 1234.5});
  assert.deepEqual(extractAmount("Importe USD 45.90"), {currency: "USD", value: 45.9});
});

test("does not choose an arbitrary card when selection is ambiguous", () => {
  const cards = [
    {id: "one", bank: "Banco", currency: "PEN"},
    {id: "two", bank: "Banco", currency: "PEN"},
  ];
  assert.equal(matchCard({bank: "Banco", currency: "PEN"}, cards), null);
});

test("selects the only active card provisionally", () => {
  assert.equal(matchCard({currency: "PEN"}, [{id: "one"}]).id, "one");
});
