import type { DatabaseSync } from "node:sqlite";
import { check } from "./format.ts";

// Provision once with a fresh seed. Never initialize on recovery.
export function allocate(db: DatabaseSync, id: string) {
  db.exec("CREATE TABLE vault(id TEXT PRIMARY KEY, funding TEXT, disclosure TEXT)");
  db.prepare("INSERT INTO vault(id) VALUES (?)").run(id);
}

export function record(db: DatabaseSync, id: string) {
  db.exec("PRAGMA synchronous=FULL");
  const read = () => {
    const row = db.prepare("SELECT funding, disclosure FROM vault WHERE id=?").get(id);
    check(row);
    return row;
  };
  read();
  return {
    read,
    fund(txid: string) {
      const result = db.prepare("UPDATE vault SET funding=? WHERE id=? AND (funding IS NULL OR funding=?)").run(txid, id, txid);
      check(result.changes === 1);
    },
    claim(txid: string, digest: string) {
      const result = db.prepare(`UPDATE vault SET disclosure=? WHERE id=? AND funding=?
        AND (disclosure IS NULL OR disclosure=?)`).run(digest, id, txid, digest);
      check(result.changes === 1);
      return true as const;
    },
  };
}
