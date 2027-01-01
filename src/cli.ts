#!/usr/bin/env node
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import {
  EVM,
  disassemble,
  hex,
  address,
  type AccountInput,
  type BlockContext,
  type Fork,
  type Step,
} from './index.js'
const invokedName = process.argv[1]?.split(/[\\/]/).pop()
const cliName = invokedName === 'evm-typescript' ? invokedName : 'evm-ts'

const usage = `Usage: ${cliName} <command> <hex | -> [options]

  run <code>        Execute raw bytecode
  disasm <code>     Print offsets, instructions and PUSH operands
  call <address>    Call an account from --state
  deploy <initcode> Deploy a contract and return its runtime code
  tx <envelope>     Execute a signed transaction from --state

  --fork <name>     shanghai, cancun, prague or osaka (default)
  --state <file>    JSON object keyed by address
  --block <file>    JSON block context with decimal or hex quantities
  --data <hex>      Call input
  --address <hex>   Execution address for run
  --caller <hex>    Caller address
  --value <wei>     Call value in decimal or hex
  --gas <amount>    Execution gas limit
  --static          Use a read-only call frame
  --trace           Write one JSON step per line to stderr
  --dump            Include final accounts in the JSON result
  -h, --help        Show this help
      --version     Print the installed version

Example:
  ${cliName} disasm 0x6001600201

Use - to read hex from stdin. Quantities in JSON output use hex strings.`
function json(obj: unknown) {
  return JSON.stringify(obj, (_, v) =>
    typeof v === 'bigint'
      ? '0x' + v.toString(16)
      : v instanceof Uint8Array
        ? hex(v)
        : v instanceof Map
          ? Object.fromEntries(v)
          : v,
  )
}
function quantity(x: unknown) {
  if (typeof x === 'number' && !Number.isSafeInteger(x))
    throw new TypeError('Use a string for large quantities')
  if (typeof x !== 'string' && typeof x !== 'number') throw new TypeError('Invalid quantity')
  if (!/^(?:0x[\da-f]+|\d+)$/i.test(String(x))) throw new TypeError('Invalid quantity')
  return BigInt(x)
}
function loadState(path: string) {
  const state: Record<string, AccountInput> = {}
  const raw = JSON.parse(readFileSync(path, 'utf8'))
  for (const [a, v] of Object.entries<AccountInput>(raw)) {
    state[address(a)] = {
      code: v.code,
      nonce: quantity(v.nonce ?? 0),
      balance: quantity(v.balance ?? 0),
      storage: Object.fromEntries(
        Object.entries(v.storage ?? {}).map(([k, value]) => [k, quantity(value)]),
      ),
    }
  }
  return state
}
function loadBlock(path: string): BlockContext {
  const data = JSON.parse(readFileSync(path, 'utf8'))
  const block: BlockContext = {}
  for (const key of [
    'number',
    'timestamp',
    'gasLimit',
    'prevRandao',
    'baseFee',
    'blobBaseFee',
    'chainId',
  ] as const) {
    if (data[key] !== undefined) block[key] = quantity(data[key])
  }
  if (data.coinbase !== undefined) block.coinbase = address(data.coinbase)
  if (data.blockHashes)
    block.blockHashes = new Map(
      Object.entries(data.blockHashes).map(([k, v]) => [quantity(k), quantity(v)]),
    )
  return block
}
function main() {
  if (process.argv.length === 3 && process.argv[2] === '--version') {
    const { version } = createRequire(import.meta.url)('../package.json') as { version: string }
    console.log(version)
    return
  }
  const str = { type: 'string' } as const,
    flag = { type: 'boolean' } as const
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { ...flag, short: 'h' },
      fork: str,
      state: str,
      block: str,
      data: str,
      address: str,
      caller: str,
      value: str,
      gas: str,
      static: flag,
      trace: flag,
      dump: flag,
    },
  })
  if (v.help || !positionals.length) {
    console.log(usage)
    return
  }
  const [command, arg] = positionals
  if (positionals.length !== 2) throw new Error('Expected command and input. See --help.')
  const allowed: Record<string, string[]> = {
    run: ['data', 'static', 'address', 'caller', 'gas', 'value'],
    call: ['data', 'static', 'caller', 'gas', 'value'],
    deploy: ['caller', 'gas', 'value'],
    tx: [],
    disasm: [],
  }
  if (!Object.hasOwn(allowed, command)) throw new Error('Unknown command. See --help.')
  const shared = command === 'disasm' ? ['fork'] : ['fork', 'state', 'block', 'trace', 'dump']
  for (const option of Object.keys(v)) {
    if (!shared.includes(option) && !allowed[command].includes(option))
      throw new Error('Unsupported option --' + option + ' for ' + command)
  }
  const input = arg === '-' ? readFileSync(0, 'utf8').trim() : arg
  const vm = new EVM({
    fork: v.fork as Fork | undefined,
    accounts: v.state ? loadState(v.state) : undefined,
  })
  if (command === 'disasm') {
    for (const ins of disassemble(input, vm.fork))
      console.log(
        ins.pc.toString(16).padStart(4, '0') +
          '  ' +
          ins.name +
          (ins.immediate === '0x' ? '' : ' ' + ins.immediate),
      )
    return
  }
  const onStep = v.trace ? (step: Step) => console.error(json(step)) : undefined
  const block = v.block ? loadBlock(v.block) : undefined
  const opts = {
    block,
    caller: v.caller,
    value: quantity(v.value ?? 0),
    gasLimit: quantity(v.gas ?? 30000000),
    onStep,
  }
  let result
  switch (command) {
    case 'run':
      result = vm.runCode({
        ...opts,
        code: input,
        address: v.address,
        data: v.data,
        static: v.static,
      })
      break
    case 'call':
      result = vm.call({ ...opts, to: input, data: v.data, static: v.static })
      break
    case 'deploy':
      result = vm.deploy({ ...opts, initCode: input })
      break
    case 'tx':
      result = vm.runSignedTransaction(input, { onStep, block })
      break
    default:
      throw new Error('Unknown command. See --help.')
  }
  console.log(json({ ...result, accounts: v.dump ? vm.snapshot() : undefined }))
  if (result.status !== 'success') process.exitCode = 1
}
try {
  main()
} catch (e) {
  if (e instanceof Error && 'code' in e && e.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
    e.message = e.message.split('. To specify a positional argument')[0] + `\nRun ${cliName} --help for usage.`
  }
  console.error(e instanceof Error ? e.message : String(e))
  process.exitCode = 2
}
