import test from "node:test";
import assert from "node:assert/strict";
import { journal } from "./journal.js";
import { login } from "./credentials.js";
import { pending } from "./pending.js";

test("rejects a challenge for another origin before signing", async () => {
  const id = crypto.randomUUID(), expires = new Date(Date.now() + 60000).toISOString();
  const message = [
    "QSB Vault sign-in", "Origin: https://example.invalid", "Address: wallet", "Network: bitcoin-mainnet",
    "Nonce: " + id, "Expires: " + expires,
    "This signature authorizes this session only. It does not authorize a Bitcoin transaction.",
  ].join("\n");
  await assert.rejects(login(async () => Response.json({ id, message }), "wallet"), /Unexpected sign-in/);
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
