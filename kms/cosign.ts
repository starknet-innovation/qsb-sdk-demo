// Native 2-of-3 gate for a PQB v1 vault. It replaces only the ECDSA check at the start of the script.
import { secp256k1 as ec } from "@noble/curves/secp256k1.js";
import { check, encode, legacySighashAll } from "./format.ts";
import { approvedSpend, type Approval, type Proposal } from "./authorize.ts";

const gateLength = 29; // DEPTH 62 EQUALVERIFY DUP HASH160 <20 bytes> EQUALVERIFY CHECKSIGVERIFY
export function quorumScript(script: Uint8Array, keys: string[]) {
  check(keys.length === 3 && new Set(keys.map(k => k.slice(2))).size === 3 && keys.join() === [...keys].sort().join());
  const pushes = keys.map(k => {
    check(/^0[23][0-9a-f]{64}$/.test(k) && ec.utils.isValidPublicKey(Buffer.from(k, "hex")));
    return Buffer.concat([Buffer.of(33), Buffer.from(k, "hex")]);
  });
  // DEPTH 63 EQUALVERIFY 2 <key> <key> <key> 3 CHECKMULTISIGVERIFY
  return Buffer.concat([Buffer.from([0x74, 1, 63, 0x88, 0x52]), ...pushes, Buffer.from([0x53, 0xaf]), script.subarray(gateLength)]);
}

/** One approver. In production each runs on its own device, with its own key and its own approval record. */
export function cosigner(key = ec.utils.randomSecretKey()) {
  return {
    publicKey: encode(ec.getPublicKey(key)),
    sign(script: Uint8Array, approved: Omit<Approval, "claim">, input: Proposal) {
      const digest = legacySighashAll(approvedSpend(approved, input), script);
      return encode(Buffer.concat([ec.sign(digest, key, { prehash: false, lowS: true, format: "der" }), Buffer.of(1)]));
    },
  };
}

/** Bitcoin checks two signatures in script key order, each by a different key. */
export function checkQuorum(keys: string[], digest: Uint8Array, signatures: string[]) {
  check(Array.isArray(signatures) && signatures.length === 2);
  let i = 0;
  for (const signature of signatures) {
    const sig = Buffer.from(signature, "hex");
    check(sig.at(-1) === 1);
    while (i < 3 && !ec.verify(sig.subarray(0, -1), digest, Buffer.from(keys[i], "hex"),
      { prehash: false, format: "der", lowS: true })) i++;
    check(i++ < 3);
  }
}
