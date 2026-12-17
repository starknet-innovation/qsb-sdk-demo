import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WIF, p2wpkh } from "@scure/btc-signer";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { wallet } from "./wallet.js";
import { depositSigner } from "./signer.js";
import { createVault } from "./custody.js";
import { login, origin } from "./credentials.js";
import { journal } from "./journal.js";
import { pending } from "./pending.js";
import { simulator } from "./simulator.js";

globalThis.fetch = async () => { throw new Error("Network disabled"); };
const dir = mkdtempSync(join(tmpdir(), "qsb-demo-"));
const manager = journal(join(dir, "manager.db"));
const path = join(dir, "wallet.db");
let store = journal(path);
try {
  const key = secp256k1.utils.randomSecretKey();
  const destination = p2wpkh(secp256k1.getPublicKey(key)).address;
  const amount = 200_000n, value = 300_000n, feeRate = "2";
  const { transport, fundingTxid, chain } = simulator(destination, value);
  const credentials = await login(transport, destination, WIF().encode(key));
  console.log("1. Local BIP-322 sign-in verified.");

  let txid: string | undefined;
  let withdrawalFee: bigint | undefined;
  const { descriptor, custody } = await createVault({
    store: manager.authorizations, chain,
    approve: async review => review.txid === txid && review.amount === amount &&
      review.destination === destination && review.fee === withdrawalFee,
  });
  const approval = { txid: fundingTxid, value, amount, scriptHex: descriptor.scriptHex, fee: -1n };
  const signer = depositSigner(key, approval);
  const connect = () => wallet({
    baseUrl: origin, fetch: transport, signer, credentials, custody,
    authorizations: store.authorizations, pendingDeposits: pending(store.db),
  });
  const app = connect();
  const { vault } = await app.register("Disposable demo", descriptor);
  console.log("2. Rebuilt the Krusty vault from encrypted storage and registered its public descriptor.");

  const prepared = await app.prepareDeposit(vault.id, amount, feeRate, [{ txid: fundingTxid, vout: 0 }]);
  assert(BigInt(prepared.fee) > 0n && BigInt(prepared.fee) <= 12_000n);
  await assert.rejects(signer.signPsbt(destination, prepared.psbt, prepared.signInputs), assert.AssertionError);
  approval.fee = BigInt(prepared.fee);
  const deposit = await app.fund(prepared, { costAccepted: true });
  assert.equal(deposit.submission, "submitted");
  txid = deposit.txid;
  assert((await app.depositStatus(vault.id)).status.confirmed);
  console.log(`3. Signed a simulated ${amount} sat deposit with a ${prepared.fee} sat fee.`);

  const { job } = await app.startSearch({ vaultId: vault.id, destination, feeRate, costAccepted: true });
  withdrawalFee = BigInt(job.manifest.fee);
  assert(withdrawalFee > 0n && withdrawalFee <= 10_000n);
  store.db.close();
  store = journal(path);
  const resumed = connect();
  const retry = await resumed.startSearch({ vaultId: vault.id, costAccepted: true });
  assert.equal(retry.job.id, job.id);
  assert.equal((await resumed.searchStatus(job.id)).job.id, job.id);
  await assert.rejects(store.authorizations.claim("qsb-intent:mainnet:" + descriptor.scriptHash, "other"), /Conflicting/);
  console.log("4. Reopened SQLite, resumed the same job and refused a conflicting intent.");

  await assert.rejects(resumed.withdraw(job.id, () => false), /PQB (candidate failed CPU|solution failed public) verification/);
  assert.equal(await manager.authorizations.get("qsb-custody:mainnet:" + descriptor.scriptHash + ":digest"), undefined);
  console.log("5. The public SDK rejected the simulated solve before disclosure. No GPU or broadcast.");
} finally {
  manager.db.close();
  store.db.close();
  rmSync(dir, { recursive: true, force: true });
}
