import test from "node:test";
import assert from "node:assert/strict";
import { journal } from "./journal.js";
import { login } from "./credentials.js";
import { pending } from "./pending.js";
import { createVault } from "./custody.js";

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

test("a missing recovery copy blocks registration", async () => {
  const { db, authorizations } = journal(":memory:");
  try {
    const adapter = await createVault({
      store: authorizations, approve: async () => false,
      chain: { network: async () => "main", unspentOutput: async () => null },
    });
    const vault = { ...adapter.descriptor, network: "mainnet" } as Parameters<typeof adapter.custody.confirmVault>[0];
    await adapter.custody.confirmVault(vault);
    authorizations.get = async () => undefined;
    await assert.rejects(adapter.custody.confirmVault(vault));
  } finally {
    db.close();
  }
});
