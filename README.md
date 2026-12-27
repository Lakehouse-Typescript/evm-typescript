# EVM TypeScript — Ethereum bytecode and transactions

Execute, trace, and disassemble Ethereum bytecode in TypeScript. Run a single program, deploy a compiled contract into an in-memory world state, or replay a signed transaction with an explicit block context.

Node.js 22.15+ · [Quick start](#quick-start) · [Deploy a contract](#deploy-and-call-a-contract) · [Forks](#forks-and-context) · [Examples](#execute-bytecode) · [Development](#development)

The interpreter handles 256-bit words, gas, memory, nested calls, storage, logs, and contract creation. It uses Noble for cryptographic operations, micro-eth-signer for transaction and KZG support, and EthereumJS RLP for serialization. The test suite uses the EthereumJS EVM as a separate reference engine.

## Quick start

From the project directory, build the interpreter and run a short program.

```sh
npm ci
npm run build
node dist/cli.js run 0x602a5f5260205ff3
```

This program stores 42 in memory and returns it as a 32-byte word. It uses 16 gas.

To run the same example from another project, create an archive with `npm pack`
in this checkout. Install the filename it prints in your project, then run
`npm exec -- evm-ts run 0x602a5f5260205ff3`. The package includes ES modules,
TypeScript declarations and both CLI names, `evm-ts` and `evm-typescript`.

## Execute bytecode

Use `runCode` to inspect one instruction trace. For a sequence of calls that
share account storage, [deploy a contract](#deploy-and-call-a-contract) in an `EVM` instance.

```ts
import { runCode, integer } from 'evm-typescript'

const result = runCode({
  fork: 'osaka',
  code: '0x602a5f5260205ff3',
  gasLimit: 100_000n,
  onStep({ pc, name, gasLeft }) {
    console.log(pc, name, gasLeft)
  },
})

console.log(result.status, integer(result.output), result.gasUsed)
// success 42n 16n
```

Pass bytecode, calldata, and initcode as even-length hex strings or `Uint8Array` values. Addresses accept hex strings or `bigint`. Use `bigint` for gas, balances, storage keys, and other quantities. Stack entries run from bottom to top. Trace callbacks receive a stack copy before each instruction, with depth zero at the root.

## Deploy and call a contract

```ts
import { EVM, integer } from 'evm-typescript'

const caller = '0xabcd'
const vm = new EVM({
  fork: 'cancun',
  accounts: { [caller]: { balance: 10n ** 18n } },
})

// Initcode copies the eight bytes after its first ten bytes into memory.
const deployment = vm.deploy({ caller, initCode: '6008600a5f3960085ff3602a5f5260205ff3' })
if (!deployment.createdAddress) throw new Error(deployment.status)

const response = vm.call({ caller, to: deployment.createdAddress, static: true })
console.log(integer(response.output)) // 42n
```

| Method                 | Execution model                                                                                                                          |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `runCode`              | Execute supplied code at a chosen address, defaulting to `0x1000`. The value sets `CALLVALUE` directly.                                  |
| `call`                 | Load account code or a precompile and transfer the supplied value.                                                                       |
| `deploy`               | Derive the address from the caller nonce, increment the nonce, execute initcode and charge for runtime code deposit.                     |
| `runTransaction`       | Simulate a transaction from a trusted caller with nonce validation, intrinsic gas, fees, refunds and settlement. Omit `to` for creation. |
| `runSignedTransaction` | Decode a signed legacy, access-list, dynamic-fee, blob, or set-code envelope and recover its sender before execution.                    |

The first three methods report execution gas. Transaction methods report gas after settlement, with separate fields for `intrinsicGas`, `calldataFloor`, `refundApplied`, `effectiveGasPrice`, `blobGasUsed`, and `fee`. Use `encodeReceipt(result, type, cumulativeGasUsed)` to serialize a receipt with the log bloom and block-relative gas total.

## State and simulation

```ts
import { EVM } from 'evm-typescript'

const vm = new EVM({ accounts: { '0x1234': { code: '60015f5500' } } })
const before = vm.snapshot()
vm.call({ to: '0x1234' })
console.log(vm.getAccount('0x1234')?.storage.get(0n)) // 1n
vm.restore(before)
```

Use `setAccount` to replace an account. `getAccount` and `snapshot` return independent copies. Set `commit: false` to simulate an entire execution with temporary state, or `static: true` to enforce EVM static-call rules.

Results distinguish `success`, `revert`, and `exception`. A revert preserves return bytes and remaining gas. An exception reports its reason in `error` and consumes the frame's gas. Both roll back frame changes. Valid transactions retain sender nonce, fee settlement, and accepted authorizations across a failed execution. Invalid transaction inputs throw before committing state.

## Forks and context

Select `shanghai`, `cancun`, `prague`, or `osaka` (default). Shanghai includes PUSH0 and initcode metering. Cancun adds transient storage, MCOPY, blob context, point evaluation, and updated SELFDESTRUCT rules. Prague adds delegation, calldata floor pricing, and BLS12-381 precompiles. Osaka adds CLZ, P256VERIFY, MODEXP changes, and the transaction gas cap.

For replay, supply the starting accounts and block context. The host provides `number`, `timestamp`, `coinbase`, `prevRandao`, `chainId`, `gasLimit`, `baseFee`, `blobBaseFee`, and recent `blockHashes` as a map from height to hash. Defaults include chain ID 1, block gas limit 30 million, base fee 0 and blob base fee 1. The package focuses on execution within a block. Chain synchronization, block consensus, blob availability, and persistent storage belong to the host.

## Command line

Inspect the quick-start program with `evm-ts disasm 602a5f5260205ff3`. The first column gives each instruction's byte offset in hex. `PUSH1` takes one extra byte for its operand, so the next instruction starts at `0002`.

```text
0000  PUSH1 0x2a
0002  PUSH0
0003  MSTORE
0004  PUSH1 0x20
0006  PUSH0
0007  RETURN
```

Use `--trace` to follow execution, `-` to read code from stdin, or `--dump` to inspect the resulting state.

```sh
evm-ts run 6001600201 --fork shanghai --gas 1000 --trace
echo 6001600201 | evm-ts run -
evm-ts deploy 6008600a5f3960085ff3602a5f5260205ff3 --dump
```

Use `--state` with a JSON account allocation and `--block` with a JSON block context. Quantities accept decimal or hex strings. Use strings for values above JavaScript's safe integer range.

```json
{
  "0x1234": { "code": "0x5f545f5260205ff3", "storage": { "0": "0x2a" } }
}
```

Save this allocation as `state.json` and run `evm-ts call 0x1234 --state state.json --static`. For a signed transaction, use `evm-ts tx <hex> --state state.json --block block.json --dump`. Execution results go to stdout and JSON trace lines go to stderr. Exit codes are 0 for success, 1 for an EVM failure, and 2 for a command or input error.

## Development

```sh
npm run check
npm run verify:package
```

The local suite includes a Solidity counter, differential execution, nested rollback, cryptographic precompiles, signed transactions, and CLI behavior. The package check installs a fresh tarball into a temporary consumer and exercises TypeScript, ESM, CommonJS, and both executables.

For the larger local conformance run, extract the state and transaction fixtures from [Ethereum execution specifications tests v21.0.3](https://github.com/ethereum/execution-specs/releases/tag/tests%40v21.0.3). The runner selects the four supported forks and accepts a directory or individual JSON file and an optional test-name regular expression. It checks transaction acceptance, state roots, log hashes, and encoded receipts when provided.

```sh
npm run build
npm run test:state -- fixtures/state_tests/for_osaka
npm run test:state -- fixtures/transaction_tests/for_osaka
npm run test:state -- fixtures/state_tests/for_prague 'test_nonce_validity'
```

The v21.0.3 conformance run covers 44,236 state cases and 266 transaction cases across Shanghai, Cancun, Prague, and Osaka. State cases compare acceptance, post-state roots and logs, plus the complete receipt bytes for included transactions. Transaction cases compare acceptance or rejection, plus the sender, transaction hash and intrinsic gas for accepted envelopes.
