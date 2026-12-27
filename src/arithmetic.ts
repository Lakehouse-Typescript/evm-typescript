import { MASK } from './bytes.js'
const signed = (n: bigint) => BigInt.asIntN(256, n)
export function power(base: bigint, exponent: bigint, modulus: bigint) {
  let result = 1n % modulus
  while (exponent) {
    if (exponent & 1n) result = (result * base) % modulus
    base = (base * base) % modulus
    exponent >>= 1n
  }
  return result
}
export function arithmetic(op: number, a: bigint, b: bigint, c: bigint): bigint {
  switch (op) {
    case 1:
      return a + b
    case 2:
      return a * b
    case 3:
      return a - b
    case 4:
      return b ? a / b : 0n
    case 5:
      return b ? signed(a) / signed(b) : 0n
    case 6:
      return b ? a % b : 0n
    case 7:
      return b ? signed(a) % signed(b) : 0n
    case 8:
      return c ? (a + b) % c : 0n
    case 9:
      return c ? (a * b) % c : 0n
    case 10:
      return power(a, b, MASK + 1n)
    case 11:
      return a >= 31n ? b : BigInt.asIntN(Number(a + 1n) * 8, b)
    case 0x10:
      return BigInt(a < b)
    case 0x11:
      return BigInt(a > b)
    case 0x12:
      return BigInt(signed(a) < signed(b))
    case 0x13:
      return BigInt(signed(a) > signed(b))
    case 0x14:
      return BigInt(a === b)
    case 0x15:
      return BigInt(!a)
    case 0x16:
      return a & b
    case 0x17:
      return a | b
    case 0x18:
      return a ^ b
    case 0x19:
      return ~a
    case 0x1a:
      return a >= 32n ? 0n : (b >> ((31n - a) * 8n)) & 255n
    case 0x1b:
      return a >= 256n ? 0n : b << a
    case 0x1c:
      return a >= 256n ? 0n : b >> a
    case 0x1d:
      return signed(b) >> (a >= 256n ? 255n : a)
    case 0x1e:
      return a === 0n ? 256n : BigInt(256 - a.toString(2).length)
    default:
      throw new Error('Unknown arithmetic operation')
  }
}
