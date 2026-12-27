import test from 'node:test'
import assert from 'node:assert/strict'
import { Transaction, authorization, addr } from 'micro-eth-signer'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { concatBytes } from '@noble/hashes/utils.js'
import { RLP } from '@ethereumjs/rlp'
import {
  EVM,
  address,
  bytes,
  hex,
  word,
  integer,
  keccak,
  encodeReceipt,
  decodeTransaction,
  logsBloom,
} from '../dist/index.js'

const caller = address(0x1111n),
  to = address(0x2222n),
  coinbase = address(0x3333n)
const opts = {
  caller,
  to,
  block: { coinbase, baseFee: 3n },
  maxFeePerGas: 10n,
  maxPriorityFeePerGas: 2n,
  gasLimit: 100000n,
}
const balance = 10n ** 18n
function setup(code = '00') {
  return new EVM({ accounts: { [caller]: { balance }, [to]: { code } } })
}
test('fees, refunds and nonce changes survive a top-level revert', () => {
  const vm = setup('60015f555f5fa05f5ffd')
  const r = vm.runTransaction({ ...opts, value: 5000n })
  assert.equal(r.status, 'revert')
  assert.equal(r.effectiveGasPrice, 5n)
  assert.equal(r.fee, r.gasUsed * 5n)
  assert.equal(vm.getAccount(caller).balance, balance - r.fee)
  assert.equal(vm.getAccount(caller).nonce, 1n)
  assert.equal(vm.getAccount(coinbase).balance, r.gasUsed * 2n)
  assert.equal(vm.getAccount(to).storage.size, 0)
  assert.equal(vm.getAccount(to).balance, 0n)
  assert.equal(r.logs.length, 0)
})
test('invalid transactions leave all accounts intact', () => {
  const vm = setup(),
    before = vm.snapshot()
  for (const patch of [
    { nonce: 1n },
    { chainId: 2n },
    { value: balance },
    { gasLimit: 20000n },
    { gasLimit: 16777217n },
    { maxFeePerGas: 2n },
    { gasPrice: 4n },
    { blobHashes: [] },
    { authorizationList: [] },
  ]) {
    assert.throws(() => vm.runTransaction({ ...opts, ...patch }))
    assert.deepEqual(vm.snapshot(), before)
  }
})
test('Prague floor, access list charges and refund cap', () => {
  const floored = setup().runTransaction({ ...opts, data: '00fe' })
  assert.equal(floored.gasUsed, 21050n)
  assert.equal(floored.calldataFloor, 21050n)
  assert.equal(floored.refundApplied, 0n)
  const vm = setup('5f5450')
  const r = vm.runTransaction({ ...opts, accessList: [{ address: to, storageKeys: [0n] }] })
  assert.equal(r.intrinsicGas, 25300n)
  assert.equal(r.gasUsed, 25404n)
  const restore = setup('60015f555f5f55').runTransaction(opts)
  assert.equal(restore.gasRefund, 19900n)
  assert.equal(restore.refundApplied, 43209n / 5n)
  assert.equal(restore.gasUsed, 43209n - restore.refundApplied)
})
test('blob fees and versioned hashes are charged independently of execution gas', () => {
  const hash = 1n << 248n
  const r = setup('5f494a').runTransaction({
    ...opts,
    block: { ...opts.block, blobBaseFee: 4n },
    blobHashes: [hash],
    maxFeePerBlobGas: 8n,
  })
  assert.deepEqual(r.stack, [hash, 4n])
  assert.equal(r.blobGasUsed, 131072n)
  assert.equal(r.fee, r.gasUsed * 5n + 131072n * 4n)
})
test('signed transaction decoding, transaction replay rejection and receipt encoding', () => {
  const key = word(1n)
  const signed = Transaction.prepare(
    {
      type: 'eip1559',
      chainId: 1n,
      to,
      nonce: 0n,
      gasLimit: 100000n,
      maxFeePerGas: 10n,
      maxPriorityFeePerGas: 2n,
      value: 77n,
    },
    false,
  ).signBy(key, false)
  const vm = new EVM({ accounts: { [signed.sender]: { balance }, [to]: { code: '602a5f5fa1' } } })
  const r = vm.runSignedTransaction(signed.toHex(), { block: opts.block })
  assert.equal(r.status, 'success')
  assert.equal(vm.getAccount(to).balance, 77n)
  assert.throws(() => vm.runSignedTransaction(signed.toHex()), /nonce/)
  const wire = encodeReceipt(r, 2)
  assert.equal(wire[0], 2)
  const [status, gas, bloom, logs] = RLP.decode(wire.subarray(1))
  assert.equal(integer(status), 1n)
  assert.equal(integer(gas), r.gasUsed)
  assert.deepEqual(bloom, logsBloom(r.logs))
  assert.equal(bloom.length, 256)
  assert.deepEqual(logs, [[bytes(to), [word(42n)], new Uint8Array()]])
  assert.throws(() => decodeTransaction(signed.removeSignature().toHex()))
})
test('invalid inner parity and maximum nonce skip only the authorization', () => {
  const key = word(2n),
    sender = addr.fromPrivateKey(key)
  for (const [nonce, parity] of [
    [0n, 255n],
    [(1n << 64n) - 1n, 0n],
  ]) {
    const fields = [
      1n,
      0n,
      0n,
      1n,
      100000n,
      bytes(to),
      0n,
      '0x',
      [],
      [[1n, bytes(to), nonce, parity, 1n, 1n]],
    ]
    const prefix = Uint8Array.of(4)
    const hash = keccak(concatBytes(prefix, RLP.encode(fields)))
    const signature = secp256k1.sign(hash, key, { prehash: false, format: 'recovered' })
    const envelope = concatBytes(
      prefix,
      RLP.encode([
        ...fields,
        signature[0],
        integer(signature.slice(1, 33)),
        integer(signature.slice(33)),
      ]),
    )
    const vm = new EVM({ accounts: { [sender]: { balance } } })
    const result = vm.runSignedTransaction(envelope)
    assert.equal(result.status, 'success')
    assert.equal(result.intrinsicGas, 46000n)
    assert.equal(vm.getAccount(sender).nonce, 1n)
    assert.equal(vm.snapshot().size, 1)
  }
})
test('a valid authorization survives a delegated revert', () => {
  const key = word(3n),
    authority = addr.fromPrivateKey(key)
  const auth = authorization.sign({ address: to, nonce: 0n, chainId: 1n }, key, false)
  const vm = setup('60015f555f5ffd')
  const result = vm.runTransaction({ ...opts, to: authority, authorizationList: [auth] })
  assert.equal(result.status, 'revert')
  assert.equal(hex(vm.getAccount(authority).code), '0xef0100' + to.slice(2))
  assert.equal(vm.getAccount(authority).nonce, 1n)
  assert.equal(vm.getAccount(authority).storage.size, 0)
})
