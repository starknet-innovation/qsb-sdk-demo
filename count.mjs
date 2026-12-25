import { readFileSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const lines = path => readFileSync(path, "utf8").split(/\r?\n/).filter(s => s.trim()).length;
const counted = new Set();
function group(name, files) {
  let total = 0;
  for (const file of files.split(" ")) {
    assert(!counted.has(file));
    counted.add(file);
    const n = lines(file);
    console.log(" ", n, file);
    total += n;
  }
  console.log(name, total);
  return total;
}
const core = group("PQB logic", "kms/derive.ts kms/format.ts kms/puzzles.ts kms/authorize.ts");
const journal = group("Trusted journal", "kms/record.ts");
const glue = group("KMS policy and process bridge", "kms/service.ts kms/run.ts");
const gate = group("2-of-3 co-signing gate", "kms/cosign.ts");
const btc = group("Bitcoin wallet simulator", "kms/bitcoin.ts");
console.log("New trusted integration including journal and bridge", core + journal + glue + gate);
console.log("All KMS source", core + journal + glue + gate + btc);
console.log("Trusted template bytes", statSync("kms/template.bin").size);
const host = group("Host integration", "credentials.ts signer.ts custody.ts journal.ts pending.ts wallet.ts demo.ts");
const sim = group("Offline service", "simulator.ts");
console.log("All host source in demo", host + sim);
console.log("Total demo", core + journal + glue + gate + btc + host + sim);
group("Mainnet replay", "replay.ts witness.ts");
group("2-of-3 host sample", "quorum.ts quorum-demo.ts");
group("Optional quote", "quote.ts");
group("Tests", "checks.test.ts test/kms.test.ts test/disclosure.test.mjs test/quorum.test.mjs");
group("Measurement", "count.mjs");
const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { encoding: "utf8" });
assert.deepEqual(files.split("\n").filter(f => /\.[cm]?[jt]sx?$/.test(f)).sort(), [...counted].sort());

const modules = new Set();
registerHooks({ load(url, context, next) {
  if (url.startsWith("file:") && url.includes("/node_modules/")) modules.add(fileURLToPath(url));
  return next(url, context);
} });
await import("./kms/bitcoin.ts");
const baseline = new Set(modules);
await import("./kms/service.ts");
const packages = new Map();
for (const path of modules) {
  const root = path.slice(0, path.lastIndexOf("/node_modules/") + 14);
  const pkg = path.slice(root.length).match(/^(?:@[^/]+\/)?[^/]+/)[0];
  assert(["@scure/base", "@scure/btc-signer", "@noble/curves", "@noble/hashes", "micro-packed"].includes(pkg), pkg);
  const version = JSON.parse(readFileSync(root + pkg + "/package.json", "utf8")).version;
  const key = pkg + "@" + version;
  const stats = packages.get(key) ?? { files: 0, lines: 0, additionalLines: 0 };
  stats.files++;
  stats.lines += lines(path);
  if (!baseline.has(path)) stats.additionalLines += lines(path);
  packages.set(key, stats);
}
console.table(Object.fromEntries(packages));
console.log("Loaded KMS dependency lines", [...modules].reduce((n, file) => n + lines(file), 0));
