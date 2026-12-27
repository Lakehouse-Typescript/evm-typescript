import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, hexToBytes, concatBytes } from '@noble/hashes/utils.js'
import { RLP } from '@ethereumjs/rlp'

export type Hex = `0x${string}`
export type Bytes = Uint8Array | string
export type Address = string | bigint
export const EMPTY = new Uint8Array()
export const MASK = (1n << 256n) - 1n
export const MAX_NONCE = (1n << 64n) - 1n
export const keccak = keccak_256
export function bytes(input: Bytes): Uint8Array {
  if (input instanceof Uint8Array) return new Uint8Array(input)
  if (typeof input !== 'string') throw new TypeError('Expected hex or Uint8Array')
  return hexToBytes(input.replace(/^0x/i, ''))
}
export function hex(input: Uint8Array): Hex {
  return `0x${bytesToHex(input)}`
}
export function integer(input: Uint8Array): bigint {
  return input.length ? BigInt(hex(input)) : 0n
}
export function uint(value: bigint, max = MASK): bigint {
  if (typeof value !== 'bigint' || value < 0n || value > max)
    throw new RangeError('Unsigned integer out of range')
  return value
}
export function word(value: bigint, width = 32): Uint8Array {
  if (!Number.isSafeInteger(width) || width < 1)
    throw new RangeError('Expected a positive byte width')
  return hexToBytes(
    uint(value, (1n << BigInt(width * 8)) - 1n)
      .toString(16)
      .padStart(width * 2, '0'),
  )
}
export function address(value: Address): Hex {
  if (typeof value === 'string' && !/^(?:0x)?[\da-f]{1,40}$/i.test(value))
    throw new TypeError('Invalid address')
  const n = typeof value === 'string' ? BigInt('0x' + value.replace(/^0x/i, '')) : value
  return `0x${uint(n, (1n << 160n) - 1n)
    .toString(16)
    .padStart(40, '0')}`
}
export function masked(n: bigint): Hex {
  return address(BigInt.asUintN(160, n))
}
export function createAddress(sender: Address, nonce: bigint): Hex {
  return hex(keccak(RLP.encode([bytes(address(sender)), uint(nonce, MAX_NONCE)])).subarray(12))
}
export function create2Address(sender: Address, salt: bigint, initCode: Bytes): Hex {
  return hex(
    keccak(
      concatBytes(Uint8Array.of(255), bytes(address(sender)), word(salt), keccak(bytes(initCode))),
    ).subarray(12),
  )
}
export function padded(source: Uint8Array, start: number, size: number): Uint8Array {
  const result = new Uint8Array(size)
  result.set(source.subarray(start, start + size))
  return result
}
export const words = (size: bigint) => (size + 31n) / 32n
export const min = (a: bigint, b: bigint) => (a < b ? a : b)
