import assert from "node:assert/strict";
import { test } from "node:test";
import { isAddress } from "./accounts.ts";
import { explainError } from "./errors.ts";

test("explains a contract error by its number", () => {
  const error = new Error('Transaction simulation failed: "HostError: Error(Contract, #7)"');
  assert.match(explainError(error), /batch is full/);
});

test("explains a lost connection", () => {
  assert.match(explainError(new TypeError("Failed to fetch")), /did not answer/);
});

test("says that nothing moved when the network refuses a transaction, without showing its hash", () => {
  assert.match(
    explainError(new Error("The network refused the transaction (FAILED): af7ec526")),
    /^[^0-9]*No money moved/,
  );
});

test("shows only the first line of an error it does not know", () => {
  assert.equal(explainError("something odd\nwith a stack"), "something odd");
});

test("knows an address from a typo", () => {
  assert.ok(isAddress("GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN"));
  assert.ok(isAddress("CBF3B5ULBSPIW3I74XEWFABGOTGJQYB24HNNOIOS75TPGMAUPHGVNFZH"));
  for (const text of ["", "hello", "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVM"]) {
    assert.ok(!isAddress(text), text);
  }
});

test("explains what can go wrong with a wallet and a closing batch", () => {
  assert.match(explainError(new Error("The user rejected this request.")), /declined/);
  const late = 'Sending the transaction to the network failed!\n{ "errorResult": { "result": "tx_too_late" } }';
  assert.match(explainError(new Error(late)), /batch closed/);
});
