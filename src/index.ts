export { encodeReceipt, logsBloom } from './receipt.js'
import {
  address,
  bytes,
  createAddress,
  EMPTY,
  MAX_NONCE,
  uint,
  type Address,
  type Bytes,
} from './bytes.js'
import { execute, Frame, resolveCode } from './frame.js'
import { account, clone, Transaction } from './state.js'
import { decodeTransaction, prepare } from './transaction.js'
import {
  forks,
  type AccountInput,
  type CallOptions,
  type CodeOptions,
  type Context,
  type DeployOptions,
  type EVMOptions,
  type Fork,
  type Result,
  type State,
  type TransactionOptions,
  type TransactionResult,
} from './types.js'
export {
  address,
  bytes,
  hex,
  integer,
  word,
  keccak,
  createAddress,
  create2Address,
  type Address,
  type Bytes,
  type Hex,
} from './bytes.js'
export { disassemble, opcodeName, type Instruction } from './opcodes.js'
export { decodeTransaction } from './transaction.js'
export * from './types.js'

export class EVM {
  readonly fork: Fork
  #state: State = new Map()
  #running = false
  constructor(options: EVMOptions = {}) {
    this.fork = options.fork ?? 'osaka'
    if (!forks.includes(this.fork)) throw new TypeError('Unsupported fork')
    const accounts =
      options.accounts instanceof Map ? options.accounts : Object.entries(options.accounts ?? {})
    for (const [a, input] of accounts) this.setAccount(a, input)
  }
  getAccount(a: Address) {
    const current = this.#state.get(address(a))
    return current && account(current)
  }
  setAccount(a: Address, input: AccountInput) {
    if (this.#running) throw new Error('Execution in progress')
    this.#state.set(address(a), account(input))
  }
  snapshot(): State {
    return clone(this.#state)
  }
  restore(state: State) {
    if (this.#running) throw new Error('Execution in progress')
    this.#state = clone(state)
  }
  runCode(options: CodeOptions): Result {
    return this.#run('code', options)
  }
  call(options: CallOptions): Result {
    return this.#run('call', options)
  }
  deploy(options: DeployOptions): Result {
    return this.#run('deploy', options)
  }
  runTransaction(options: TransactionOptions): TransactionResult {
    return this.#run('transaction', options) as TransactionResult
  }
  runSignedTransaction(input: Bytes, context: Pick<Context, 'block' | 'commit' | 'onStep'> = {}) {
    return this.runTransaction(decodeTransaction(input, context))
  }
  #run(
    kind: 'code' | 'call' | 'deploy' | 'transaction',
    input: CodeOptions | CallOptions | DeployOptions | TransactionOptions,
  ): Result {
    if (this.#running) throw new Error('Execution in progress')
    this.#running = true
    try {
      const state = new Map(this.#state)
      const opts = { ...input, block: { ...input.block }, blobHashes: input.blobHashes?.slice() }
      if (opts.block.blockHashes) opts.block.blockHashes = new Map(opts.block.blockHashes)
      const caller = address(opts.caller ?? 0n),
        value = uint(opts.value ?? 0n),
        limit = uint(opts.gasLimit ?? 30000000n, MAX_NONCE)
      const creation =
        kind === 'deploy' || (kind === 'transaction' && (!('to' in opts) || opts.to === undefined))
      const nonce = state.get(caller)?.nonce ?? 0n
      const target = creation
        ? createAddress(caller, nonce)
        : kind === 'code'
          ? address((opts as CodeOptions).address ?? 0x1000n)
          : address((opts as CallOptions).to)
      const data = bytes('initCode' in opts ? opts.initCode : (opts.data ?? EMPTY))
      if (creation && data.length > 49152) throw new RangeError('Initcode exceeds 49152 bytes')
      const isStatic = 'static' in opts && !!opts.static
      if (isStatic && value && kind === 'call') throw new Error('Static call cannot transfer value')
      if (kind === 'transaction' && (opts.caller === undefined || opts.gasLimit === undefined))
        throw new TypeError('Transaction requires caller and gasLimit')
      if (kind === 'transaction') Object.assign(opts, { origin: caller })
      for (const field of [
        'number',
        'timestamp',
        'gasLimit',
        'prevRandao',
        'baseFee',
        'blobBaseFee',
        'chainId',
      ] as const) {
        const n = opts.block[field]
        if (n !== undefined) uint(n)
      }
      if (opts.gasPrice !== undefined) uint(opts.gasPrice)
      for (const hash of opts.blobHashes ?? []) uint(hash)
      for (const [height, hash] of opts.block.blockHashes ?? []) {
        uint(height)
        uint(hash)
      }
      const tx = new Transaction(state, this.fork, opts, caller, target)
      const fees =
        kind === 'transaction' ? prepare(tx, opts as TransactionOptions, caller, data) : undefined
      if (kind === 'deploy') {
        if (nonce === MAX_NONCE) throw new RangeError('Nonce overflow')
        if (tx.balance(caller) < value) throw new RangeError('Insufficient balance')
        tx.change(caller, { nonce: nonce + 1n })
      }
      const resolved = creation
        ? { code: data }
        : kind === 'code'
          ? { code: bytes((opts as CodeOptions).code) }
          : resolveCode(tx, target)
      if ('delegate' in resolved && resolved.delegate) tx.warm.add(resolved.delegate)
      const root = new Frame(
        tx,
        {
          ...resolved,
          address: target,
          caller,
          value,
          data: creation ? EMPTY : data,
          depth: 0,
          static: isStatic,
          transfer: kind !== 'code',
          create: creation,
        },
        fees?.gas ?? limit,
      )
      execute(root)
      const receipt = fees?.settle(root.gas)
      for (const a of tx.destroyed) state.delete(a)
      if (opts.commit !== false) this.#state = state
      return {
        status: root.status,
        error: root.error,
        output: root.output,
        gasUsed: limit - root.gas,
        gasLeft: root.gas,
        gasRefund: tx.refund,
        stack: root.stack,
        memory: root.memory,
        logs: tx.logs,
        createdAddress: creation && root.status === 'success' ? target : undefined,
        ...receipt,
      }
    } finally {
      this.#running = false
    }
  }
}
export function runCode(options: CodeOptions & EVMOptions) {
  return new EVM(options).runCode(options)
}
