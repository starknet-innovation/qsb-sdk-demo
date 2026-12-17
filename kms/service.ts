import { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { bitcoin } from "./bitcoin.ts";
import { derive, vaultSeed } from "./derive.ts";
import { check, commitmentRoot, encode, hash } from "./format.ts";
import { authorize, type Proposal } from "./authorize.ts";
import { allocate, record } from "./record.ts";

export type Command =
  | { op: "public" }
  | { op: "login"; id: string; expiry: string }
  | { op: "deposit"; psbt: string }
  | { op: "withdraw"; proposal: Proposal };

// Single-use demo instance. Production supplies its own child key, records and approvals.
export function service(path: string) {
  const wallet = bitcoin();
  const child = randomBytes(32);
  const restore = () => derive(vaultSeed(child));
  const lock = restore();
  const id = encode(hash(lock.script));
  const db = new DatabaseSync(path);
  allocate(db, id);
  db.close();
  const points = lock.points();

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
            status: disclosure ? "exposed" : "allocated" };
        }
        case "login": return wallet.login(command.id, command.expiry);
        case "deposit": {
          const { signed, txid } = wallet.signDeposit(command.psbt, lock.script);
          state.fund(txid);
          return signed;
        }
        case "withdraw": {
          // The simulated wallet considers its signed deposit confirmed. No host-supplied policy.
          const txid = state.read().funding;
          check(typeof txid === "string");
          return authorize(lock, {
            txid, deposit: 200000n, destination: wallet.identity.address, fee: 3366n,
            claim: digest => state.claim(txid, digest),
          }, command.proposal);
        }
        default: throw new Error("Unsupported operation");
      }
    } finally { connection.close(); }
  };
}
