# QSB reference wallet for a Bitcoin custodian

**319 lines of new TypeScript run inside the demo KMS.** That includes 155 lines of PQB logic, 36 lines for the optional 2-of-3 gate, 29 lines of one-time state and 99 lines connecting them to custody policy and a process boundary. A separate host runs the public [QSB SDK](https://github.com/starknet-innovation/qsb-app/releases/tag/sdk-v0.1.0-rc.2) and [custody adapter](https://github.com/starknet-innovation/qsb-custody/releases/tag/v0.1.0-rc.1). No Krusty, Rust, hardware or sibling repository is required.

[View the architecture diagram and KMS request flow](docs/architecture.md)

## Run locally

Use Node.js 22.19 or 24 and npm in a POSIX shell. Installation fetches two public GitHub release tarballs and npm packages. Node may warn about experimental SQLite, type stripping and test mocks.

```sh
git clone https://github.com/starknet-innovation/qsb-sdk-demo.git
cd qsb-sdk-demo
npm ci
npm run demo
npm run demo:2of3
npm run count
npm test
```

**Offline simulation with disposable keys. Never fund this wallet.** The demo uses mainnet serialization and synthetic outpoints. It verifies a local [BIP-322](https://bips.dev/322/) sign-in, registers a v1 vault, rejects a one-satoshi substitution and signs a simulated deposit. It then reopens the host journal and resumes the job. The SDK rejects a fake solution. A direct request bypassing the SDK also fails at the KMS without recording a disclosure. Both refusals are expected.

The run ends with a [replayed mainnet withdrawal](#replayed-mainnet-withdrawal) that both checks accept.

The optional `npm run quote` makes **live read-only** requests for public mainnet configuration and rates.

## Replayed mainnet withdrawal

`npm run replay` (also the last part of `npm run demo`) takes a real solution through to the signed withdrawal, offline. The [recorded data](fixtures/mainnet-withdrawal.json) is one PQB v1 vault's confirmed deposit and withdrawal on Bitcoin mainnet:

| | Transaction | Block | Amount |
|---|---|---:|---:|
| Deposit | [`e4556b06…d5f4`](https://mempool.space/tx/e4556b068928d0d7b590dce500fbad358711e9ddc80dacd00161d97343a9d5f4) | 978,800 | 61,712 sat into the vault |
| Withdrawal | [`5bea4bf9…efc9`](https://mempool.space/tx/5bea4bf97d1d74751296852434e7f3fda441c2f7a383da9a5928f59ff5d5efc9) | 978,882 | 54,980 sat paid, 6,732 sat fee |

[replay.ts](replay.ts) does four things:

1. Recomputes both transaction IDs from the recorded bytes and checks that the deposit pays the pinned v1 template.
2. Reads the solution back from the public witness. The KMS puzzle check that refuses the simulated solution accepts this one.
3. Rebuilds the 1,457-byte vault authorization from the solution and the released material, and compares it with the confirmed one byte for byte.
4. Runs the public SDK's witness verifier on the result. Changing the payout by one satoshi fails both checks.

This vault's keys were held on a Ledger, not by this demo's KMS. The replay takes the ECDSA signature and the released secrets from the chain, so it shows verification and assembly, not signing. It does not run the search, contact the service or broadcast. The transactions come from the AWS Public Blockchain dataset (`s3://aws-public-blockchain/v1.0/btc/transactions/`). The block numbers are recorded, not checked offline.

## 2-of-3 vault

`npm run demo:2of3` runs the same flow with a vault that also needs two of three co-signers, enforced by Bitcoin script. It uses the SDK's `native` policy and implements `ExternalCustody` directly in [quorum.ts](quorum.ts), because the custody adapter covers single-key vaults only. The run shows that:

- the SDK registers the vault and pins its policy in the authorization journal;
- a co-signer refuses a changed payout, and the KMS refuses one, repeated, misordered or extra signatures;
- two valid signatures alone release nothing from the vault seed;
- the SDK rejects the simulated solution before any co-signer is asked.

**It stops there. No solved 2-of-3 withdrawal has been recorded, so none is replayed.** An [isolated test](test/quorum.test.mjs) replaces the puzzle check to exercise approval, quorum, one-time disclosure and assembly. It pins the script and witness to the output of the qsb-app generator and assembler. Neither has run through Bitcoin Core.

The three co-signers here share the KMS process. In production each needs its own device, key and approval record. The quorum protects the ECDSA keys only: the PQB seed still has a single holder.

For an MPC vault, the SDK takes `{ kind: "mpc", groupKey }` instead. The script keeps the single-key layout, and your MPC provider returns one signature under the group key. This demo has no MPC sample.

## Review scope

| Inside the KMS | Source | Nonblank lines |
|---|---|---:|
| Secret derivation, menu points and commitments | [derive.ts](kms/derive.ts) | 30 |
| Ledger v1 layout, digest and serialization | [format.ts](kms/format.ts) | 49 |
| Independent puzzle checks | [puzzles.ts](kms/puzzles.ts) | 29 |
| Spend reconstruction, signature and disclosure | [authorize.ts](kms/authorize.ts) | 47 |
| 2-of-3 script, co-signers and quorum check | [cosign.ts](kms/cosign.ts) | 36 |
| Atomic funding and disclosure record | [record.ts](kms/record.ts) | 29 |
| Command handling and fixed approval policy | [service.ts](kms/service.ts) | 78 |
| Parent process and IPC | [run.ts](kms/run.ts) | 21 |
| **New integration** | | **319** |
| Simulated Bitcoin wallet, including its deposit policy and sign-in | [bitcoin.ts](kms/bitcoin.ts) | 55 |
| **All trusted demo source** | | **374** |

| Outside the KMS | Source | Nonblank lines |
|---|---|---:|
| Authentication | [credentials.ts](credentials.ts) | 27 |
| Bitcoin signing client | [signer.ts](signer.ts) | 11 |
| Public custody adapter and IPC client | [custody.ts](custody.ts) | 63 |
| Host authorization journal | [journal.ts](journal.ts) | 19 |
| Pending deposits | [pending.ts](pending.ts) | 22 |
| SDK wiring | [wallet.ts](wallet.ts) | 29 |
| Runnable flow and assertions | [demo.ts](demo.ts) | 80 |
| **Host integration** | | **251** |
| Offline API and chain simulator | [simulator.ts](simulator.ts) | 91 |
| **All host demo source** | | **342** |

The two processes total **716 lines** from scratch. Excluding both simulators leaves **570**. These counts measure this implementation. A custodian should also review any changes needed in its existing Bitcoin signer, especially the vault script, change, fee and authentication checks in `bitcoin.ts`. If the KMS already provides equivalent policy, transport and atomic storage, the four PQB files are the 155-line starting point.

[The counter](count.mjs) counts physical nonblank lines including imports, types, comments and braces. Shared format code counts once inside. The mainnet replay (100), 2-of-3 host sample (127), tests (249), optional quote (5) and counting tool (61) are separate. Configuration, lockfile, fixtures, licenses and dependencies are excluded from source totals. The **4,696-byte [script template](kms/template.bin)** is trusted data and needs review too.

### Dependencies inside custody

The counter traces static runtime imports of the simulated Bitcoin wallet, then the custody service. With this lockfile, both load the same 24 third-party JS files totaling **18,227 nonblank lines** across @scure/base, @scure/btc-signer, @noble/curves, @noble/hashes and micro-packed. It prints per-package versions, counts and incremental lines, and rejects unexpected packages. Node, its built-ins, OpenSSL, SQLite, build tooling and the OS are outside that metric. A custodian using different Bitcoin libraries must assess the primitives and dependencies it adds. Even when a module is already loaded, PQB can exercise new code paths.

## What the KMS decides

The host can propose work over JSON IPC. The KMS owns the payment key, vault child entropy, policy and disclosure journal. It exposes public data, a constrained sign-in operation, deposit signing and withdrawal authorization. The host uses the adapter's Ledger v1 interface with a TypeScript implementation in place of a physical device.

- The KMS derives the vault script independently. It accepts one specific funding input, a 200,000 sat vault output, 90,366 sat change to itself and a 9,634 sat fee. It records the funding txid before releasing the signed PSBT.
- For withdrawal, the KMS reconstructs a single-input spend of output zero paying its own address 196,634 sat with a 3,366 sat fee. It checks the exact transaction, nonce bounds, selections and all three puzzle stages using its pinned template. Host approvals and journal contents cannot override the KMS policy through the command interface.
- Before returning any one-time witness material it atomically records the Ledger disclosure digest binding the transaction and selections. Identical retries are allowed. A different digest or missing record fails closed.

## Production gaps and test coverage

The processes share an OS account and checkout. **IPC demonstrates an interface, without security isolation.** Deploy trusted code and state separately with authenticated, bounded requests and independent approvals. This example assumes a signed deposit is confirmed. Production needs a trusted confirmed and unspent outpoint check, recoverable unique child entropy per vault (for Ledger compatibility use its BIP-85 derivation), rollback-resistant records across replicas and recovery, and a hardened cryptographic runtime. The demo uses random child entropy, keeps keys in JavaScript memory and deletes temporary databases on exit. It provides no secure erasure or side-channel guarantees.

`npm test` type-checks, runs the offline flow and tests Ledger public vectors, script layout, altered spends, malformed selections, conflicting claims and database reopen. One [isolated test](test/disclosure.test.mjs) mocks puzzle verification to exercise signing, journal failure and deterministic retries. The demo itself uses the real verifier. The replay covers one real solution from a different signer. A withdrawal signed by this KMS from a real solution, hardware interaction, a Bitcoin Core check, broadcast and settlement remain untested here. This is an unaudited reference implementation.

Original demo code is [MIT](LICENSE). See [Ledger attribution and licenses](THIRD_PARTY_NOTICES.md).
