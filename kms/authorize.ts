import { Transaction } from "@scure/btc-signer";
import { secp256k1 as ec } from "@noble/curves/secp256k1.js";
import { check, disclosureDigest, encode, hash, legacySighashAll, type Selection } from "./format.ts";
import { verifyPuzzles } from "./puzzles.ts";
import type { derive } from "./derive.ts";

// Provided by authenticated KMS policy and its own confirmed, unspent deposit record.
// The host cannot create or change this record.
export type Approval = {
  txid: string; deposit: bigint; destination: string; fee: bigint;
  claim: (binding: string) => true;
};
export type Proposal = Selection & { transaction: string; sequence: number; lockTime: number };

export function authorize(lock: ReturnType<typeof derive>, approved: Approval, input: Proposal) {
  const { sequence, lockTime, transaction } = input;
  check(Number.isInteger(sequence) && sequence >= 0x80000000 && sequence <= 0xfffffffd);
  check(Number.isInteger(lockTime) && lockTime >= 500000000 && lockTime < 1700000000);
  const { txid, deposit, destination, fee } = approved;
  check(deposit > fee && fee > 0n && deposit <= 2100000000000000n);
  const tx = new Transaction({ version: 1, lockTime });
  tx.addInput({ txid, index: 0, sequence });
  tx.addOutputAddress(destination, deposit - fee);
  const bytes = tx.unsignedTx;
  check(encode(bytes) === transaction);
  const digest = disclosureDigest(input, hash(bytes));
  verifyPuzzles(lock, bytes, input);
  // Synchronous, crash-durable compare-and-set. No signatures or preimages leave before success.
  check(approved.claim(encode(digest)) === true);
  const signature = ec.sign(legacySighashAll(bytes, lock.script), lock.d, { prehash: false, lowS: true, format: "der" });
  return {
    transaction, digest: encode(digest), Q: encode(lock.Q),
    cosignature: encode(Buffer.concat([signature, Buffer.of(1)])),
    round0Preimages: input.round0.map(j => encode(lock.s[j])),
    round1Preimages: input.round1.map(j => encode(hash(lock.s[j]))),
    menuSignatures: input.picks.map((j, i) => encode(lock.signatures[i][j])),
  };
}
