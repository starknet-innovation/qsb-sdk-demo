import { fork } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { service, type Command } from "./service.ts";

// Separate runtimes for inspection, not an OS security sandbox.
const dir = mkdtempSync(join(tmpdir(), "qsb-kms-"));
const quorum = process.argv[2] === "2of3";
try {
  const dispatch = service(join(dir, "vault.db"), quorum);
  const host = fork(new URL(quorum ? "../quorum-demo.ts" : "../demo.ts", import.meta.url), [], {
    execArgv: ["--import", "tsx"], env: { QSB_NETWORK: "mainnet" }, serialization: "json",
  });
  host.on("message", (command: Command) => {
    try { host.send({ result: dispatch(command) }); }
    catch { host.send({ error: "KMS refused" }); }
  });
  process.exitCode = await new Promise<number>(resolve => host.once("exit", code => resolve(code ?? 1)));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
