import { RLP, type NestedUint8Array } from '@ethereumjs/rlp'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { concatBytes } from '@noble/hashes/utils.js'
import { hex, integer, keccak } from './bytes.js'
import type { TransactionOptions } from './types.js'

type Item = Uint8Array | NestedUint8Array
function list(x: Item, length?: number) {
  if (!Array.isArray(x) || (length !== undefined && x.length !== length))
    throw new Error('Invalid transaction list')
  return x
}
function field(x: Item, length?: number) {
  if (!(x instanceof Uint8Array) || (length !== undefined && x.length !== length))
    throw new Error('Invalid transaction field')
  return x
}
function num(x: Item, width = 32) {
  const b = field(x)
  if (b[0] === 0 || b.length > width) throw new Error('Invalid transaction integer')
  return integer(b)
}

// EIP-7702 signs the entire list, including authorizations that execution skips.
// Validate the outer signature here and defer inner signature checks to execution.
export function decodeSetCode(envelope: Uint8Array): TransactionOptions {
  const fields = list(RLP.decode(envelope.subarray(1)), 13)
  const [chain, nonce, tip, cap, gas, to, value, data, access, auth, v, r, s] = fields
  const parity = num(v, 1)
  const sig = new secp256k1.Signature(num(r), num(s), Number(parity))
  if (parity > 1n || sig.hasHighS()) throw new Error('Invalid transaction signature')
  const hash = keccak(concatBytes(Uint8Array.of(4), RLP.encode(fields.slice(0, 10))))
  const pub = sig.recoverPublicKey(hash).toBytes(false)
  return {
    caller: hex(keccak(pub.subarray(1)).subarray(12)),
    chainId: num(chain),
    nonce: num(nonce, 8),
    maxPriorityFeePerGas: num(tip),
    maxFeePerGas: num(cap),
    gasLimit: num(gas, 8),
    to: hex(field(to, 20)),
    value: num(value),
    data: field(data),
    accessList: list(access).map((item) => {
      const [a, keys] = list(item, 2)
      return {
        address: hex(field(a, 20)),
        storageKeys: list(keys).map((k) => integer(field(k, 32))),
      }
    }),
    authorizationList: list(auth).map((item) => {
      const [chain, a, n, v, r, s] = list(item, 6)
      return {
        chainId: num(chain),
        address: hex(field(a, 20)),
        nonce: num(n, 8),
        yParity: Number(num(v, 1)),
        r: num(r),
        s: num(s),
      }
    }),
  }
}
