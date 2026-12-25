// Replays a confirmed mainnet withdrawal offline. The solution and witness are the ones Bitcoin accepted.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Script, Transaction } from "@scure/btc-signer";
import { hex } from "@scure/base";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { publicRuntime } from "@starknet-innovation/qsb-sdk";
import { encode, hash, slots, vaultScript } from "./kms/format.ts";
import { verifyPuzzles } from "./kms/puzzles.ts";
import { assemble } from "./witness.ts";

globalThis.fetch = async () => { throw new Error("Network disabled"); };
const { deposit, withdrawal } = JSON.parse(readFileSync(new URL("./fixtures/mainnet-withdrawal.json", import.meta.url), "utf8"));
const read = (raw: string) => Transaction.fromRaw(hex.decode(raw), { allowUnknownInputs: true, allowUnknownOutputs: true });
const funding = read(deposit.hex), spend = read(withdrawal.hex);
assert.equal(funding.id, deposit.txid);
assert.equal(spend.id, withdrawal.txid);
const input = spend.getInput(0), paid = funding.getOutput(0), payout = spend.getOutput(0);
assert.equal(encode(input.txid!), funding.id);
assert.equal(input.index, 0);
const script = paid.script!;
const commitments: Uint8Array[] = [];
for (const [pos, index] of slots) commitments[index] = script.slice(pos, pos + 20);
assert.equal(encode(vaultScript(commitments)), encode(script));
console.log(`Mainnet replay 1. Both recorded transactions match their txids, and the deposit pays a PQB v1 vault ${paid.amount} sat.`);

// Read the solution back from the witness: each released value hashes to one commitment in the script.
const pushes = Script.decode(input.finalScriptSig!).filter((op): op is Uint8Array => op instanceof Uint8Array);
const find = (h: string, x: Uint8Array) => {
  const digest = createHash(h).update(x).digest();
  return commitments.findIndex(c => digest.equals(c));
};
const released = (size: number, match: (x: Uint8Array) => number) => pushes
  .filter(x => x.length === size).map(x => ({ x, slot: match(x) })).filter(({ slot }) => slot >= 0 && slot < 109)
  .sort((a, b) => a.slot - b.slot);
const first = released(20, x => find("ripemd160", hash(x))), second = released(32, x => find("ripemd160", x));
const menu = pushes.map(x => ({ x, slot: find("sha1", x) })).filter(({ slot }) => slot >= 109 && slot < 153)
  .sort((a, b) => a.slot - b.slot);
assert.deepEqual([first.length, second.length, menu.length], [8, 9, 3]);
const solution = { round0: first.map(p => p.slot), round1: second.map(p => p.slot),
  picks: menu.map((p, i) => p.slot - [109, 121, 137][i]) };
const menus = menu.map(({ x }, i) => {
  const row: ReturnType<typeof secp256k1.Signature.fromBytes>[] = [];
  row[solution.picks[i]] = secp256k1.Signature.fromBytes(x.slice(0, -1), "der");
  return row;
});
const unsigned = read(withdrawal.hex);
unsigned.updateInput(0, { finalScriptSig: new Uint8Array() }, true);
const transaction = encode(unsigned.toBytes(true, false));
const lock = { script: Buffer.from(script), menus };
const stages = verifyPuzzles(lock, hex.decode(transaction), solution);
console.log(`Mainnet replay 2. The KMS puzzle check accepts its real solution: sequence ${input.sequence}, lock time ${spend.lockTime}.`);

const authorized = assemble(transaction, script, solution, { stages,
  round0Preimages: first.map(p => encode(p.x)), round1Preimages: second.map(p => encode(p.x)),
  menuSignatures: menu.map(p => encode(p.x)) }, pushes.slice(-2));
assert.equal(authorized, withdrawal.hex);
console.log(`Mainnet replay 3. Rebuilt the ${input.finalScriptSig!.length}-byte vault authorization byte for byte.`);

// For PQB the SDK verifier reads only the script and the raw transaction.
const verify = (raw: string) => publicRuntime().verify({ config: "PQB", scriptHex: encode(script) } as never, {} as never, {} as never, raw);
await verify(authorized);
const changed = read(authorized);
changed.updateOutput(0, { amount: payout.amount! - 1n }, true);
await assert.rejects(verify(encode(changed.toBytes(true, false))), /Invalid PQB signature/);
unsigned.updateOutput(0, { amount: payout.amount! - 1n }, true);
assert.throws(() => verifyPuzzles(lock, unsigned.toBytes(true, false), solution), /Unsolved/);
console.log("Mainnet replay 4. The SDK accepts the signed withdrawal. Changing the payout by one satoshi breaks both checks.");
console.log(`Withdrawal ${spend.id} paid ${payout.amount} sat after a ${paid.amount! - payout.amount!} sat fee, confirmed in block ${withdrawal.block}. Nothing was broadcast now.`);
