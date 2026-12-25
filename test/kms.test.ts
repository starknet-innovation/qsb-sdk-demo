import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { Transaction, p2wpkh, Script } from "@scure/btc-signer";
import { authorize } from "../kms/authorize.ts";
import { derive, vaultSeed } from "../kms/derive.ts";
import { commitmentRoot, encode, disclosureDigest, hash, vaultScript } from "../kms/format.ts";
import { allocate, record } from "../kms/record.ts";
import { service } from "../kms/service.ts";

const vectors = JSON.parse(readFileSync(new URL("./ledger-vectors.json", import.meta.url), "utf8"));
const lock = derive(Buffer.from(vectors.seed, "hex"));
const v = vectors.disclosure;
const selection = { round0: v.round0, round1: v.round1, picks: v.menu_picks };

test("Ledger vectors match from child entropy through script and disclosure binding", () => {
  assert.equal(encode(vaultSeed(Buffer.from(vectors.bip85.child_entropy, "hex"))), vectors.bip85.vault_seeds.main);
  assert.equal(encode(commitmentRoot(lock.commitments)), vectors.root);
  assert.equal(encode(hash(lock.script)), "7543fe1034af70cca89e7c824d729a217c859816b237bc86af73b1c3fdc3d9fb");
  assert.equal(encode(lock.Q), vectors.cosign.public_key);
  for (const { j, round0, round1 } of vectors.hors) {
    assert.equal(encode(lock.s[j]), round0);
    assert.equal(encode(hash(lock.s[j])), round1);
  }
  for (const { stage, first, last } of vectors.menus) {
    assert.equal(encode(lock.signatures[stage][0]), first.signature);
    assert.equal(encode(lock.signatures[stage].at(-1)!), last.signature);
  }
  assert.equal(encode(disclosureDigest(selection, hash(Buffer.from(v.transaction, "hex")))), v.digest);
});

test("pinned script uses DER-only tails and the expected dummy push positions", () => {
  const ops = Script.decode(lock.script);
  const tails = ops.flatMap((op, i) => op === "CHECKSIG" ? [[ops[i-2], ops[i-1], ops[i+1] === "DROP"]] : []);
  assert.deepEqual(tails, [["SHA256", 0, false], ["SHA256", 0, true], ["SHA256", 0, true]]);
  for (let j = 0; j < 109; j++) {
    const pos = 296 + 31 * j;
    assert.equal(lock.script[pos], 9);
    assert.deepEqual(lock.script.subarray(pos + 11, pos + 31), lock.commitments[j]);
  }
});

test("v1 rejects DER-like commitments and malformed or overlapping selections", () => {
  const cs = lock.commitments.slice();
  cs[0] = Buffer.from("3011020101020c" + "01".repeat(12) + "01", "hex");
  assert.throws(() => vaultScript(cs));
  for (const change of [{ picks: [12,0,0] }, { picks: [0,-1,0] }, { picks: [0,0,1.5] },
    { round0: [1,0,2,3,4,5,6,7] }, { round0: [0,1,2,3,4,5,6,100] }, { round1: [] }])
    assert.throws(() => disclosureDigest({ ...selection, ...change }, new Uint8Array(32)));
});

test("direct calls check exact spend, then independently reject unsolved puzzles", () => {
  const destination = p2wpkh(lock.Q).address, txid = "11".repeat(32);
  const approved = { txid, deposit: 200000n, fee: 3366n, destination, claim: () => assert.fail() };
  const tx = new Transaction({ version: 1, lockTime: 500000000 });
  tx.addInput({ txid, index: 0, sequence: 2147483648 });
  tx.addOutputAddress(destination, approved.deposit - approved.fee);
  const input = { ...selection, transaction: encode(tx.unsignedTx), sequence: 2147483648, lockTime: 500000000 };
  assert.throws(() => authorize(lock, approved, input), /Unsolved/);
  for (const edit of [{ fee: 3367n }, { txid: "22".repeat(32) }, { deposit: 199999n },
    { destination: p2wpkh(derive(Buffer.alloc(32, 1)).Q).address }])
    assert.throws(() => authorize(lock, { ...approved, ...edit }, input), /KMS refused/);
  assert.throws(() => authorize(lock, approved, { ...input, sequence: 0xffffffff }), /KMS refused/);
});

test("separate connections and restart preserve a single funded outpoint and disclosure", () => {
  const dir = mkdtempSync(join(tmpdir(), "qsb-test-"));
  const file = join(dir, "record.db");
  const a = new DatabaseSync(file), b = new DatabaseSync(file);
  try {
    assert.throws(() => record(a, "vault"));
    allocate(a, "vault");
    const first = record(a, "vault"), other = record(b, "vault");
    assert.throws(() => first.claim("tx", "A"));
    first.fund("tx");
    assert.throws(() => other.fund("replacement"));
    first.claim("tx", "A");
    assert.throws(() => other.claim("tx", "B"));
    a.close();
    b.close();
    const reopened = new DatabaseSync(file);
    try {
      const current = record(reopened, "vault");
      current.claim("tx", "A");
      assert.throws(() => current.claim("tx", "B"));
      assert.throws(() => record(reopened, "unknown"));
    } finally { reopened.close(); }
  } finally {
    if (a.isOpen) a.close();
    if (b.isOpen) b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("KMS exposes only public fields and refuses withdrawal without funding", () => {
  const dir = mkdtempSync(join(tmpdir(), "qsb-service-"));
  try {
    const dispatch = service(join(dir, "vault.db"));
    assert.deepEqual(Object.keys(dispatch({ op: "public" })).sort(),
      ["address","cosigners","funded","points","publicKey","root","script","scriptHash","source","status"]);
    assert.throws(() => dispatch({ op: "withdraw", proposal: {} as never }));
    assert.throws(() => dispatch({ op: "export" } as never));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
