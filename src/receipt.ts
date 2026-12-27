import { RLP } from '@ethereumjs/rlp'
import { concatBytes } from '@noble/hashes/utils.js'
import { bytes, keccak, uint, word } from './bytes.js'
import type { Log, Result } from './types.js'

export function logsBloom(logs: readonly Log[]) {
  const bloom = new Uint8Array(256)
  function insert(value: Uint8Array) {
    const hash = keccak(value)
    for (let i = 0; i < 6; i += 2) {
      const bit = ((hash[i] << 8) | hash[i + 1]) & 2047
      bloom[255 - (bit >> 3)] |= 1 << (bit & 7)
    }
  }
  for (const log of logs) {
    insert(bytes(log.address))
    for (const topic of log.topics) insert(word(topic))
  }
  return bloom
}
export function encodeReceipt(
  result: Pick<Result, 'logs' | 'status' | 'gasUsed'>,
  type = 0,
  cumulativeGasUsed = result.gasUsed,
) {
  if (!Number.isInteger(type) || type < 0 || type > 4)
    throw new RangeError('Invalid transaction type')
  const data = RLP.encode([
    result.status === 'success' ? 1 : 0,
    uint(cumulativeGasUsed),
    logsBloom(result.logs),
    result.logs.map((l) => [bytes(l.address), l.topics.map((t) => word(t)), l.data]),
  ])
  return type === 0 ? data : concatBytes(Uint8Array.of(type), data)
}
