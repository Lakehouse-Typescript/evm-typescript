import { secp256k1 } from '@noble/curves/secp256k1.js'
import { p256 } from '@noble/curves/nist.js'
import { bls12_381 } from '@noble/curves/bls12-381.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { ripemd160 } from '@noble/hashes/legacy.js'
import { concatBytes } from '@noble/hashes/utils.js'
import { KZG } from 'micro-eth-signer/kzg.js'
import { trustedSetup } from '@paulmillr/trusted-setups/fast-kzg.js'
import { EMPTY, hex, integer, keccak, min, padded, word, words } from './bytes.js'
import { power } from './arithmetic.js'
import { blake2f } from './blake.js'
import { curveOp } from './curves.js'
import { ExecutionError, type Fork } from './types.js'
type Charge = (amount: bigint) => void
function invalid(): never {
  throw new ExecutionError('invalid precompile input')
}
function modexp(data: Uint8Array, osaka: boolean, charge: Charge) {
  const length = (i: number) => integer(padded(data, i, 32))
  const b = length(0),
    e = length(32),
    m = length(64),
    width = b > m ? b : m
  if (osaka && (width > 1024n || e > 1024n)) invalid()
  const head = integer(padded(data, Number(96n + b), Number(min(e, 32n))))
  const high = BigInt(head.toString(2).length - 1)
  const iterations = high + (e > 32n ? (e - 32n) * (osaka ? 16n : 8n) : 0n)
  const square = ((width + 7n) / 8n) ** 2n
  const complexity = osaka ? (width <= 32n ? 16n : 2n * square) : square
  const gas = (complexity * (iterations || 1n)) / (osaka ? 1n : 3n)
  const floor = osaka ? 500n : 200n
  charge(gas < floor ? floor : gas)
  if (!m) return EMPTY
  if (m > 0x7fffffffn) throw new RangeError('MODEXP exceeds host limit')
  const modulus = integer(padded(data, Number(96n + b + e), Number(m)))
  if (!modulus) return new Uint8Array(Number(m))
  const base = integer(padded(data, 96, Number(b)))
  const exponent = integer(padded(data, Number(96n + b), Number(e)))
  return word(power(base, exponent, modulus), Number(m))
}
let kzg: KZG | undefined
export function precompile(id: number, data: Uint8Array, fork: Fork, charge: Charge): Uint8Array {
  const n = words(BigInt(data.length))
  switch (id) {
    case 1: {
      charge(3000n)
      const input = padded(data, 0, 128),
        v = integer(input.subarray(32, 64))
      if (v !== 27n && v !== 28n) return EMPTY
      try {
        const signature = secp256k1.Signature.fromBytes(input.subarray(64)).addRecoveryBit(
          Number(v - 27n),
        )
        const pub = signature.recoverPublicKey(input.subarray(0, 32)).toBytes(false)
        return concatBytes(new Uint8Array(12), keccak(pub.subarray(1)).subarray(12))
      } catch {
        return EMPTY
      }
    }
    case 2:
      charge(60n + 12n * n)
      return sha256(data)
    case 3:
      charge(600n + 120n * n)
      return concatBytes(new Uint8Array(12), ripemd160(data))
    case 4:
      charge(15n + 3n * n)
      return data.slice()
    case 5:
      return modexp(data, fork === 'osaka', charge)
    case 9: {
      if (data.length !== 213 || data[212] > 1) invalid()
      const rounds = integer(data.subarray(0, 4))
      charge(rounds)
      return blake2f(data, Number(rounds))
    }
    case 10: {
      charge(50000n)
      if (data.length !== 192) invalid()
      const commitment = data.subarray(96, 144),
        hash = sha256(commitment)
      hash[0] = 1
      if (hex(hash) !== hex(data.subarray(0, 32))) invalid()
      kzg ??= new KZG(trustedSetup)
      if (
        !kzg.verifyProof(
          hex(commitment),
          hex(data.subarray(32, 64)),
          hex(data.subarray(64, 96)),
          hex(data.subarray(144)),
        )
      )
        invalid()
      return concatBytes(word(4096n), word(bls12_381.fields.Fr.ORDER))
    }
    case 256: {
      charge(6900n)
      if (data.length !== 160) return EMPTY
      try {
        const ok = p256.verify(
          data.subarray(32, 96),
          data.subarray(0, 32),
          concatBytes(Uint8Array.of(4), data.subarray(96)),
          { lowS: false, prehash: false },
        )
        return ok ? word(1n) : EMPTY
      } catch {
        return EMPTY
      }
    }
    default:
      try {
        return curveOp(id, data, charge)
      } catch (e) {
        if (e instanceof ExecutionError) throw e
        return invalid()
      }
  }
}
