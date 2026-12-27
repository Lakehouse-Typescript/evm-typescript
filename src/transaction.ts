import { decodeSetCode } from './set-code.js'
import { Transaction as Envelope, authorization } from 'micro-eth-signer'
import { address, bytes, hex, MAX_NONCE, min, uint, words, type Bytes, type Hex } from './bytes.js'
import { alive, Transaction } from './state.js'
import type { Context, TransactionOptions } from './types.js'

export function decodeTransaction(
  input: Bytes,
  context: Pick<Context, 'block' | 'commit' | 'onStep'> = {},
): TransactionOptions {
  const rawBytes = bytes(input)
  if (rawBytes[0] === 4)
    return {
      ...decodeSetCode(rawBytes),
      block: context.block,
      commit: context.commit,
      onStep: context.onStep,
    }
  const tx = Envelope.fromBytes(rawBytes)
  if (!tx.isSigned || !tx.verifySignature()) throw new Error('Invalid transaction signature')
  const raw = tx.raw
  return {
    block: context.block,
    commit: context.commit,
    onStep: context.onStep,
    caller: tx.sender,
    nonce: raw.nonce,
    chainId: raw.chainId,
    gasLimit: raw.gasLimit,
    to: raw.to && raw.to !== '0x' ? raw.to : undefined,
    value: raw.value,
    data: raw.data,
    ...('gasPrice' in raw
      ? { gasPrice: raw.gasPrice }
      : { maxFeePerGas: raw.maxFeePerGas, maxPriorityFeePerGas: raw.maxPriorityFeePerGas }),
    ...('accessList' in raw
      ? {
          accessList: raw.accessList.map((item) => ({
            address: item.address,
            storageKeys: item.storageKeys.map(BigInt),
          })),
        }
      : {}),
    ...('blobVersionedHashes' in raw
      ? { blobHashes: raw.blobVersionedHashes.map(BigInt), maxFeePerBlobGas: raw.maxFeePerBlobGas }
      : {}),
  }
}
function authorize(tx: Transaction, opts: TransactionOptions) {
  const chain = opts.block?.chainId ?? 1n
  for (const item of opts.authorizationList ?? []) {
    uint(item.chainId)
    uint(item.nonce, MAX_NONCE)
    uint(item.r)
    uint(item.s)
    const destination = address(item.address)
    if (!Number.isInteger(item.yParity) || item.yParity < 0 || item.yParity > 255)
      throw new Error('Invalid authorization parity')
    if (
      item.yParity > 1 ||
      (item.chainId !== 0n && item.chainId !== chain) ||
      item.nonce === MAX_NONCE
    )
      continue
    let authority: Hex
    try {
      authority = address(authorization.getAuthority({ ...item, address: destination }))
    } catch {
      continue
    }
    tx.warm.add(authority)
    const current = tx.state.get(authority)
    if (current?.code.length && !isDelegation(current.code)) continue
    if ((current?.nonce ?? 0n) !== item.nonce) continue
    if (alive(current)) tx.refund += 12500n
    tx.change(authority, {
      nonce: item.nonce + 1n,
      code: bytes(BigInt(destination) ? 'ef0100' + destination.slice(2) : ''),
    })
  }
}
export function isDelegation(code: Uint8Array) {
  return code.length === 23 && hex(code.subarray(0, 3)) === '0xef0100'
}
export function prepare(tx: Transaction, opts: TransactionOptions, caller: Hex, data: Uint8Array) {
  const { fork } = tx,
    { block = {}, gasLimit: limit, authorizationList: auth, blobHashes: blobs } = opts
  const modern = fork === 'prague' || fork === 'osaka',
    creation = opts.to === undefined
  const sender = tx.state.get(caller),
    nonce = sender?.nonce ?? 0n
  if (sender?.code.length && !(modern && isDelegation(sender.code)))
    throw new Error('Sender has contract code')
  if (nonce === MAX_NONCE || nonce !== (opts.nonce ?? nonce))
    throw new Error('Invalid transaction nonce')
  if (opts.chainId !== undefined && opts.chainId !== (block.chainId ?? 1n))
    throw new Error('Wrong chain ID')
  if (limit > (block.gasLimit ?? 30000000n) || (fork === 'osaka' && limit > 16777216n))
    throw new Error('Transaction gas limit exceeded')
  if (auth && (!modern || !auth.length || creation || blobs))
    throw new Error('Invalid authorization list')
  if (
    blobs &&
    (creation ||
      fork === 'shanghai' ||
      !blobs.length ||
      blobs.length > (fork === 'prague' ? 9 : 6) ||
      blobs.some((h) => h >> 248n !== 1n))
  )
    throw new Error('Invalid blob hashes')
  if ((blobs === undefined) !== (opts.maxFeePerBlobGas === undefined))
    throw new Error('Expected blob hashes and fee cap together')
  if (
    opts.gasPrice !== undefined &&
    (opts.maxFeePerGas !== undefined || opts.maxPriorityFeePerGas !== undefined || auth || blobs)
  )
    throw new Error('Conflicting transaction fee fields')
  const base = uint(block.baseFee ?? 0n),
    cap = uint(opts.gasPrice ?? opts.maxFeePerGas ?? base)
  const tip = uint(opts.maxPriorityFeePerGas ?? 0n)
  if (cap < base || tip > cap) throw new Error('Invalid transaction fee cap')
  const price = opts.gasPrice ?? min(cap, base + tip)
  const blobGas = 131072n * BigInt(blobs?.length ?? 0)
  const blobPrice = uint(block.blobBaseFee ?? 1n),
    blobCap = uint(opts.maxFeePerBlobGas ?? 0n)
  if (blobGas && blobPrice > blobCap) throw new Error('Insufficient blob fee cap')
  let tokens = 0n
  for (const b of data) tokens += b ? 4n : 1n
  let intrinsic = 21000n + 4n * tokens + 25000n * BigInt(auth?.length ?? 0)
  if (creation) intrinsic += 32000n + 2n * words(BigInt(data.length))
  for (const entry of opts.accessList ?? [])
    intrinsic += 2400n + 1900n * BigInt(entry.storageKeys?.length ?? 0)
  const floor = modern ? 21000n + 10n * tokens : 0n
  if (limit < intrinsic || limit < floor) throw new Error('Insufficient intrinsic gas')
  const balance = tx.balance(caller)
  if (balance < limit * cap + blobGas * blobCap + (opts.value ?? 0n))
    throw new Error('Insufficient transaction funds')
  const blobFee = blobGas * blobPrice
  tx.change(caller, { nonce: nonce + 1n, balance: balance - limit * price - blobFee })
  tx.options.gasPrice = price
  authorize(tx, opts)
  return {
    gas: limit - intrinsic,
    settle(left: bigint) {
      const used = limit - left,
        discount = min(used / 5n, tx.refund)
      const gasUsed = used - discount < floor ? floor : used - discount,
        gasLeft = limit - gasUsed
      if (gasLeft * price) tx.change(caller, { balance: tx.balance(caller) + gasLeft * price })
      if (price > base)
        tx.change(tx.coinbase, { balance: tx.balance(tx.coinbase) + gasUsed * (price - base) })
      return {
        gasUsed,
        gasLeft,
        calldataFloor: floor,
        refundApplied: used > gasUsed ? used - gasUsed : 0n,
        fee: gasUsed * price + blobFee,
        effectiveGasPrice: price,
        intrinsicGas: intrinsic,
        blobGasUsed: blobGas,
      }
    },
  }
}
