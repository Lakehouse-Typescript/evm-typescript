import type { Address, Bytes, Hex } from './bytes.js'
export const forks = Object.freeze(['shanghai', 'cancun', 'prague', 'osaka'] as const)
export type Fork = (typeof forks)[number]
export type AccountInput = {
  balance?: bigint
  nonce?: bigint
  code?: Bytes
  storage?: ReadonlyMap<bigint, bigint> | Record<string, bigint>
}
export type Account = {
  balance: bigint
  nonce: bigint
  code: Uint8Array
  storage: Map<bigint, bigint>
}
export type State = Map<Hex, Account>
export type BlockContext = {
  number?: bigint
  timestamp?: bigint
  gasLimit?: bigint
  coinbase?: Address
  prevRandao?: bigint
  baseFee?: bigint
  blobBaseFee?: bigint
  chainId?: bigint
  blockHashes?: ReadonlyMap<bigint, bigint>
}
export type Step = {
  pc: number
  opcode: number
  name: string
  gasLeft: bigint
  depth: number
  address: Hex
  stack: readonly bigint[]
  memorySize: number
}
export type AccessList = readonly { address: Address; storageKeys?: readonly bigint[] }[]
export type Context = {
  caller?: Address
  origin?: Address
  value?: bigint
  gasLimit?: bigint
  gasPrice?: bigint
  block?: BlockContext
  blobHashes?: readonly bigint[]
  accessList?: AccessList
  onStep?: (step: Step) => void
  commit?: boolean
}
export type CodeOptions = Context & {
  code: Bytes
  address?: Address
  data?: Bytes
  static?: boolean
}
export type CallOptions = Context & { to: Address; data?: Bytes; static?: boolean }
export type DeployOptions = Context & { initCode: Bytes }
export type Log = { address: Hex; topics: bigint[]; data: Uint8Array }
export type Fault =
  | 'out of gas'
  | 'invalid opcode'
  | 'invalid jump'
  | 'stack overflow'
  | 'stack underflow'
  | 'static violation'
  | 'return data out of bounds'
  | 'address collision'
  | 'invalid deployed code'
  | 'code size exceeded'
  | 'invalid precompile input'
  | 'insufficient balance'
export class ExecutionError extends Error {
  constructor(public readonly reason: Fault) {
    super(reason)
    this.name = 'ExecutionError'
  }
}
export type Result = {
  status: 'success' | 'revert' | 'exception'
  error?: Fault
  output: Uint8Array
  gasUsed: bigint
  gasLeft: bigint
  gasRefund: bigint
  logs: Log[]
  stack: bigint[]
  memory: Uint8Array
  createdAddress?: Hex
}
export type EVMOptions = {
  fork?: Fork
  accounts?: Record<string, AccountInput> | ReadonlyMap<Address, AccountInput>
}
export type Authorization = {
  chainId: bigint
  address: string
  nonce: bigint
  yParity: number
  r: bigint
  s: bigint
}
export type TransactionOptions = Omit<Context, 'origin' | 'caller' | 'gasLimit'> & {
  caller: Address
  gasLimit: bigint
  to?: Address
  data?: Bytes
  nonce?: bigint
  chainId?: bigint
  maxFeePerGas?: bigint
  maxPriorityFeePerGas?: bigint
  maxFeePerBlobGas?: bigint
  authorizationList?: readonly Authorization[]
}
export type TransactionResult = Result & {
  effectiveGasPrice: bigint
  intrinsicGas: bigint
  fee: bigint
  blobGasUsed: bigint
  calldataFloor: bigint
  refundApplied: bigint
}
