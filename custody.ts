import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hex } from "@scure/base";
import { Transaction, OutScript, Address } from "@scure/btc-signer";
import { generateMnemonic, initSync, WasmPqbVault } from "@starknetfoundation/krusty-kms-wasm";
import { publicRuntime, type AuthorizationStore, type ExternalCustody, type VaultDescriptor } from "@starknet-innovation/qsb-sdk";
import { descriptor } from "./descriptor.js";
import { witness } from "./witness.js";

const url = new URL("krusty_kms_wasm_bg.wasm", import.meta.resolve("@starknetfoundation/krusty-kms-wasm"));
initSync({ module: readFileSync(url) });

type Approval = { txid: string; amount: bigint; destination: string; fee: bigint };

export async function createVault(store: AuthorizationStore, approve: () => Approval) {
  const words = generateMnemonic(24);
  const derive = (phrase: string) => WasmPqbVault.fromMnemonic(phrase, 0, "main");
  const original = derive(words);
  const fields = descriptor(original.publicMaterial());
  original.free();
  const id = "manager:" + fields.scriptHash;
  // Disposable simulation only. This encryption key dies with the process.
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const algorithm = { name: "AES-GCM", iv: crypto.getRandomValues(new Uint8Array(12)) };
  const sealed = await crypto.subtle.encrypt(algorithm, key, new TextEncoder().encode(words));
  await store.claim(id, JSON.stringify({ iv: hex.encode(algorithm.iv), data: hex.encode(new Uint8Array(sealed)) }));

  async function restore<T>(vault: VaultDescriptor, use: (owner: WasmPqbVault) => Promise<T>) {
    const { iv, data } = JSON.parse((await store.get(id))!);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: Uint8Array.from(hex.decode(iv)) }, key, Uint8Array.from(hex.decode(data)));
    const owner = derive(new TextDecoder().decode(plain));
    try {
      const { config, scriptHex, scriptHash, publicStateJson } = vault;
      assert.deepEqual(descriptor(owner.publicMaterial()), { config, scriptHex, scriptHash, publicStateJson });
      return await use(owner);
    } finally {
      owner.free();
    }
  }

  const custody: ExternalCustody = {
    confirmVault: vault => restore(vault, async () => {}),
    authorizeWithdrawal: request => restore(request.vault, async owner => {
      const { vault, solved, transaction, fundingPreviousTxHex } = request;
      const { manifest: m, solution } = solved;
      const expected = approve();
      assert.equal(m.helper, undefined);
      assert.equal(m.vaultId, vault.id);
      assert.equal(m.destination, expected.destination);
      assert.equal(m.outputScript, hex.encode(OutScript.encode(Address().decode(expected.destination)!)));
      assert.equal(BigInt(m.fee), expected.fee);
      assert.equal(BigInt(m.outputValue), expected.amount - expected.fee);
      const prev = Transaction.fromRaw(hex.decode(fundingPreviousTxHex), { allowUnknownOutputs: true });
      assert.equal(prev.id, expected.txid);
      assert.deepEqual(m.funding, { txid: prev.id, vout: 0, value: String(expected.amount) });
      assert.equal(prev.getOutput(0).amount, expected.amount);
      assert.equal(hex.encode(prev.getOutput(0).script!), fields.scriptHex);
      const runtime = publicRuntime();
      const plan = await runtime.prepare(vault, m, solution);
      assert.equal(plan.transaction, transaction);
      const hits = solution.pqb!;
      const picks = [hits.pinning, hits.round0!, hits.round1!].map(hit => Number(hit.split(" ").at(-4)));
      const handle = owner.prepareDisclosure(transaction, 0, fields.scriptHash, plan.selection[0], plan.selection[1], picks);
      try {
        const info = handle.info();
        await store.claim(id + ":intent", JSON.stringify(m));
        await store.claim(id + ":digest", info.digest);
        const saved = await store.get(id + ":raw");
        const input = { transaction, publicStateJson: fields.publicStateJson, solution };
        const raw = saved ?? witness(input, info, owner.authorize(handle), owner.publicMaterial().cosigPublicKey);
        await runtime.verify(vault, m, solution, raw);
        await store.claim(id + ":raw", raw);
        return raw;
      } finally {
        handle.free();
      }
    }),
  };
  return { descriptor: fields, custody };
}
