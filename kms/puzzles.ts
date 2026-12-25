// v1 only. Test all allowed public-key encodings without trusting a solver's labels.
import { check, hash, strictDer, legacySighashAll, type Selection } from "./format.ts";
import type { derive } from "./derive.ts";

// The pinned v1 template uses an empty key and ignores all three DER check results.

type Puzzles = Pick<ReturnType<typeof derive>, "script" | "menus">;
// Returns the digest and the solving public key of each stage, all public once the spend is broadcast.
export function verifyPuzzles(lock: Puzzles, tx: Uint8Array, selection: Selection) {
  // An external signing gate only lengthens the prefix, so slots are measured from the v1 length.
  const table = 296 + lock.script.length - 4696;
  return [[], selection.round0, selection.round1].map((row, stage) => {
    // v1's fixed template places each 10-byte dummy signature push just before C[j].
    let code = lock.script;
    for (const j of [...row].reverse()) {
      const pos = table + 31 * j;
      check(code[pos] === 9);
      code = Buffer.concat([code.subarray(0, pos), code.subarray(pos + 10)]);
    }
    const z = legacySighashAll(tx, code);
    const sig = lock.menus[stage][selection.picks[stage]];
    for (let i = 0; i < (stage ? 4 : 2); i++) {
      const point = sig.addRecoveryBit(i).recoverPublicKey(z);
      const full = point.toBytes(false), hybrid = point.toBytes(false);
      hybrid[0] = 6 | (hybrid[64] & 1);
      const key = [point.toBytes(true), ...(stage === 2 ? [] : [full, hybrid])].find(k => strictDer(hash(k)));
      if (key) return { z, key };
    }
    throw new Error("Unsolved PQB stage");
  });
}
