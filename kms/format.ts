// Adapted from app-qsb clients/js/src/pqb.ts (Apache-2.0). Single input, one output.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { CompactSize } from "@scure/btc-signer";

export const hash = (data: Uint8Array) => createHash("sha256").update(data).digest();
export const encode = (data: Uint8Array) => Buffer.from(data).toString("hex");
export function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("KMS refused");
}
const template = readFileSync(new URL("./template.bin", import.meta.url));
check(encode(hash(template)) === "f298beb86ad45a0c210e52a93bd1cf45d145899af88d8909f06840a60024d99b");
const layout = [[6, 0, 1, 153], [34, 21, 12, 109], [306, 31, 109, 0], [3675, 21, 16, 121], [4175, 21, 16, 137]];
export const slots = layout.flatMap(([offset, stride, count, first]) =>
  Array.from({ length: count }, (_, i) => [offset + 1 + i * stride, first + i]));

// BIP66, adapted from app-qsb clients/js/src/pqb.ts (Apache-2.0), including the final hash type byte.
export function strictDer(d: Uint8Array) {
  if (d[0] !== 0x30 || d[1] !== d.length - 3) return false;
  const r = d[3], s = d[5 + r];
  if (r + s + 7 !== d.length || !r || !s || d[2] !== 2 || d[4 + r] !== 2) return false;
  const positive = (i: number, n: number) => !(d[i] & 128) && (n === 1 || d[i] !== 0 || !!(d[i + 1] & 128));
  return positive(4, r) && positive(6 + r, s);
}

export function vaultScript(commitments: Uint8Array[]) {
  check(commitments.length === 154 && commitments.every(c => c.length === 20 && !strictDer(c)));
  const script = Buffer.from(template);
  for (const [pos, index] of slots) script.set(commitments[index], pos);
  return script;
}
export function commitmentRoot(cs: Uint8Array[]) {
  return hash(Buffer.concat([Buffer.from("PQB-v1/root"), ...cs]));
}

export type Selection = { round0: number[]; round1: number[]; picks: number[] };
export function disclosureDigest({ round0, round1, picks }: Selection, binding: Uint8Array) {
  for (const [row, size] of [[round0, 8], [round1, 9], [picks, 3]] as const) {
    check(Array.isArray(row) && row.length === size);
    for (const [i, n] of row.entries()) {
      check(Number.isInteger(n) && n >= 0 && n < (row === picks ? [12,16,16][i] : 109));
      if (row !== picks && i) check(n > row[i - 1]);
    }
  }
  check(!round0.some(n => round1.includes(n)));
  return hash(Buffer.concat([Buffer.from("PQB-v1/reveal"), Buffer.from([...round0, ...round1, ...picks]), binding]));
}

// T has a single legacy input with an empty script. Replace it with scriptCode.
export function legacySighashAll(tx: Uint8Array, code: Uint8Array) {
  check(tx[4] === 1 && tx[41] === 0);
  return hash(hash(Buffer.concat([tx.slice(0, 41), CompactSize.encode(BigInt(code.length)), code,
    tx.slice(42), Buffer.from([1, 0, 0, 0])])));
}
