import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { Transaction, p2wpkh } from "@scure/btc-signer";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { derive } from "../kms/derive.ts";
import { encode, hash, legacySighashAll } from "../kms/format.ts";

// Isolated test process, disposable synthetic vector, no production bypass switch.
mock.module("../kms/puzzles.ts", { namedExports: { verifyPuzzles() {} } });
const { authorize } = await import("../kms/authorize.ts");

test("journal failure stops disclosure, identical retry reproduces exact bytes and changed picks fail", () => {
  const lock = derive(Buffer.alloc(32, 9));
  const destination = p2wpkh(lock.Q).address, txid = "11".repeat(32);
  const tx = new Transaction({ version: 1, lockTime: 500000000 });
  tx.addInput({ txid, index: 0, sequence: 2147483648 });
  tx.addOutputAddress(destination, 196634n);
  const input = { transaction: encode(tx.unsignedTx), sequence: 2147483648, lockTime: 500000000,
    round0: [0,1,2,3,4,5,6,7], round1: [8,9,10,11,12,13,14,15,16], picks: [0,1,2] };
  let saved;
  const policy = { destination, txid, fee: 3366n, deposit: 200000n, claim() { throw new Error("offline"); } };
  assert.throws(() => authorize(lock, policy, input), /offline/);
  policy.claim = d => { saved ??= d; assert.equal(saved, d); return true; };
  const result = authorize(lock, policy, input);
  assert.equal(result.digest, saved);
  assert.deepEqual(result, authorize(lock, policy, input));
  assert.throws(() => authorize(lock, policy, { ...input, picks: [0,1,3] }));
  assert.deepEqual(result.round0Preimages, input.round0.map(j => encode(lock.s[j])));
  assert.deepEqual(result.round1Preimages, input.round1.map(j => encode(hash(lock.s[j]))));
  assert.equal(result.cosignature.slice(-2), "01");
  assert(secp256k1.verify(Buffer.from(result.cosignature.slice(0,-2), "hex"),
    legacySighashAll(tx.unsignedTx, lock.script), lock.Q, { prehash: false, format: "der", lowS: true }));
});
