# QSB SDK reference wallet

**226 nonblank lines** implement the wallet, its five providers and the runnable flow. The offline API simulator adds 92 lines. This is a standalone consumer of the [public QSB SDK prerelease](https://github.com/starknet-innovation/qsb-app/releases/tag/sdk-v0.1.0-rc.1) and [optional QSB custody adapter](https://github.com/starknet-innovation/qsb-custody) plus published npm dependencies. No sibling checkout, cloud account, GPU or wallet credentials are needed.

## Run it

Use Node.js 22.13+ and npm in a POSIX shell. Installation downloads both release tarballs from GitHub and packages from npm. The demo runs offline after installation. Node 22 may show an experimental SQLite warning.

```sh
git clone https://github.com/starknet-innovation/qsb-sdk-demo.git
cd qsb-sdk-demo
npm ci
npm run demo
npm run count
npm test
```

**Disposable local simulation. Never send funds to this wallet.** The demo uses mainnet serialization with synthetic outpoints. Its payment key and backup encryption key exist only for this process. It removes its temporary SQLite files on exit.

1. Sign and verify a local BIP-322 challenge.
2. Generate a Krusty PQB vault, encrypt its recovery phrase, restore it, and register its public descriptor with the simulator.
3. Check and sign a PSBT for a simulated 200,000 sat deposit. The simulator returns a confirmation.
4. Request a helper-free withdrawal, reopen the SQLite journal, resume the same intent and reject a conflicting claim.
5. The simulator returns a deliberately invalid solution. The unmodified SDK rejects it before one-time authorization. **This rejection is the expected final step.**

`npm test` runs strict type checking, the demo and three tests. The tests check sign-in origin, pending deposit conflicts and missing recovery data. Witness assembly and device tests live in the custody package. No paid search, live submission, Bitcoin Core check or settlement occurs.

For a separate **live read-only** request, `npm run quote` uses [five lines](quote.ts) to query public mainnet configuration and rates. It needs no credentials.

## Which package does my team need?

| Existing custody | Integration |
| --- | --- |
| Your KMS already provides compatible PQB vault descriptors, recovery checks and signed transactions | Install only the [SDK](https://github.com/starknet-innovation/qsb-app/tree/sdk-v0.1.0-rc.1/sdk). Use your own `ExternalCustody` with [wallet.ts](wallet.ts). No Krusty or custody adapter dependency is required. |
| You need a software PQB implementation | Use the SDK and the [custody adapter](https://github.com/starknet-innovation/qsb-custody) with a Krusty vault opener. This is the path run here. |
| You hold PQB keys on a Ledger running the QSB app | Use the same adapter's `ledgerCustody` with the Ledger JS host and an existing device vault. The hardware backend handles v1 vaults. Krusty handles v0 vaults. |

Both adapter factories return `{ descriptor, custody }`. Choose the backend that created the vault and keep its journal. Your payment signer and authentication provider remain independent. [custody.ts](custody.ts) is the only module that imports Krusty. Its encrypted storage is disposable. [simulator.ts](simulator.ts) supplies the synthetic chain view for the demo.

## How much code would a wallet team write?

Start with [wallet.ts](wallet.ts) for the SDK calls and [demo.ts](demo.ts) for provider wiring, example policy, error checks and restart handling.

| Code | Lines |
| --- | ---: |
| [BIP-322 credentials](credentials.ts) | 27 |
| [P2WPKH PSBT signer](signer.ts) | 33 |
| [Atomic authorization journal](journal.ts) | 19 |
| [Pending signed deposits](pending.ts) | 22 |
| [Software adapter setup and disposable recovery](custody.ts) | 27 |
| **Five providers** | **128** |
| [SDK calls](wallet.ts) | 29 |
| **Providers and SDK calls** | **157** |
| [Runnable flow and checks](demo.ts) | 69 |
| **Wallet including orchestration** | **226** |
| [Local API simulator](simulator.ts) | 92 |
| **Runnable offline demo** | **318** |
| [Tests](checks.test.ts), [live quote](quote.ts) and [line counter](count.mjs) | 69 |
| **All TypeScript and JavaScript** | **387** |

`npm run count` counts nonblank physical lines including imports, types, comments and braces. Dependencies, docs, manifests, lockfile and compiler configuration are excluded. The 226-line total includes demo logging and assertions. A team with existing providers can start with the 29-line wrapper. The optional package supplies descriptor conversion, disclosure checks and witness assembly. Your own KMS adapter may require a different amount of code.

## What remains for production

The example uses the Krusty WASM package's v0 PQB format, a single native SegWit payment input, one deposit with change, and a one-input withdrawal. Its simulator implements only the routes needed for this run. The signer is loopback-only. The consent and fee limits are examples for simulated funds. The demo declines withdrawal submission.

Production work includes independent backup and key protection, a rollback-resistant journal shared across devices, session renewal, wallet UI for exact payment review, real chain monitoring and reconciliation of uncertain submissions. Reopening one SQLite database in the same process does not test recovery after loss of the wallet. Never resubmit an uncertain withdrawal. No production line estimate is implied.

[MIT license](LICENSE). Dependencies retain their respective licenses.
