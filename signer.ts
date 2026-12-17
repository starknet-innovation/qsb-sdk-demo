import type { Signer } from "@starknet-innovation/qsb-sdk";
import { call } from "./custody.js";

export function depositSigner(address: string, publicKey: string): Signer {
  return {
    loopbackOnly: true, address, publicKey,
    async signPsbt(requested, psbt, inputs) {
      if (requested !== address || inputs.length !== 1 || inputs[0] !== 0) throw new Error("Wrong input");
      return call<string>({ op: "deposit", psbt });
    },
  };
}
