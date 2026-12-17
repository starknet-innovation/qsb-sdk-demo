import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transaction } from "@scure/btc-signer";
import { base64 } from "@scure/base";
import { wallet } from "./wallet.js";
import { depositSigner } from "./signer.js";
import { createVault, snapshot, call } from "./custody.js";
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
  const { address: destination, publicKey, source, scriptHash } = await snapshot();
  const amount = 200_000n, feeRate = "2";
  const { transport, fundingTxid, chain } = simulator(destination, source);
  const credentials = await login(transport, destination);
  console.log("1. Local BIP-322 sign-in verified.");

  let txid: string | undefined;
  let withdrawalFee: bigint | undefined;
  const { descriptor, custody } = await createVault({
    store: manager.authorizations, chain,
    confirmRecovery: async fields => fields.scriptHash === scriptHash,
    approve: async review => review.txid === txid && review.amount === amount &&
      review.destination === destination && review.fee === withdrawalFee,
  });
  const signer = depositSigner(destination, publicKey);
  const connect = () => wallet({
    baseUrl: origin, fetch: transport, signer, credentials, custody,
    authorizations: store.authorizations, pendingDeposits: pending(store.db),
  });
  const app = connect();
  const { vault } = await app.register("Disposable demo", descriptor);
  console.log("2. Registered a PQB v1 descriptor from the separate TypeScript KMS.");

  const prepared = await app.prepareDeposit(vault.id, amount, feeRate, [{ txid: fundingTxid, vout: 0 }]);
  assert(BigInt(prepared.fee) > 0n && BigInt(prepared.fee) <= 12_000n);
  const changed = Transaction.fromPSBT(base64.decode(prepared.psbt), { allowUnknownOutputs: true });
  changed.updateOutput(0, { amount: amount - 1n });
  await assert.rejects(signer.signPsbt(destination, base64.encode(changed.toPSBT()), [0]), /KMS refused/);
  console.log("3. KMS rejected a one-sat deposit substitution.");
  const deposit = await app.fund(prepared, { costAccepted: true });
  assert.equal(deposit.submission, "submitted");
  txid = deposit.txid;
  assert((await app.depositStatus(vault.id)).status.confirmed);
  console.log(`4. Signed a simulated ${amount} sat deposit with a ${prepared.fee} sat fee.`);

  const { job } = await app.startSearch({ vaultId: vault.id, destination, feeRate, costAccepted: true });
  withdrawalFee = BigInt(job.manifest.fee);
  assert.equal(withdrawalFee, 3366n);
  store.db.close();
  store = journal(path);
  const resumed = connect();
  const retry = await resumed.startSearch({ vaultId: vault.id, costAccepted: true });
  assert.equal(retry.job.id, job.id);
  assert.equal((await resumed.searchStatus(job.id)).job.id, job.id);
  await assert.rejects(store.authorizations.claim("qsb-intent:mainnet:" + descriptor.scriptHash, "other"), /Conflicting/);
  console.log("5. Reopened SQLite, resumed the same job and refused a conflicting intent.");

  await assert.rejects(resumed.withdraw(job.id, () => false), /PQB (candidate failed CPU|solution failed public) verification/);
  assert.equal(await manager.authorizations.get("qsb-custody:mainnet:" + descriptor.scriptHash + ":digest"), undefined);
  console.log("6. The public SDK rejected the simulated solve before disclosure. No GPU or broadcast.");
  const sequence = 2147483648, lockTime = 500000000;
  const tx = new Transaction({ version: 1, lockTime });
  tx.addInput({ txid, index: 0, sequence });
  tx.addOutputAddress(destination, amount - withdrawalFee);
  await assert.rejects(call({ op: "withdraw", proposal: {
    transaction: Buffer.from(tx.unsignedTx).toString("hex"), sequence, lockTime,
    round0: [0,1,2,3,4,5,6,7], round1: [8,9,10,11,12,13,14,15,16], picks: [0,0,0],
  } }), /KMS refused/);
  assert.equal((await snapshot()).status, "allocated");
  console.log("7. Direct KMS request bypassing the SDK also failed. No disclosure recorded.");
} finally {
  manager.db.close();
  store.db.close();
  rmSync(dir, { recursive: true, force: true });
}
