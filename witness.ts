import assert from "node:assert/strict";
import { hex } from "@scure/base";
import { Script, Transaction } from "@scure/btc-signer";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import type { PqbDisclosure, PqbRequestInfo } from "@starknetfoundation/krusty-kms-wasm";
import type { WithdrawalSigningRequest } from "@starknet-innovation/qsb-sdk";

function recover(signature: string, digest: string, variant = 0, encoding = 0) {
  const sig = secp256k1.Signature.fromBytes(hex.decode(signature.slice(0, -2)), "der");
  const point = sig.addRecoveryBit(variant).recoverPublicKey(hex.decode(digest));
  assert([0, 1, 2].includes(encoding));
  const key = point.toBytes(encoding === 0);
  if (encoding === 2) key[0] = 6 | (key[64] & 1);
  return key;
}

type WitnessInput = {
  transaction: string;
  publicStateJson: string;
  solution: WithdrawalSigningRequest["solved"]["solution"];
};

export function witness(input: WitnessInput, info: PqbRequestInfo, disclosure: PqbDisclosure, pub: string) {
  const { solution, transaction, publicStateJson } = input;
  const hits = solution.pqb!;
  const { round_table }: { round_table: string[] } = JSON.parse(publicStateJson);
  const picks: number[] = [];
  const keys = [hits.pinning, hits.round0!, hits.round1!].map((hit, stage) => {
    const [pick, variant, encoding] = hit.split(" ").slice(-4).map(Number);
    picks.push(pick);
    return recover(disclosure.menus[stage], info.stageSighashes[stage], variant, encoding);
  });
  const rows = [solution.round1, solution.round2];
  const roundKeys = rows.flatMap((row, i) => [
    keys[i + 1], ...row.map(slot => recover(round_table[slot], info.stageSighashes[i + 1])),
  ]);
  // Each earlier selection removes a commitment and its dummy signature.
  // The second pass also has the first pass's 16 remaining menu stack items.
  const used: number[] = [];
  const depths = rows.flatMap((row, i) => row.map((slot, j) => {
    const removedAbove = used.filter(previous => previous > slot).length * 2;
    used.push(slot);
    return 19 + 16 * i + j + 3 * (108 - slot) - removedAbove;
  }));
  const preimages = [...disclosure.round0, ...disclosure.round1].reverse().map(x => hex.decode(x));
  const [pin, first, second] = disclosure.menus.map(x => hex.decode(x));
  const script = Script.encode([
    ...roundKeys, ...preimages, ...depths.reverse(),
    first, 24 - picks[1], second, 25 - picks[2], 11 - picks[0], pin,
    keys[0], hex.decode(disclosure.cosignature), hex.decode(pub),
  ]);
  const tx = Transaction.fromRaw(hex.decode(transaction), { allowUnknownInputs: true });
  tx.updateInput(0, { finalScriptSig: script }, true);
  return hex.encode(tx.toBytes(true, false));
}
