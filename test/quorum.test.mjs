import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { base64, hex } from "@scure/base";
import { Transaction, Script } from "@scure/btc-signer";
import { derive } from "../kms/derive.ts";
import { encode, hash, legacySighashAll } from "../kms/format.ts";
import { assemble } from "../witness.ts";

// Isolated test process. Puzzle verification is replaced, so these withdrawals are NOT solved and NOT spendable.
const unsolved = (lock, tx, { round0, round1, picks }) => [[], round0, round1].map((row, stage) => {
  let code = lock.script;
  for (const j of [...row].reverse()) {
    const pos = lock.script.length - 4400 + 31 * j;
    code = Buffer.concat([code.subarray(0, pos), code.subarray(pos + 10)]);
  }
  const z = legacySighashAll(tx, code);
  return { z, key: lock.menus[stage][picks[stage]].addRecoveryBit(0).recoverPublicKey(z).toBytes(true) };
});
mock.module("../kms/puzzles.ts", { namedExports: { verifyPuzzles: unsolved } });
const { quorumScript, cosigner } = await import("../kms/cosign.ts");
const { service } = await import("../kms/service.ts");
let dispatch;
const call = async command => JSON.parse(JSON.stringify(dispatch(command)));
mock.module("../custody.ts", { namedExports: { call, snapshot: () => call({ op: "public" }) } });
const { quorumCustody, proposal } = await import("../quorum.ts");

test("2-of-3 script and witness match the qsb-app generator and assembler byte for byte", () => {
  // Hashes from buildLock and assemble at qsb-app 3c65fe9 with this public seed, these keys and selections.
  const lock = derive(Buffer.from(Array.from({ length: 32 }, (_, i) => i)));
  const signers = [1, 2, 3].map(n => cosigner(new Uint8Array(32).fill(n))).sort((a, b) => a.publicKey < b.publicKey ? -1 : 1);
  const keys = signers.map(s => s.publicKey);
  const script = quorumScript(lock.script, keys);
  assert.equal(encode(hash(script)), "bcfe7891e82c556898f0a24c2cd93de8435c96e0ef6a320c82ec2b47d6f4e8e3");
  assert.throws(() => quorumScript(lock.script, [...keys].reverse()));
  assert.throws(() => quorumScript(lock.script, [keys[0], keys[0], keys[1]]));
  const destination = "bc1qxvenxvenxvenxvenxvenxvenxvenxven2ymjt8";
  const input = { ...proposal("11".repeat(32), destination, 196552n),
    round0: [3,10,20,30,40,50,60,108], round1: [0,9,11,21,31,41,51,61,107], picks: [5,7,15] };
  const approved = { txid: "11".repeat(32), deposit: 200000n, fee: 3448n, destination };
  const signatures = [signers[0], signers[2]].map(s => s.sign(script, approved, input));
  const raw = assemble(input.transaction, script, input, {
    stages: unsolved({ ...lock, script }, hex.decode(input.transaction), input),
    round0Preimages: input.round0.map(j => encode(lock.s[j])), round1Preimages: input.round1.map(j => encode(hash(lock.s[j]))),
    menuSignatures: input.picks.map((j, i) => encode(lock.signatures[i][j])),
  }, [new Uint8Array(), ...signatures.map(s => hex.decode(s))]);
  assert.equal(encode(hash(hex.decode(raw))), "2d8b6cfe0d1d54767463fb548a9cfdba07c44a4a0049e272a7ff061a4ea8c5c0");
});

test("quorum custody approves, discloses once and returns the same bytes on retry", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qsb-quorum-"));
  try {
    dispatch = service(join(dir, "vault.db"), true);
    const claims = new Map();
    const store = { async get(k) { return claims.get(k); },
      async claim(k, v) { if (claims.has(k)) assert.equal(claims.get(k), v, "Conflicting claim"); else claims.set(k, v); } };
    let funding, approve = true;
    const chain = { async unspentOutput() { return { confirmations: 1, amount: 200000n, script: hex.decode(funding.script) }; } };
    const { descriptor, custody } = await quorumCustody({ store, chain, signers: [0, 2], approve: async () => approve });
    const pub = dispatch({ op: "public" });
    const source = Transaction.fromRaw(hex.decode(pub.source));
    const tx = new Transaction({ allowUnknownOutputs: true });
    tx.addInput({ txid: source.id, index: 0, sequence: 0xfffffffe, witnessUtxo: { script: source.getOutput(0).script, amount: 300000n } });
    tx.addOutput({ script: hex.decode(descriptor.scriptHex), amount: 200000n });
    tx.addOutputAddress(pub.address, 100000n - 2n * BigInt(descriptor.scriptHex.length / 2 + 121));
    const signed = Transaction.fromPSBT(base64.decode(dispatch({ op: "deposit", psbt: base64.encode(tx.toPSBT()) })), { allowUnknownOutputs: true });
    signed.finalize();
    funding = { txid: signed.id, script: descriptor.scriptHex };

    const request = change => {
      const p = { ...proposal(funding.txid, pub.address, 196552n), ...change };
      return { vault: descriptor, transaction: p.transaction,
        pqbStart: { sequence: p.sequence, locktime: p.lockTime, round0: p.round0, round1: p.round1, picks: p.picks },
        pqbCosign: { policy: JSON.parse(descriptor.publicStateJson).policy,
          sighashAll: encode(legacySighashAll(hex.decode(p.transaction), hex.decode(descriptor.scriptHex))) },
        solved: { manifest: { funding: { txid: funding.txid, vout: 0, value: "200000" }, destination: pub.address, fee: "3448" } } };
    };
    approve = false;
    await assert.rejects(custody.authorizeWithdrawal(request()), /declined/);
    approve = true;
    await assert.rejects(custody.authorizeWithdrawal({ ...request(), pqbCosign: { ...request().pqbCosign, sighashAll: "00".repeat(32) } }));
    assert.equal(dispatch({ op: "public" }).status, "allocated");
    const raw = await custody.authorizeWithdrawal(request());
    assert.equal(dispatch({ op: "public" }).status, "exposed");
    assert.equal(await custody.authorizeWithdrawal(request()), raw);
    const gate = Script.decode(Transaction.fromRaw(hex.decode(raw), { allowUnknownInputs: true }).getInput(0).finalScriptSig).slice(-3);
    assert.equal(gate[0], 0);
    assert(gate.slice(1).every(sig => sig.at(-1) === 1));
    await assert.rejects(custody.authorizeWithdrawal(request({ picks: [0, 0, 1] })), /Conflicting/);
    claims.clear();
    await assert.rejects(custody.authorizeWithdrawal(request({ picks: [0, 0, 1] })), /KMS refused/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
