import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { Transaction } from "@scure/btc-signer";
import { hex } from "@scure/base";
import { Verifier } from "bip322-js";
import type { WithdrawalSigningRequest } from "@starknet-innovation/qsb-sdk";
import { origin } from "./credentials.js";

export function simulator(address: string, value: bigint) {
  const source = new Transaction();
  source.addInput({ txid: randomBytes(32), index: 0 });
  source.addOutputAddress(address, value);
  const id = crypto.randomUUID();
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + 180000).toISOString();
  const message = [
    "QSB Vault sign-in", "Origin: " + origin, "Address: " + address, "Network: bitcoin-mainnet",
    "Nonce: " + id, "Expires: " + expires,
    "This signature authorizes this session only. It does not authorize a Bitcoin transaction.",
  ].join("\n");
  let vault: WithdrawalSigningRequest["vault"] | undefined;
  let previousTxHex: string;
  let solved: WithdrawalSigningRequest["solved"] | undefined;
  const job = () => ({ ...solved, id: solved!.jobId, status: "awaiting_authorization", stage: "verification" });
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, origin);
    const route = url.pathname.slice("/v1".length);
    const body = JSON.parse(String(init?.body ?? "null"));
    if (route === "/auth/challenge") {
      assert.equal(body.address, address);
      return Response.json({ id, message });
    }
    if (route === "/auth/verify") {
      assert.equal(body.id, id);
      assert(Verifier.verifySignature(address, message, body.signature));
      return Response.json({ token });
    }
    assert.equal(new Headers(init?.headers).get("X-Qsb-Authorization"), "Bearer " + token);
    if (route === "/config") return Response.json({
      network: "mainnet", operationsEnabled: true, exactSubmitEnabled: true, solverProtocol: "pqb-v1", solverReleaseId: "offline-demo",
    });
    if (route === "/rates") return Response.json({ slipstream_rate: 2, submit_fee_rate: 1 });
    if (route === "/payment-utxos") return Response.json({ utxos: [{ txid: source.id, vout: 0, value: String(value) }] });
    if (route === "/payment-input") return Response.json({ previousTxHex: hex.encode(source.toBytes(true, false)) });
    if (route === "/vaults") {
      if (!body) return Response.json({ vaults: vault ? [vault] : [] });
      assert(!vault);
      vault = body;
      return Response.json({ vault });
    }
    assert(vault);
    if (route === "/vaults/" + vault.id + "/fund/submit") {
      assert(!vault.funding);
      previousTxHex = body.rawTxHex;
      const tx = Transaction.fromRaw(hex.decode(previousTxHex), { allowUnknownOutputs: true });
      assert(tx.getInput(0).finalScriptWitness?.length);
      assert.equal(hex.encode(tx.getOutput(0).script!), vault.scriptHex);
      assert.equal(String(tx.getOutput(0).amount), body.amount);
      vault.funding = { txid: tx.id, vout: 0, value: body.amount };
      vault.status = "confirmed";
      return Response.json({ vault, submission: "submitted" });
    }
    if (route === "/vaults/" + vault.id + "/funding")
      return Response.json({ vault, status: { confirmed: true }, previousTxHex });
    if (route === "/jobs") {
      if (!body) return Response.json({ jobs: solved ? [job()] : [] });
      if (solved) assert.deepEqual(body, solved.manifest);
      solved ??= {
        format: "qsb-coordinator-public-solved-result-v1", network: "mainnet",
        jobId: body.idempotencyKey, vaultId: vault.id, manifest: body,
        manifestHash: createHash("sha256").update(JSON.stringify(body)).digest("hex"),
        solution: {
          sequence: 2147483648, locktime: 500000000,
          round1: [0,1,2,3,4,5,6,7], round2: [8,9,10,11,12,13,14,15,16],
          pqb: { pinning: "2147483648 500000000 0 0 0 1", round0: "0,1,2,3,4,5,6,7 0 0 0 1", round1: "0,1,2,3,4,5,6,7,8 0 0 0 1" },
        },
      };
      return Response.json({ job: job() });
    }
    if (route === "/jobs/" + solved?.jobId + "/status") return Response.json({ job: job() });
    if (route === "/jobs/" + solved?.jobId + "/solved-result") return Response.json(solved);
    throw new Error("Unsupported demo route " + route);
  };
  const chain = {
    network: async () => "main",
    async unspentOutput(txid: string, vout: number) {
      if (!vault?.funding || vault.funding.txid !== txid || vout !== 0) return null;
      return { confirmations: 1, coinbase: false, script: hex.decode(vault.scriptHex), amount: BigInt(vault.funding.value) };
    },
  };
  return { transport, fundingTxid: source.id, chain };
}
