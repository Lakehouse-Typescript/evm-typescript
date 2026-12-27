import assert from 'node:assert/strict'
import test from 'node:test'
import { sha256 } from '@noble/hashes/sha2.js'
import { concatBytes } from '@noble/hashes/utils.js'
import { p256 } from '@noble/curves/nist.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { EVM, hex, integer, keccak, word } from '../dist/index.js'

test('KZG point evaluation accepts a zero polynomial and verifies its versioned hash', () => {
  const vm = new EVM()
  const infinity = new Uint8Array(48)
  infinity[0] = 0xc0
  const hash = sha256(infinity)
  hash[0] = 1
  const data = concatBytes(hash, word(0n), word(0n), infinity, infinity)
  const r = vm.call({ to: 10n, data })
  assert.equal(r.status, 'success')
  assert.equal(r.gasUsed, 50000n)
  assert.equal(integer(r.output.slice(0, 32)), 4096n)
  data[0] = 2
  assert.equal(vm.call({ to: 10n, data }).error, 'invalid precompile input')
})
test('ECRECOVER and P256VERIFY accept valid signatures', () => {
  const vm = new EVM(),
    key = word(5n),
    hash = keccak(word(10n))
  const sig = secp256k1.sign(hash, key, { format: 'recovered', prehash: false })
  const data = concatBytes(hash, word(BigInt(27 + sig[0])), sig.slice(1))
  const out = vm.call({ to: 1n, data }).output
  assert.deepEqual(out.slice(12), keccak(secp256k1.getPublicKey(key, false).slice(1)).slice(12))
  const input = concatBytes(
    hash,
    p256.sign(hash, key, { prehash: false }),
    p256.getPublicKey(key, false).slice(1),
  )
  assert.deepEqual(vm.call({ to: 256n, data: input }).output, word(1n))
  input[0] ^= 1
  assert.equal(vm.call({ to: 256n, data: input }).output.length, 0)
  assert.equal(new EVM({ fork: 'prague' }).call({ to: 256n, data: input }).gasUsed, 0n)
})
test('MODEXP fork pricing, bounds and right padding', () => {
  const data = concatBytes(word(1n), word(1n), word(1n), Uint8Array.of(2, 8, 13))
  for (const fork of ['prague', 'osaka']) {
    const vm = new EVM({ fork }),
      r = vm.call({ to: 5n, data })
    assert.equal(hex(r.output), '0x09')
    assert.equal(r.gasUsed, fork === 'prague' ? 200n : 500n)
    assert.equal(hex(vm.call({ to: 5n, data: data.slice(0, -1) }).output), '0x00')
  }
  assert.equal(new EVM().call({ to: 5n, data: word(1025n) }).status, 'exception')
})
test('invalid curve and compression inputs consume the call budget', () => {
  const vm = new EVM()
  for (const to of [6n, 7n, 8n, 9n, 10n, 11n, 12n, 13n, 14n, 15n, 16n, 17n]) {
    const r = vm.call({ to, data: 'ff', gasLimit: 100000n })
    assert.equal(r.status, 'exception')
    assert.equal(r.gasLeft, 0n)
  }
})
