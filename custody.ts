import { readFileSync } from "node:fs";
import { hex } from "@scure/base";
import { generateMnemonic, initSync, WasmPqbVault } from "@starknetfoundation/krusty-kms-wasm";
import { krustyCustody, type Policy } from "@starknet-innovation/qsb-custody";

const url = new URL("krusty_kms_wasm_bg.wasm", import.meta.resolve("@starknetfoundation/krusty-kms-wasm"));
initSync({ module: readFileSync(url) });

export async function createVault(policy: Omit<Policy, "confirmRecovery">) {
  const words = generateMnemonic(24);
  const derive = (phrase: string) => WasmPqbVault.fromMnemonic(phrase, 0, "main");
  const original = derive(words);
  const { scriptSha256 } = original.publicMaterial();
  original.free();
  const id = "backup:" + scriptSha256;

  // Disposable simulation only. This encryption key dies with the process.
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const algorithm = { name: "AES-GCM", iv: crypto.getRandomValues(new Uint8Array(12)) };
  const sealed = await crypto.subtle.encrypt(algorithm, key, new TextEncoder().encode(words));
  await policy.store.claim(id, JSON.stringify({ iv: hex.encode(algorithm.iv), data: hex.encode(new Uint8Array(sealed)) }));

  return krustyCustody({
    ...policy,
    confirmRecovery: async restored => restored.scriptHash === scriptSha256,
  }, async () => {
    const { iv, data } = JSON.parse((await policy.store.get(id))!);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: Uint8Array.from(hex.decode(iv)) }, key, Uint8Array.from(hex.decode(data)));
    return derive(new TextDecoder().decode(plain));
  });
}
