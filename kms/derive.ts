// Adapted from app-qsb clients/js/test/reference.ts (Apache-2.0), v1 mainnet only.
import { createHash, createHmac } from "node:crypto";
import { secp256k1 as ec } from "@noble/curves/secp256k1.js";
import { check, encode, hash, vaultScript } from "./format.ts";

const int = (bytes: Uint8Array) => BigInt("0x" + encode(bytes));
export function vaultSeed(childEntropy: Uint8Array) {
  check(childEntropy.length === 32);
  return createHmac("sha256", childEntropy).update("pqb/vault-seed|hybrid|PQB|v1|real|main").digest();
}

export function derive(seed: Uint8Array) {
  check(seed.length === 32);
  const secret = (label: string) => hash(Buffer.concat([Buffer.from("pqb/v1|"), seed, Buffer.from("|" + label)]));
  const s = Array.from({ length: 109 }, (_, j) => secret("r2g4-hors-" + j).subarray(0, 20));
  const menus = ["pin", "round0", "round1"].map((stage, i) => {
    const inner = secret("r5close-indep-menu-" + stage);
    return Array.from({ length: i ? 16 : 12 }, (_, j) => {
      const scalar = (int(hash(Buffer.concat([inner, Buffer.from("|" + j)]))) >> 6n) | (1n << 250n);
      return new ec.Signature(i ? 129n : 1n, scalar);
    });
  });
  const signatures = menus.map(row => row.map(sig => Buffer.concat([sig.toBytes("der"), Buffer.of(1)])));
  const d = ec.Point.Fn.toBytes(int(secret("cosig-key")) % (ec.Point.Fn.ORDER - 1n) + 1n);
  const Q = ec.getPublicKey(d);
  const hash160 = (x: Uint8Array) => createHash("ripemd160").update(hash(x)).digest();
  const commitments = [...s.map(hash160), ...signatures.flat().map(g => createHash("sha1").update(g).digest()), hash160(Q)];
  const script = vaultScript(commitments);
  const points = () => menus.map((row, i) => Array.from({ length: i ? 4 : 2 }, (_, variant) =>
    row.map(sig => sig.addRecoveryBit(variant).recoverPublicKey(new Uint8Array(32)).toHex(true))));
  return { s, menus, signatures, Q, d, commitments, script, points };
}
