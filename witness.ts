// Assembles a one-input PQB v1 scriptSig from released material. Everything here becomes public on broadcast.
import { Script, Transaction } from "@scure/btc-signer";
import { hex } from "@scure/base";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import type { Selection } from "./kms/format.ts";

export type Released = {
  stages: { z: Uint8Array; key: Uint8Array }[];
  round0Preimages: string[]; round1Preimages: string[]; menuSignatures: string[];
};

/** `gate` is what the ECDSA check consumes: [signature, key], or [empty, first, second] for 2-of-3. */
export function assemble(transaction: string, script: Uint8Array, { round0, round1, picks }: Selection,
  released: Released, gate: Uint8Array[]) {
  const table = Script.decode(script).filter((op): op is Uint8Array => op instanceof Uint8Array && op.length === 9);
  const { stages } = released, used: number[] = [];
  const keys: Uint8Array[] = [], depths: number[] = [];
  for (const [i, row] of [round0, round1].entries()) {
    const { z, key } = stages[i + 1];
    keys.push(key, ...row.map(slot => secp256k1.Signature.fromBytes(table[slot].slice(0, -1), "der")
      .addRecoveryBit(0).recoverPublicKey(z).toBytes(true)));
    // Stack depth of each selected table entry, less the signatures already removed above it.
    for (const [j, slot] of row.entries()) {
      depths.push(18 + 15 * i + j + 2 * (108 - slot) - used.filter(previous => previous > slot).length);
      used.push(slot);
    }
  }
  const preimages = [...released.round0Preimages, ...released.round1Preimages].reverse().map(x => hex.decode(x));
  const [pin, first, second] = released.menuSignatures.map(x => hex.decode(x));
  const tx = Transaction.fromRaw(hex.decode(transaction), { allowUnknownInputs: true });
  tx.updateInput(0, { finalScriptSig: Script.encode([
    ...keys, ...preimages, ...depths.reverse(),
    first, 24 - picks[1], second, 25 - picks[2], 11 - picks[0], pin, stages[0].key, ...gate,
  ]) }, true);
  return hex.encode(tx.toBytes(true, false));
}
