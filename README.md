# QSB SDK reference wallet

**355 nonblank lines** implement the wallet, its five providers and the runnable flow. The offline API simulator adds 85 lines. This is a standalone consumer of the [public QSB SDK prerelease](https://github.com/starknet-innovation/qsb-app/releases/tag/sdk-v0.1.0-rc.1) and published npm packages. No sibling checkout, cloud account, GPU or wallet credentials are needed.

## Run it

Use Node.js 22.13+ and npm in a POSIX shell. Installation downloads the SDK tarball from GitHub and packages from npm. The demo runs offline after installation. Node 22 may show an experimental SQLite warning.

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

`npm test` runs strict type checking, the demo and three tests. A separate unfunded Krusty key exercises disclosure and witness layout with arbitrary selections. That test does not solve a puzzle or demonstrate a valid spend. No paid search, live submission, Bitcoin Core check or settlement occurs.

For a separate **live read-only** request, `npm run quote` uses [five lines](quote.ts) to query public mainnet configuration and rates. It needs no credentials.

## How much code would a wallet team write?

Start with [wallet.ts](wallet.ts) for the SDK calls and [demo.ts](demo.ts) for provider wiring, example policy, error checks and restart handling.

| Code | Lines |
| --- | ---: |
| [BIP-322 credentials](credentials.ts) | 27 |
| [P2WPKH PSBT signer](signer.ts) | 33 |
| [Atomic authorization journal](journal.ts) | 19 |
| [Pending signed deposits](pending.ts) | 22 |
| [Krusty custody, recovery and authorization](custody.ts) | 75 |
| ↳ [Public descriptor conversion](descriptor.ts) | 29 |
| ↳ [Bitcoin witness assembly](witness.ts) | 52 |
| **Five providers including custody helpers** | **257** |
| [SDK calls](wallet.ts) | 29 |
| **Providers and SDK calls** | **286** |
| [Runnable flow and checks](demo.ts) | 69 |
| **Wallet including orchestration** | **355** |
| [Local API simulator](simulator.ts) | 85 |
| **Runnable offline demo** | **440** |
| [Tests](checks.test.ts), [live quote](quote.ts) and [line counter](count.mjs) | 96 |
| **All TypeScript and JavaScript** | **536** |

`npm run count` counts nonblank physical lines including imports, types, comments and braces. Dependencies, docs, manifests, lockfile and compiler configuration are excluded. The 355-line total includes demo logging and assertions. A team with existing providers can start with the 29-line wrapper. The largest new provider here is custody at 156 lines including both conversion helpers.

## What remains for production

The example uses the Krusty WASM package's v0 PQB format, a single native SegWit payment input, one deposit with change, and a one-input withdrawal. Its simulator implements only the routes needed for this run. The signer is loopback-only. The consent and fee limits are examples for simulated funds. The demo declines withdrawal submission.

Production work includes independent backup and key protection, a rollback-resistant journal shared across devices, session renewal, wallet UI for exact payment review, real chain monitoring and reconciliation of uncertain submissions. Reopening one SQLite database in the same process does not test recovery after loss of the wallet. Never resubmit an uncertain withdrawal. No production line estimate is implied.

[MIT license](LICENSE). Dependencies retain their respective licenses.
