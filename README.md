# EVM TypeScript — Ethereum Virtual Machine interpreter and instruction tracing

Execute Ethereum bytecode in Node.js, trace each instruction and inspect gas use. Deploy a contract into an in-memory EVM to share account storage across calls.

Node.js 22.15+ · [Quick start](#quick-start) · [Features](https://github.com/Lakehouse-Typescript/evm-typescript/blob/main/FEATURES.md) · [Guide](https://github.com/Lakehouse-Typescript/evm-typescript/blob/main/GUIDE.md) · [Ecosystem](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs)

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

## Explore the interpreter

[Trace the program in TypeScript](GUIDE.md#execute-bytecode) · [Deploy and call a contract](GUIDE.md#deploy-and-call-a-contract) · [Select a fork](GUIDE.md#forks-and-context) · [Development](GUIDE.md#development)
