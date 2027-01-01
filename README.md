# EVM TypeScript

Step through Ethereum bytecode in Node.js and see how much gas each instruction uses. Deploy a contract to the in-memory Ethereum Virtual Machine (EVM) to keep its storage across calls.

Node.js 22.15+ · [Quick start](#quick-start) · [Install from source](#install-from-source) · [CLI](#use-the-cli-in-another-project) · [Features](https://github.com/Lakehouse-Typescript/evm-typescript/blob/main/FEATURES.md) · [Guide](https://github.com/Lakehouse-Typescript/evm-typescript/blob/main/GUIDE.md) · [Ecosystem](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs) · [Apache 2.0](LICENSE)

## Quick start

Run a short bytecode program and check both its return value and gas usage. Build the interpreter from the repository root.

```sh
npm ci
npm run build
node dist/cli.js run 0x602a5f5260205ff3
```

The JSON uses hexadecimal values. The 32-byte `output` ends in `2a` (42), and `gasUsed` is `0x10` (16 gas).

## Use the CLI in another project

From the built checkout, run `node dist/cli.js --help` for commands or `node dist/cli.js --version` for the build number.

Try `node dist/cli.js disasm 0x6001600201`. The first two instructions push `1` and `2` onto the stack. The final `ADD` combines them.

1. Run `npm pack` in this checkout to create a package archive.
2. In your project, run `npm install` with the path to that archive.
3. Run `npm exec -- evm-ts run 0x602a5f5260205ff3` to repeat the example.

The package ships ES modules and TypeScript declarations. Both `evm-ts` and `evm-typescript` start the same CLI.

## Explore the interpreter

[Trace the program in TypeScript](GUIDE.md#execute-bytecode) · [Deploy and call a contract](GUIDE.md#deploy-and-call-a-contract) · [Select a fork](GUIDE.md#forks-and-context) · [Development](GUIDE.md#development)

## Install from source

### Run the local CLI

After `npm install` and `npm run build` in the repository root, use these commands to see the options and version for `evm-ts`.

```sh
npm run --silent cli -- --help
npm run --silent cli -- --version
```

### Test the npm archive

Pack the checkout and install the archive in a temporary project. The final command prints the version of `evm-ts` from that project.

```sh
npm install
app=$(mktemp -d)
npm pack --silent --pack-destination "$app"
npm --prefix "$app" install "$app"/*.tgz
"$app/node_modules/.bin/evm-ts" --version
```
