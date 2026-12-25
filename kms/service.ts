import { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { bitcoin } from "./bitcoin.ts";
import { derive, vaultSeed } from "./derive.ts";
import { check, commitmentRoot, encode, hash, legacySighashAll } from "./format.ts";
import { approvedSpend, authorize, disclose, type Proposal } from "./authorize.ts";
import { checkQuorum, cosigner, quorumScript } from "./cosign.ts";
import { allocate, record } from "./record.ts";

export type Command =
  | { op: "public" }
  | { op: "login"; id: string; expiry: string }
  | { op: "deposit"; psbt: string }
  | { op: "withdraw"; proposal: Proposal }
  | { op: "cosign"; signer: number; proposal: Proposal }
  | { op: "quorum-withdraw"; proposal: Proposal; signatures: string[] };

// Single-use demo instance. Production supplies its own child key, records and approvals.
export function service(path: string, quorum = false) {
  const wallet = bitcoin();
  const child = randomBytes(32);
  const cosigners = quorum ? [cosigner(), cosigner(), cosigner()].sort((a, b) => a.publicKey < b.publicKey ? -1 : 1) : [];
  const keys = cosigners.map(c => c.publicKey);
  const restore = () => {
    const lock = derive(vaultSeed(child));
    return quorum ? { ...lock, script: quorumScript(lock.script, keys) } : lock;
  };
  const lock = restore();
  const id = encode(hash(lock.script));
  const db = new DatabaseSync(path);
  allocate(db, id);
  db.close();
  const points = lock.points();

  // The simulated wallet considers its signed deposit confirmed. No host-supplied policy.
  const approval = (txid: unknown) => {
    check(typeof txid === "string");
    return { txid, deposit: 200000n, destination: wallet.identity.address, fee: quorum ? 3448n : 3366n };
  };

  return (command: Command) => {
    const connection = new DatabaseSync(path);
    try {
      const state = record(connection, id);
      switch (command.op) {
        case "public": {
          check(encode(hash(restore().script)) === id);
          const { funding, disclosure } = state.read();
          return { ...wallet.identity, points, script: encode(lock.script), scriptHash: id,
            root: encode(commitmentRoot(lock.commitments)), funded: !!funding,
            status: disclosure ? "exposed" : "allocated", cosigners: keys };
        }
        case "login": return wallet.login(command.id, command.expiry);
        case "deposit": {
          const { signed, txid } = wallet.signDeposit(command.psbt, lock.script);
          state.fund(txid);
          return signed;
        }
        case "withdraw": {
          check(!quorum);
          const approved = approval(state.read().funding);
          return authorize(lock, { ...approved, claim: digest => state.claim(approved.txid, digest) }, command.proposal);
        }
        case "cosign": {
          check(Number.isInteger(command.signer) && cosigners[command.signer]);
          return cosigners[command.signer].sign(lock.script, approval(state.read().funding), command.proposal);
        }
        case "quorum-withdraw": {
          check(quorum);
          const approved = approval(state.read().funding);
          // The seed releases nothing until two co-signers have signed this exact transaction.
          checkQuorum(keys, legacySighashAll(approvedSpend(approved, command.proposal), lock.script), command.signatures);
          const { bytes, stages, ...disclosed } = disclose(lock,
            { ...approved, claim: digest => state.claim(approved.txid, digest) }, command.proposal);
          return { transaction: encode(bytes), ...disclosed,
            stages: stages.map(({ z, key }) => ({ z: encode(z), key: encode(key) })) };
        }
        default: throw new Error("Unsupported operation");
      }
    } finally { connection.close(); }
  };
}
