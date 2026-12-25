// ExternalCustody for a native 2-of-3 PQB v1 vault, on the public SDK interface alone.
import assert from "node:assert/strict";
import { hex } from "@scure/base";
import { Transaction } from "@scure/btc-signer";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import type { AuthorizationStore, ExternalCustody, PqbPolicy, VaultDescriptor, WithdrawalSigningRequest } from "@starknet-innovation/qsb-sdk";
import { call, snapshot } from "./custody.ts";
import { encode, hash, legacySighashAll } from "./kms/format.ts";
import { assemble } from "./witness.ts";
import type { Command, service } from "./kms/service.ts";

type Released = Extract<ReturnType<ReturnType<typeof service>>, { stages: unknown }>;
type Chain = { unspentOutput(txid: string, vout: number): Promise<{ confirmations: number; script: Uint8Array; amount: bigint } | null> };
export type Review = { txid: string; amount: bigint; destination: string; fee: bigint };

export async function quorumDescriptor(): Promise<{ descriptor: VaultDescriptor; policy: PqbPolicy }> {
  const { script, scriptHash, points, cosigners: [a, b, c] } = await snapshot();
  const policy: PqbPolicy = { kind: "native", keys: [a, b, c] };
  const table = Array.from({ length: 109 }, (_, j) => {
    const pos = 2 * (script.length / 2 - 4696 + 297 + 31 * j);
    return script.slice(pos, pos + 18);
  });
  const stages = points.map((variants, stage) => ({ menu: {
    r_inv: secp256k1.Point.Fn.inv(stage ? 129n : 1n).toString(),
    variants: variants.map((row, i) => ({ add_n: i >= 2, odd: i % 2 === 1, points: row.map(p => secp256k1.Point.fromHex(p).toHex(false)) })),
  } }));
  return { policy, descriptor: { config: "PQB", scriptHex: script, scriptHash, publicStateJson: JSON.stringify({
    config: "PQB", version: "v1", policy, full_script_hex: script, round_table: table, stages }) } };
}

export const cosign = (signer: number, proposal: Extract<Command, { op: "cosign" }>["proposal"]) =>
  call<string>({ op: "cosign", signer, proposal });

export async function quorumCustody({ store, chain, approve, signers }: {
  store: AuthorizationStore; chain: Chain; approve: (review: Review) => Promise<boolean>; signers: [number, number];
}) {
  const { descriptor, policy } = await quorumDescriptor();
  const custody: ExternalCustody = {
    async confirmVault(vault) {
      // The KMS rebuilds the script from its seed and co-signer keys on every snapshot.
      const { descriptor: rebuilt } = await quorumDescriptor();
      for (const field of ["scriptHex", "scriptHash", "publicStateJson"] as const)
        assert.equal(vault[field], rebuilt[field], "Different vault descriptor");
    },
    async authorizeWithdrawal(request: WithdrawalSigningRequest) {
      const { vault, transaction, pqbStart, pqbCosign, solved: { manifest } } = request;
      await custody.confirmVault(vault);
      assert(pqbStart && pqbCosign && !manifest.helper);
      assert.deepEqual(pqbCosign.policy, policy);
      const script = hex.decode(descriptor.scriptHex);
      assert.equal(pqbCosign.sighashAll, encode(legacySighashAll(hex.decode(transaction), script)));
      const { txid, value } = manifest.funding;
      assert(await approve({ txid, amount: BigInt(value), destination: manifest.destination, fee: BigInt(manifest.fee) }), "Withdrawal declined");
      const live = await chain.unspentOutput(txid, 0);
      assert(live && live.confirmations > 0 && live.amount === BigInt(value) && encode(live.script) === descriptor.scriptHex);
      const { sequence, locktime: lockTime, round0, round1, picks } = pqbStart;
      const proposal = { transaction, sequence, lockTime, round0, round1, picks };
      await store.claim("qsb-quorum:mainnet:" + descriptor.scriptHash, encode(hash(Buffer.from(JSON.stringify(proposal)))));
      const signatures = [await cosign(signers[0], proposal), await cosign(signers[1], proposal)];
      const released = await call<Released>({ op: "quorum-withdraw", proposal, signatures });
      assert.equal(released.transaction, transaction);
      return assemble(transaction, script, proposal, { ...released,
        stages: released.stages.map(({ z, key }) => ({ z: hex.decode(z), key: hex.decode(key) })) },
        [new Uint8Array(), ...signatures.map(s => hex.decode(s))]);
    },
  };
  return { descriptor, custody };
}

/** The exact unsigned one-input spend, for exercising the quorum without a search. */
export function proposal(txid: string, destination: string, payout: bigint) {
  const sequence = 2147483648, lockTime = 500000000;
  const tx = new Transaction({ version: 1, lockTime });
  tx.addInput({ txid, index: 0, sequence });
  tx.addOutputAddress(destination, payout);
  return { transaction: encode(tx.unsignedTx), sequence, lockTime,
    round0: [0,1,2,3,4,5,6,7], round1: [8,9,10,11,12,13,14,15,16], picks: [0,0,0] };
}
