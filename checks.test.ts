import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Script, Transaction } from "@scure/btc-signer";
import { hex } from "@scure/base";
import { generateMnemonic, WasmPqbVault } from "@starknetfoundation/krusty-kms-wasm";
import { descriptor } from "./descriptor.js";
import { journal } from "./journal.js";
import { login } from "./credentials.js";
import { pending } from "./pending.js";
import { witness } from "./witness.js";
import "./custody.js";

test("rejects a challenge for another origin before signing", async () => {
  const id = crypto.randomUUID(), expires = new Date(Date.now() + 60000).toISOString();
  const message = [
    "QSB Vault sign-in", "Origin: https://example.invalid", "Address: wallet", "Network: bitcoin-mainnet",
    "Nonce: " + id, "Expires: " + expires,
    "This signature authorizes this session only. It does not authorize a Bitcoin transaction.",
  ].join("\n");
  await assert.rejects(login(async () => Response.json({ id, message }), "wallet", "unused"), /Unexpected sign-in/);
});

test("pending bytes cannot be replaced", async () => {
  const { db } = journal(":memory:");
  try {
    const store = pending(db);
    const original = { txid: "11".repeat(32), amount: "200000", rawTxHex: "ab" };
    await store.set("vault", original);
    await store.set("vault", original);
    await assert.rejects(store.set("vault", { ...original, rawTxHex: "cd" }), /Different deposit/);
    assert.deepEqual(await store.get("vault"), original);
  } finally {
    db.close();
  }
});

test("isolated Krusty witness layout with an unfunded key and arbitrary selections", async () => {
  const owner = WasmPqbVault.fromMnemonic(generateMnemonic(24), 0, "main");
  const { db, authorizations } = journal(":memory:");
  try {
    const material = owner.publicMaterial();
    const { publicStateJson, scriptHash } = descriptor(material);
    const sequence = 2147483648, locktime = 500000000;
    const tx = new Transaction({ version: 1, lockTime: locktime });
    tx.addInput({ txid: randomBytes(32), index: 0, sequence });
    tx.addOutputAddress(owner.deposit().address, 100000n);
    const transaction = hex.encode(tx.toBytes(true, false));
    const round1 = [1,5,12,22,45,46,74,107], round2 = [0,2,6,9,23,49,80,81,108];
    const pqb = { pinning: "2147483648 500000000 3 0 0 1", round0: "1,5,12,22,45,46,74,107 4 1 1 1", round1: "0,1,4,7,19,43,73,74,100 5 0 0 1" };
    const solution = { sequence, locktime, round1, round2, pqb };
    const handle = owner.prepareDisclosure(transaction, 0, scriptHash, round1, round2, [3,4,5]);
    try {
      const info = handle.info();
      await authorizations.claim(scriptHash, info.digest);
      const disclosure = owner.authorize(handle);
      const raw = witness({ transaction, publicStateJson, solution }, info, disclosure, material.cosigPublicKey);
      const signed = Transaction.fromRaw(hex.decode(raw), { allowUnknownInputs: true });
      const stack = Script.decode(signed.getInput(0).finalScriptSig!);
      assert.equal(stack.length, 62);
      assert.deepEqual(stack[54], Uint8Array.of(20));
      assert.deepEqual(stack[56], Uint8Array.of(20));
      assert.equal(stack[57], 8);
      assert.equal(hex.encode(stack.at(-1) as Uint8Array), material.cosigPublicKey);
      assert.equal(signed.getOutput(0).amount, 100000n);
    } finally {
      handle.free();
    }
  } finally {
    db.close();
    owner.free();
  }
});
