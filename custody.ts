import { Transaction } from "@scure/btc-signer";
import { hex } from "@scure/base";
import { ledgerCustody, type LedgerApp, type LedgerHost, type Policy } from "@starknet-innovation/qsb-custody";
import { commitmentRoot, disclosureDigest, encode, legacySighashAll, slots, vaultScript } from "./kms/format.ts";
import type { Command, service } from "./kms/service.ts";

// One outstanding request at a time. The KMS accepts only JSON and never imports this client.
type Public = Extract<ReturnType<ReturnType<typeof service>>, { address: string }>;
type Reveal = Extract<ReturnType<ReturnType<typeof service>>, { cosignature: string }>;
let pending = false;
export function call<T>(command: Command): Promise<T> {
  if (pending || !process.send) throw new Error("KMS unavailable");
  pending = true;
  return new Promise((resolve, reject) => {
    process.once("message", (answer: { result: T; error?: string }) => {
      pending = false;
      if (answer.error) reject(new Error(answer.error));
      else resolve(answer.result);
    });
    process.send!(command);
  });
}

export const snapshot = () => call<Public>({ op: "public" });
const host: LedgerHost = {
  commitmentRoot, disclosureDigest, legacySighashAll,
  commitmentsFromScript(script) {
    const cs: Uint8Array[] = [];
    for (const [pos, index] of slots) cs[index] = script.slice(pos, pos + 20);
    if (encode(vaultScript(cs)) !== encode(script)) throw new Error("Wrong v1 script");
    return cs;
  },
};

export async function createVault(policy: Policy) {
  const vault = await snapshot();
  const app: LedgerApp = {
    async getVault() {
      const current = await snapshot();
      return { root: hex.decode(current.root), scriptHash: hex.decode(current.scriptHash),
        status: current.status, funded: current.funded };
    },
    getScript: async () => hex.decode(vault.script),
    // This demo KMS exposes the public points together with the script.
    authorizeMenuPoints: async () => {},
    getMenuR: async (_, stage) => stage ? 129n : 1n,
    getMenuPoints: async (_, stage, variant) => vault.points[stage][variant].map(p => hex.decode(p)),
    async withdraw(_, input) {
      const { round0, round1, picks, sequence, lockTime } = input;
      const prev = Transaction.fromRaw(input.prevTx, { allowUnknownOutputs: true });
      const tx = new Transaction({ version: input.version, lockTime });
      tx.addInput({ txid: prev.id, index: input.vout, sequence });
      for (const output of input.outputs) tx.addOutput(output);
      const result = await call<Reveal>({ op: "withdraw", proposal: {
        transaction: encode(tx.unsignedTx), round0, round1, picks, sequence, lockTime,
      } });
      const decode = (x: string) => hex.decode(x);
      return {
        transaction: decode(result.transaction), digest: decode(result.digest),
        round0Preimages: result.round0Preimages.map(decode), round1Preimages: result.round1Preimages.map(decode),
        menuSignatures: result.menuSignatures.map(decode), Q: decode(result.Q), cosignature: decode(result.cosignature),
      };
    },
  };
  return ledgerCustody(policy, app, host, 0);
}
