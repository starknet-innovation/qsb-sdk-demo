# Reference wallet architecture

A custodian with a Bitcoin signer adds **319 lines of trusted TypeScript** in this demo. The host can prepare a spend and search for a solution. The KMS independently decides whether to sign or disclose one-time witness material.

```mermaid
flowchart TB
    subgraph host["Untrusted host · 251 integration lines"]
        wallet["Wallet, QSB SDK and custody adapter"]
        jobs["Search orchestration and retry journals"]
        client["KMS client"]
        wallet <--> jobs
        wallet <--> client
    end
    subgraph kms["Trusted KMS · 319 new lines"]
        policy["Command handling, approval policy and IPC · 99 lines"]
        btc["Existing Bitcoin signer<br/>55-line stand-in"]
        pqb["PQB extension · 155 lines<br/>Derivation, spend checks and disclosure"]
        state[("Funding and disclosure journal<br/>29 lines")]
        policy --> btc
        policy --> pqb
        policy -->|Record funding| state
        pqb -->|Claim digest before disclosure| state
    end
    client -->|JSON request| policy
    policy -->|Result or refusal| client
```

The diagram counts integration code. The KMS total includes the optional [36-line 2-of-3 gate](../kms/cosign.ts). The Bitcoin signer stand-in and the 91-line offline API and chain simulator are extra. See the [file-by-file review scope](../README.md#review-scope) for dependencies, trusted script data and reproducible counts.

## What crosses the boundary

The [host client](../custody.ts) sends one request at a time to the [KMS service](../kms/service.ts). The payment key and vault seed stay inside the KMS.

| Command | Host sends | KMS returns on success |
| --- | --- | --- |
| `public` | No arguments | Wallet identity, funding source, public vault script, commitments root, menu points and status |
| `login` | Challenge ID and expiry | Signature over a sign-in message the KMS constructs |
| `deposit` | Proposed funding PSBT | Signed PSBT after checking the input, vault output, change and fee and recording the transaction ID |
| `withdraw` | Unsigned transaction, sequence, lock time and puzzle selections | Verified transaction, disclosure digest, public key, cosignature, selected preimages and menu signatures |
| `cosign` (2-of-3 only) | Co-signer number and the same proposal | That co-signer's signature after checking the exact spend |
| `quorum-withdraw` (2-of-3 only) | The proposal and two co-signatures | Verified transaction, disclosure digest, selected preimages, menu signatures and solving keys |

The host journals let the wallet resume a job. Only the [KMS journal](../kms/record.ts) controls one-time disclosure. After [checking the exact spend and puzzles](../kms/authorize.ts), the KMS records the digest before releasing witness material. An identical request can be retried. A conflicting digest is refused even if the host loses its entire job history.

## Isolation in the demo

The [launcher](../kms/run.ts) runs the KMS and host in separate processes under the same OS account. They share a checkout. Production requires independent protection of KMS code, keys, approvals and journal state. See [production gaps and test coverage](../README.md#production-gaps-and-test-coverage).
