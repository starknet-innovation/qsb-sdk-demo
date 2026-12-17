import { readFileSync, readdirSync } from "node:fs";

const groups = {
  providers: ["credentials.ts", "signer.ts", "journal.ts", "pending.ts", "custody.ts", "descriptor.ts", "witness.ts"],
  integration: ["wallet.ts", "demo.ts"],
  simulator: ["simulator.ts"],
  extras: ["checks.test.ts", "quote.ts", "count.mjs"],
};
const remaining = new Set(readdirSync(".").filter(file => /\.(ts|mjs)$/.test(file)));
let total = 0;
for (const [group, files] of Object.entries(groups)) {
  let subtotal = 0;
  for (const file of files) {
    if (!remaining.delete(file)) throw new Error("Missing or repeated file " + file);
    const lines = readFileSync(file, "utf8").split("\n").filter(line => line.trim()).length;
    console.log(file.padEnd(22), lines);
    subtotal += lines;
  }
  total += subtotal;
  console.log(group, subtotal, " | cumulative", total, "\n");
}
if (remaining.size) throw new Error("Uncounted files: " + [...remaining].join(", "));
