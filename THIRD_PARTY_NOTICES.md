# Ledger QSB material

The following files use [starknet-innovation/app-qsb at d9eaec1](https://github.com/starknet-innovation/app-qsb/tree/d9eaec11117470ba0e9c23ca2a82f9414d088ca2) under the [Apache License 2.0](LICENSE-ledger).

- `kms/template.bin` is an unchanged copy of `pqb-core/src/template.bin`.
- `kms/derive.ts` adapts `clients/js/test/reference.ts` for Node crypto, a single mainnet v1 profile and the demo KMS interface.
- `kms/format.ts` adapts `clients/js/src/pqb.ts` for the pinned binary template, Node crypto and single-input transactions.
- `test/ledger-vectors.json` is a reduced and reformatted subset of `clients/js/test/fixtures/vectors.json` containing public test data only.
