// v1 only. Test all allowed public-key encodings without trusting a solver's labels.
import { check, hash, strictDer, legacySighashAll, type Selection } from "./format.ts";
import type { derive } from "./derive.ts";

// The pinned v1 template uses an empty key and ignores all three DER check results.

export function verifyPuzzles(lock: ReturnType<typeof derive>, tx: Uint8Array, selection: Selection) {
  for (const [stage, row] of [[], selection.round0, selection.round1].entries()) {
    // v1's fixed template places each 10-byte dummy signature push just before C[j].
    let code = lock.script;
    for (const j of [...row].reverse()) {
      const pos = 296 + 31 * j;
      check(code[pos] === 9);
      code = Buffer.concat([code.subarray(0, pos), code.subarray(pos + 10)]);
    }
    const z = legacySighashAll(tx, code);
    const sig = lock.menus[stage][selection.picks[stage]];
    const solved = Array.from({ length: stage ? 4 : 2 }, (_, i) => i).some(i => {
      const key = sig.addRecoveryBit(i).recoverPublicKey(z);
      if (strictDer(hash(key.toBytes(true)))) return true;
      if (stage === 2) return false;
      const full = key.toBytes(false);
      if (strictDer(hash(full))) return true;
      full[0] = 6 | (full[64] & 1);
      return strictDer(hash(full));
    });
    if (!solved) throw new Error("Unsolved PQB stage");
  }
}
