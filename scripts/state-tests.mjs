// Run extracted Ethereum state or transaction fixtures locally.
import { readFileSync, statSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { computeSortedTrieRoot } from '@ethereumjs/mpt'
import { RLP } from '@ethereumjs/rlp'
import {
  EVM,
  address,
  bytes,
  decodeTransaction,
  encodeReceipt,
  forks,
  hex,
  integer,
  keccak,
  word,
} from '../dist/index.js'

function trie(entries) {
  entries.sort((a, b) => Buffer.compare(a[0], b[0]))
  return computeSortedTrieRoot(
    entries.map((x) => x[0]),
    entries.map((x) => x[1]),
  )
}
function root(state) {
  return hex(
    trie(
      [...state].map(([a, v]) => {
        const storage = trie(
          [...v.storage].map(([k, value]) => [keccak(word(k)), RLP.encode(value)]),
        )
        return [keccak(bytes(a)), RLP.encode([v.nonce, v.balance, storage, keccak(v.code)])]
      }),
    ),
  )
}
function blobFee(excess, fork) {
  const denom = fork === 'cancun' ? 3338477n : 5007716n
  let term = denom,
    sum = 0n
  for (let i = 1n; term; i++) {
    sum += term
    term = (term * excess) / (denom * i)
    if (i > 10000n) throw new Error('Blob fee exceeds fixture limit')
  }
  return sum / denom
}
function* files(path) {
  if (statSync(path).isFile()) {
    if (path.endsWith('.json')) yield path
    return
  }
  for (const name of readdirSync(path).sort()) yield* files(join(path, name))
}
function accounts(pre) {
  return Object.fromEntries(
    Object.entries(pre).map(([a, v]) => [
      a,
      {
        code: v.code,
        balance: BigInt(v.balance),
        nonce: BigInt(v.nonce),
        storage: Object.fromEntries(Object.entries(v.storage).map(([k, v]) => [k, BigInt(v)])),
      },
    ]),
  )
}
const cache = new Map()
const history = new Map()
function blockHashes(number) {
  // The fixture convention derives recent block hashes from their decimal heights.
  if (!history.has(number)) {
    const hashes = new Map()
    for (let i = number - 1n; i >= 0n && i >= number - 256n; i--)
      hashes.set(i, integer(keccak(new TextEncoder().encode(String(i)))))
    history.set(number, hashes)
  }
  return history.get(number)
}
function run(fork, { env, pre }, post) {
  const block = {
    coinbase: env.currentCoinbase,
    gasLimit: BigInt(env.currentGasLimit),
    number: BigInt(env.currentNumber),
    timestamp: BigInt(env.currentTimestamp),
    prevRandao: BigInt(env.currentRandom ?? 0),
    baseFee: BigInt(env.currentBaseFee ?? 0),
    blobBaseFee: blobFee(BigInt(env.currentExcessBlobGas ?? 0), fork),
  }
  block.blockHashes = blockHashes(block.number)
  const vm = new EVM({ fork, accounts: accounts(pre) })
  let result
  try {
    let opts = cache.get(post.txbytes)
    if (!opts) {
      opts = decodeTransaction(post.txbytes)
      if (cache.size >= 1000) cache.clear()
      cache.set(post.txbytes, opts)
    }
    result = vm.runTransaction({ ...opts, block })
  } catch (e) {
    if (!post.expectException) throw e
    if (e instanceof TypeError || e instanceof ReferenceError) throw e
  }
  if (post.expectException && result) throw new Error('Expected rejection ' + post.expectException)
  if (post.receipt) {
    const type = bytes(post.txbytes)[0]
    const encoded = encodeReceipt(result, type >= 0xc0 ? 0 : type)
    if (hex(encoded) !== post.receipt.rlp)
      throw new Error(
        'Receipt mismatch, gas ' +
          result.gasUsed +
          ' expected ' +
          BigInt(post.receipt.cumulativeGasUsed),
      )
  }
  const hash = root(vm.snapshot())
  const logs = hex(
    keccak(
      RLP.encode(
        (result?.logs ?? []).map((l) => [bytes(l.address), l.topics.map((t) => word(t)), l.data]),
      ),
    ),
  )
  if (hash !== post.hash || logs !== post.logs) {
    if (process.env.DEBUG_STATE) {
      console.error('gas', result?.gasUsed, 'status', result?.status, result?.error)
      for (const [a, v] of vm.snapshot()) {
        const exp = post.state?.[a]
        if (
          !exp ||
          v.balance !== BigInt(exp.balance) ||
          v.nonce !== BigInt(exp.nonce) ||
          hex(v.code) !== exp.code ||
          v.storage.size !== Object.keys(exp.storage).length ||
          Object.entries(exp.storage).some(([k, x]) => v.storage.get(BigInt(k)) !== BigInt(x))
        )
          console.error(a, v, exp)
      }
    }
    throw new Error((hash !== post.hash ? 'state' : 'logs') + ' mismatch')
  }
}
function checkTransaction(fork, fixture, expected) {
  // Transaction fixtures have no pre-state. Supply funds and the matching nonce
  // so the VM can evaluate the envelope and fork-specific validity rules.
  let decoded, result
  try {
    decoded = decodeTransaction(fixture.txbytes)
    const vm = new EVM({
      fork,
      accounts: {
        [decoded.caller]: { balance: (1n << 256n) - 1n, nonce: decoded.nonce },
      },
    })
    result = vm.runTransaction(decoded)
  } catch (error) {
    if (!expected.exception || error instanceof ReferenceError) throw error
    return
  }
  if (expected.exception) throw new Error('Expected rejection ' + expected.exception)
  if (address(decoded.caller) !== expected.sender) throw new Error('Sender mismatch')
  if (hex(keccak(bytes(fixture.txbytes))) !== expected.hash)
    throw new Error('Transaction hash mismatch')
  if (result.intrinsicGas !== BigInt(expected.intrinsicGas))
    throw new Error('Intrinsic gas mismatch')
}
const [path, filter = '', shard = '0', count = '1'] = process.argv.slice(2)
if (!path) throw new Error('Pass a fixture directory or JSON file')
if (!Number.isInteger(+shard) || !Number.isInteger(+count) || +shard < 0 || +shard >= +count)
  throw new Error('Expected a zero-based shard index and positive shard count')
const totals = {},
  failures = {},
  only = new RegExp(filter)
let index = 0
for (const file of files(path)) {
  if (index++ % Number(count) !== Number(shard)) continue
  if (process.env.TRACE_FIXTURES) console.error(file)
  for (const [name, fixture] of Object.entries(JSON.parse(readFileSync(file, 'utf8')))) {
    if (!only.test(name)) continue
    for (const [hf, expected] of Object.entries(fixture.post ?? fixture.result)) {
      const posts = fixture.post ? expected : [expected]
      const fork = hf.toLowerCase()
      if (!forks.includes(fork)) continue
      for (const post of posts) {
        totals[fork] = (totals[fork] ?? 0) + 1
        try {
          if (fixture.post) run(fork, fixture, post)
          else checkTransaction(fork, fixture, post)
        } catch (e) {
          failures[fork] = (failures[fork] ?? 0) + 1
          console.error(JSON.stringify({ file, name, error: e.message }))
          process.exitCode = 1
        }
      }
    }
  }
}
console.log(JSON.stringify({ totals, failures }))
if (!Object.keys(totals).length && count === '1') throw new Error('No matching fixtures')
