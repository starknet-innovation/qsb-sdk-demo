import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { wallet } from "./wallet.js";
import { depositSigner } from "./signer.js";
import { call, snapshot } from "./custody.js";
import { login, origin } from "./credentials.js";
import { journal } from "./journal.js";
import { pending } from "./pending.js";
import { simulator } from "./simulator.js";
import { cosign, proposal, quorumCustody } from "./quorum.js";

globalThis.fetch = async () => { throw new Error("Network disabled"); };
const dir = mkdtempSync(join(tmpdir(), "qsb-2of3-"));
const store = journal(join(dir, "wallet.db"));
try {
  const { address: destination, publicKey, source, cosigners } = await snapshot();
  const amount = 200_000n, feeRate = "2";
  const { transport, fundingTxid, chain } = simulator(destination, source);
  const credentials = await login(transport, destination);
  let txid: string | undefined, asked = 0;
  const { descriptor, custody } = await quorumCustody({
    store: store.authorizations, chain, signers: [0, 2],
    approve: async review => { asked++; return review.txid === txid && review.amount === amount && review.destination === destination && review.fee === 3448n; },
  });
  const app = wallet({
    baseUrl: origin, fetch: transport, signer: depositSigner(destination, publicKey), credentials, custody,
    authorizations: store.authorizations, pendingDeposits: pending(store.db),
  });
  const { vault } = await app.register("Disposable 2-of-3 demo", descriptor);
  assert(await store.authorizations.get("qsb-policy:mainnet:" + vault.scriptHash));
  console.log(`2-of-3 1. Registered a PQB v1 vault that needs two of ${cosigners.length} co-signers. The SDK pinned its policy.`);

  const prepared = await app.prepareDeposit(vault.id, amount, feeRate, [{ txid: fundingTxid, vout: 0 }]);
  txid = (await app.fund(prepared, { costAccepted: true })).txid;
  console.log(`2-of-3 2. Signed a simulated ${amount} sat deposit.`);

  const spend = proposal(txid, destination, amount - 3448n);
  const withdraw = (signatures: string[]) => call({ op: "quorum-withdraw", proposal: spend, signatures });
  await assert.rejects(cosign(1, proposal(txid, destination, amount - 3449n)), /KMS refused/);
  const [first, second, third] = [await cosign(0, spend), await cosign(1, spend), await cosign(2, spend)];
  for (const signatures of [[first], [first, first], [third, first], [first, second, third]])
    await assert.rejects(withdraw(signatures), /KMS refused/);
  console.log("2-of-3 3. A co-signer refused a changed payout. The KMS refused one, repeated, misordered and extra signatures.");
  await assert.rejects(withdraw([first, third]), /KMS refused/);
  assert.equal((await snapshot()).status, "allocated");
  console.log("2-of-3 4. Two valid signatures alone release nothing: the PQB solution is still missing.");

  const { job } = await app.startSearch({ vaultId: vault.id, destination, feeRate, costAccepted: true });
  assert.equal(job.manifest.fee, "3448");
  await assert.rejects(app.withdraw(job.id, () => false), /PQB (candidate failed CPU|solution failed public) verification/);
  assert.equal(asked, 0);
  console.log("2-of-3 5. The SDK rejected the simulated solution before asking any co-signer. A solved 2-of-3 withdrawal has not been recorded yet.");
} finally {
  store.db.close();
  rmSync(dir, { recursive: true, force: true });
}
