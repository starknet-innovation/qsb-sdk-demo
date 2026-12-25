// Existing Bitcoin wallet capabilities and a fixed, independently configured demo policy.
import { randomBytes } from "node:crypto";
import { base64 } from "@scure/base";
import { Transaction, p2wpkh, Script, RawWitness } from "@scure/btc-signer";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { check, encode, hash } from "./format.ts";

export function bitcoin() {
  const key = secp256k1.utils.randomSecretKey();
  const pub = secp256k1.getPublicKey(key);
  const { address, script } = p2wpkh(pub);
  const source = new Transaction();
  source.addInput({ txid: randomBytes(32), index: 0 });
  source.addOutputAddress(address, 300000n);
  return {
    identity: { address, publicKey: encode(pub), source: encode(source.unsignedTx) },
    login(id: string, expiry: string) {
      check(typeof id === "string" && /^[0-9a-f-]{36}$/.test(id));
      const time = Date.parse(expiry);
      check(time > Date.now() && time <= Date.now() + 300000 && new Date(time).toISOString() === expiry);
      const message = ["QSB Vault sign-in", "Origin: http://127.0.0.1:8787", "Address: " + address,
        "Network: bitcoin-mainnet", "Nonce: " + id, "Expires: " + expiry,
        "This signature authorizes this session only. It does not authorize a Bitcoin transaction."].join("\n");
      // BIP-322 simple, unprefixed witness for the service's bip322-js verifier.
      const tag = hash(Buffer.from("BIP0322-signed-message"));
      const digest = hash(Buffer.concat([tag, tag, Buffer.from(message)]));
      const opts = { version: 0, allowUnknownVersion: true, allowUnknownOutputs: true };
      const spend = new Transaction(opts);
      spend.addOutput({ script, amount: 0n });
      spend.addInput({ txid: new Uint8Array(32), index: 0xffffffff, sequence: 0,
        finalScriptSig: Script.encode([0, digest]) });
      const sign = new Transaction(opts);
      sign.addInput({ txid: spend.id, index: 0, sequence: 0, witnessUtxo: { script, amount: 0n } });
      sign.addOutput({ script: Script.encode(["RETURN"]), amount: 0n });
      check(sign.signIdx(key, 0));
      sign.finalize();
      return base64.encode(RawWitness.encode(sign.getInput(0).finalScriptWitness!));
    },
    signDeposit(psbt: string, vault: Uint8Array) {
      check(typeof psbt === "string" && psbt.length < 50000);
      const tx = Transaction.fromPSBT(base64.decode(psbt), { allowUnknownOutputs: true });
      check(tx.version === 2 && tx.inputsLength === 1 && tx.outputsLength === 2 && tx.lockTime === 0);
      const input = tx.getInput(0);
      check(encode(input.txid!) === source.id && input.index === 0 && input.sequence === 0xfffffffe);
      check((input.sighashType ?? 1) === 1 && !input.finalScriptSig && !input.finalScriptWitness);
      check(input.witnessUtxo?.amount === 300000n && encode(input.witnessUtxo.script) === encode(script));
      const funding = tx.getOutput(0), change = tx.getOutput(1);
      check(funding.amount === 200000n && encode(funding.script!) === encode(vault));
      check(encode(change.script!) === encode(script) && change.amount === 100000n - 2n * BigInt(vault.length + 121));
      check(tx.signIdx(key, 0));
      const signed = base64.encode(tx.toPSBT());
      tx.finalize();
      return { signed, txid: tx.id };
    },
  };
}
