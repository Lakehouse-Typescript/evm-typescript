import { arithmetic } from './arithmetic.js'
import {
  EMPTY,
  MAX_NONCE,
  createAddress,
  create2Address,
  hex,
  integer,
  keccak,
  masked,
  min,
  padded,
  word,
  words,
  type Hex,
} from './bytes.js'
import { jumpDestinations, opcodeName, pushSize } from './opcodes.js'
import { precompile } from './precompiles.js'
import { alive, Transaction } from './state.js'
import { ExecutionError, type Result, type Fault } from './types.js'

type Message = {
  address: Hex
  caller: Hex
  value: bigint
  data: Uint8Array
  code: Uint8Array
  static: boolean
  depth: number
  transfer?: boolean
  create?: boolean
  precompile?: number
}
export function resolveCode(tx: Transaction, a: Hex) {
  const code = tx.state.get(a)?.code ?? EMPTY
  if (
    (tx.fork === 'prague' || tx.fork === 'osaka') &&
    code.length === 23 &&
    code[0] === 239 &&
    code[1] === 1 &&
    code[2] === 0
  ) {
    const delegate = hex(code.subarray(3))
    return { delegate, code: tx.state.get(delegate)?.code ?? EMPTY }
  }
  return { code, precompile: tx.precompiles.has(a) ? Number(BigInt(a)) : undefined }
}

export class Frame {
  stack: bigint[] = []
  memory: Uint8Array = EMPTY
  output: Uint8Array = EMPTY
  returnData: Uint8Array = EMPTY
  status: Result['status'] = 'success'
  error?: Fault
  pc = 0
  private destinations?: Set<number>
  private buffer: Uint8Array = EMPTY
  constructor(
    readonly tx: Transaction,
    readonly msg: Message,
    public gas: bigint,
  ) {}
  private fail(reason: Fault): never {
    throw new ExecutionError(reason)
  }
  private charge = (amount: bigint) => {
    if (amount > this.gas) this.fail('out of gas')
    this.gas -= amount
  }
  private pop() {
    const n = this.stack.pop()
    if (n === undefined) this.fail('stack underflow')
    return n
  }
  private push(n: bigint) {
    if (this.stack.length === 1024) this.fail('stack overflow')
    this.stack.push(BigInt.asUintN(256, n))
  }
  private mutable() {
    if (this.msg.static) this.fail('static violation')
  }
  private expand(start: bigint, size: bigint) {
    if (!size) return 0
    const count = words(start + size),
      old = BigInt(this.memory.length / 32)
    if (count > old) {
      this.charge((count - old) * 3n + (count * count) / 512n - (old * old) / 512n)
      const next = Number(count * 32n)
      if (next > 0x7fffffff) throw new RangeError('EVM memory exceeds host limit')
      if (next > this.buffer.length) {
        const buf = new Uint8Array(Math.max(next, this.buffer.length * 2))
        buf.set(this.memory)
        this.buffer = buf
      }
      this.memory = this.buffer.subarray(0, next)
    }
    return Number(start)
  }
  private read(start: bigint, size: bigint) {
    const i = this.expand(start, size)
    return this.memory.slice(i, i + Number(size))
  }
  private copy(source: Uint8Array, strict = false, base = 3n) {
    const dest = this.pop(),
      offset = this.pop(),
      size = this.pop()
    this.charge(base + words(size) * 3n)
    if (strict && offset + size > source.length) this.fail('return data out of bounds')
    const i = this.expand(dest, size)
    if (!size) return
    const chunk = source.subarray(Number(offset), Number(offset + size))
    this.memory.set(chunk, i)
    this.memory.fill(0, i + chunk.length, i + Number(size))
  }
  private access(a: Hex) {
    this.charge(this.tx.add(this.tx.warm, a) ? 2600n : 100n)
  }
  private jump(dest: bigint) {
    this.destinations ??= jumpDestinations(this.msg.code)
    if (!this.destinations.has(Number(dest))) this.fail('invalid jump')
    this.pc = Number(dest)
  }
  private *call(op: number): Generator<Frame, void> {
    const { tx, msg } = this
    const requested = this.pop(),
      target = masked(this.pop())
    const value = op === 0xf1 || op === 0xf2 ? this.pop() : 0n
    const input = this.pop(),
      size = this.pop(),
      out = this.pop(),
      length = this.pop()
    if (op === 0xf1 && value) this.mutable()
    this.access(target)
    const resolved = resolveCode(tx, target)
    if (resolved.delegate) this.access(resolved.delegate)
    if (value) {
      this.charge(9000n)
      if (op === 0xf1 && !alive(tx.state.get(target))) this.charge(25000n)
    }
    const data = this.read(input, size)
    const offset = this.expand(out, length)
    const gas = min(requested, this.gas - this.gas / 64n)
    this.charge(gas)
    const budget = gas + (value ? 2300n : 0n)
    this.returnData = EMPTY
    if (msg.depth >= 1024 || tx.balance(msg.address) < value) {
      this.gas += budget
      this.push(0n)
      return
    }
    const child = new Frame(
      tx,
      {
        ...resolved,
        depth: msg.depth + 1,
        data,
        static: msg.static || op === 0xfa,
        address: op === 0xf2 || op === 0xf4 ? msg.address : target,
        caller: op === 0xf4 ? msg.caller : msg.address,
        value: op === 0xf4 ? msg.value : value,
        transfer: op === 0xf1,
      },
      budget,
    )
    yield child
    this.gas += child.gas
    this.returnData = child.output
    this.memory.set(child.output.subarray(0, Number(length)), offset)
    this.push(BigInt(child.status === 'success'))
  }
  private *create(salted: boolean): Generator<Frame, void> {
    this.mutable()
    const { tx, msg } = this
    const value = this.pop(),
      start = this.pop(),
      size = this.pop(),
      salt = salted ? this.pop() : 0n
    if (size > 49152n) this.fail('out of gas')
    this.charge(32000n + words(size) * (salted ? 8n : 2n))
    const code = this.read(start, size)
    const nonce = tx.state.get(msg.address)?.nonce ?? 0n
    this.returnData = EMPTY
    if (msg.depth >= 1024 || tx.balance(msg.address) < value || nonce === MAX_NONCE) {
      this.push(0n)
      return
    }
    const address = salted
      ? create2Address(msg.address, salt, code)
      : createAddress(msg.address, nonce)
    tx.add(tx.warm, address)
    tx.change(msg.address, { nonce: nonce + 1n })
    const gas = this.gas - this.gas / 64n
    this.charge(gas)
    const child = new Frame(
      tx,
      {
        address,
        caller: msg.address,
        data: EMPTY,
        value,
        code,
        static: false,
        transfer: true,
        create: true,
        depth: msg.depth + 1,
      },
      gas,
    )
    yield child
    this.gas += child.gas
    if (child.status !== 'success') this.returnData = child.output
    this.push(child.status === 'success' ? BigInt(address) : 0n)
  }
  private selfdestruct() {
    this.mutable()
    const {
        tx,
        msg: { address },
      } = this,
      beneficiary = masked(this.pop())
    this.charge(tx.add(tx.warm, beneficiary) ? 7600n : 5000n)
    const balance = tx.balance(address)
    if (balance && !alive(tx.state.get(beneficiary))) this.charge(25000n)
    tx.transfer(address, beneficiary, balance)
    if (tx.fork === 'shanghai' || tx.created.has(address)) {
      tx.add(tx.destroyed, address)
      if (address === beneficiary) tx.change(address, { balance: 0n })
    }
  }
  *execute(): Generator<Frame, void> {
    const { tx, msg } = this,
      mark = tx.checkpoint()
    try {
      if (msg.create) {
        const a = tx.state.get(msg.address)
        if (a && (a.nonce || a.code.length || a.storage.size)) this.fail('address collision')
        tx.add(tx.created, msg.address)
        tx.change(msg.address, { nonce: 1n })
      }
      if (msg.transfer) {
        if (tx.balance(msg.caller) < msg.value) this.fail('insufficient balance')
        tx.transfer(msg.caller, msg.address, msg.value)
      }
      if (msg.precompile !== undefined)
        this.output = precompile(msg.precompile, msg.data, tx.fork, this.charge)
      else yield* this.interpret()
      if (msg.create && this.status === 'success') {
        if (this.output.length > 24576) this.fail('code size exceeded')
        if (this.output[0] === 239) this.fail('invalid deployed code')
        this.charge(200n * BigInt(this.output.length))
        tx.change(msg.address, { code: this.output.slice() })
      }
    } catch (e) {
      if (!(e instanceof ExecutionError)) throw e
      this.status = 'exception'
      this.error = e.reason
      this.output = EMPTY
      this.gas = 0n
    }
    if (this.status !== 'success') tx.revert(mark)
  }
  private *interpret(): Generator<Frame, void> {
    const { tx, msg } = this,
      { address, code, data, depth } = msg,
      { block = {}, onStep } = tx.options
    while (this.pc < code.length) {
      const pc = this.pc++,
        op = code[pc],
        name = opcodeName(op, tx.fork)
      onStep?.({
        pc,
        opcode: op,
        name,
        depth,
        address,
        gasLeft: this.gas,
        stack: this.stack.slice(),
        memorySize: this.memory.length,
      })
      if (name === 'INVALID') this.fail('invalid opcode')
      if (op === 0) return
      if (op < 0x20) {
        const a = this.pop(),
          b = op === 0x15 || op === 0x19 || op === 0x1e ? 0n : this.pop()
        const c = op === 8 || op === 9 ? this.pop() : 0n
        if (op === 10)
          this.charge(10n + (b ? 50n * BigInt(Math.ceil(b.toString(16).length / 2)) : 0n))
        else if (op === 8 || op === 9) this.charge(8n)
        else this.charge(op === 2 || (op >= 4 && op <= 7) || op === 11 || op === 0x1e ? 5n : 3n)
        this.push(arithmetic(op, a, b, c))
        continue
      }
      if (op >= 0x60 && op <= 0x7f) {
        this.charge(3n)
        const size = pushSize(op)
        this.push(integer(padded(code, this.pc, size)))
        this.pc += size
        continue
      }
      if (op >= 0x80 && op <= 0x9f) {
        this.charge(3n)
        const i = this.stack.length - 1 - (op < 0x90 ? op - 0x80 : op - 0x8f)
        if (i < 0) this.fail('stack underflow')
        if (op < 0x90) this.push(this.stack[i])
        else {
          const j = this.stack.length - 1
          ;[this.stack[i], this.stack[j]] = [this.stack[j], this.stack[i]]
        }
        continue
      }
      if (op >= 0xa0 && op <= 0xa4) {
        this.mutable()
        const start = this.pop(),
          size = this.pop(),
          topics = []
        this.charge(375n * BigInt(op - 0x9f) + 8n * size)
        for (let i = 0; i < op - 0xa0; i++) topics.push(this.pop())
        tx.logs.push({ address, topics, data: this.read(start, size) })
        continue
      }
      switch (op) {
        case 0x20: {
          const start = this.pop(),
            size = this.pop()
          this.charge(30n + 6n * words(size))
          this.push(integer(keccak(this.read(start, size))))
          break
        }
        case 0x30:
          this.charge(2n)
          this.push(BigInt(address))
          break
        case 0x31: {
          const a = masked(this.pop())
          this.access(a)
          this.push(tx.balance(a))
          break
        }
        case 0x32:
          this.charge(2n)
          this.push(BigInt(tx.origin))
          break
        case 0x33:
          this.charge(2n)
          this.push(BigInt(msg.caller))
          break
        case 0x34:
          this.charge(2n)
          this.push(msg.value)
          break
        case 0x35:
          this.charge(3n)
          this.push(integer(padded(data, Number(this.pop()), 32)))
          break
        case 0x36:
          this.charge(2n)
          this.push(BigInt(data.length))
          break
        case 0x37:
          this.copy(data)
          break
        case 0x38:
          this.charge(2n)
          this.push(BigInt(code.length))
          break
        case 0x39:
          this.copy(code)
          break
        case 0x3a:
          this.charge(2n)
          this.push(tx.options.gasPrice ?? 0n)
          break
        case 0x3b:
        case 0x3c:
        case 0x3f: {
          const a = masked(this.pop())
          this.access(a)
          const acc = tx.state.get(a),
            external = acc?.code ?? EMPTY
          if (op === 0x3b) this.push(BigInt(external.length))
          else if (op === 0x3c) {
            this.copy(external, false, 0n)
          } else this.push(alive(acc) ? integer(keccak(external)) : 0n)
          break
        }
        case 0x3d:
          this.charge(2n)
          this.push(BigInt(this.returnData.length))
          break
        case 0x3e:
          this.copy(this.returnData, true)
          break
        case 0x40: {
          this.charge(20n)
          const n = this.pop(),
            diff = (block.number ?? 0n) - n
          this.push(diff > 0n && diff <= 256n ? (block.blockHashes?.get(n) ?? 0n) : 0n)
          break
        }
        case 0x41:
          this.charge(2n)
          this.push(BigInt(tx.coinbase))
          break
        case 0x42:
          this.charge(2n)
          this.push(block.timestamp ?? 0n)
          break
        case 0x43:
          this.charge(2n)
          this.push(block.number ?? 0n)
          break
        case 0x44:
          this.charge(2n)
          this.push(block.prevRandao ?? 0n)
          break
        case 0x45:
          this.charge(2n)
          this.push(block.gasLimit ?? 30000000n)
          break
        case 0x46:
          this.charge(2n)
          this.push(block.chainId ?? 1n)
          break
        case 0x47:
          this.charge(5n)
          this.push(tx.balance(address))
          break
        case 0x48:
          this.charge(2n)
          this.push(block.baseFee ?? 0n)
          break
        case 0x49:
          this.charge(3n)
          {
            const index = Number(this.pop())
            this.push(tx.options.blobHashes?.[index] ?? 0n)
          }
          break
        case 0x4a:
          this.charge(2n)
          this.push(block.blobBaseFee ?? 1n)
          break
        case 0x50:
          this.charge(2n)
          this.pop()
          break
        case 0x51: {
          this.charge(3n)
          const i = this.expand(this.pop(), 32n)
          this.push(integer(this.memory.subarray(i, i + 32)))
          break
        }
        case 0x52:
        case 0x53: {
          this.charge(3n)
          const start = this.pop(),
            value = this.pop()
          if (op === 0x52) {
            const i = this.expand(start, 32n)
            this.memory.set(word(value), i)
          } else {
            const i = this.expand(start, 1n)
            this.memory[i] = Number(value & 255n)
          }
          break
        }
        case 0x54: {
          const key = this.pop()
          this.charge(tx.add(tx.warm, address + ':' + key) ? 2100n : 100n)
          this.push(tx.state.get(address)?.storage.get(key) ?? 0n)
          break
        }
        case 0x55: {
          this.mutable()
          if (this.gas <= 2300n) this.fail('out of gas')
          this.charge(tx.store(address, this.pop(), this.pop()))
          break
        }
        case 0x56:
          this.charge(8n)
          this.jump(this.pop())
          break
        case 0x57: {
          this.charge(10n)
          const dest = this.pop()
          if (this.pop()) this.jump(dest)
          break
        }
        case 0x58:
          this.charge(2n)
          this.push(BigInt(pc))
          break
        case 0x59:
          this.charge(2n)
          this.push(BigInt(this.memory.length))
          break
        case 0x5a:
          this.charge(2n)
          this.push(this.gas)
          break
        case 0x5b:
          this.charge(1n)
          break
        case 0x5c:
          this.charge(100n)
          this.push(tx.transient.get(address + ':' + this.pop()) ?? 0n)
          break
        case 0x5d:
          this.mutable()
          this.charge(100n)
          tx.write(tx.transient, address + ':' + this.pop(), this.pop())
          break
        case 0x5e: {
          const dest = this.pop(),
            source = this.pop(),
            size = this.pop()
          this.charge(3n + 3n * words(size))
          this.expand(dest > source ? dest : source, size)
          if (size) this.memory.copyWithin(Number(dest), Number(source), Number(source + size))
          break
        }
        case 0x5f:
          this.charge(2n)
          this.push(0n)
          break
        case 0xf0:
        case 0xf5:
          yield* this.create(op === 0xf5)
          break
        case 0xf1:
        case 0xf2:
        case 0xf4:
        case 0xfa:
          yield* this.call(op)
          break
        case 0xf3:
        case 0xfd:
          this.output = this.read(this.pop(), this.pop())
          if (op === 0xfd) this.status = 'revert'
          return
        case 0xff:
          this.selfdestruct()
          return
        default:
          this.fail('invalid opcode')
      }
    }
  }
}

// Suspend parents across calls so the host stack stays shallow at EVM depth 1024.
export function execute(root: Frame) {
  const frames = [root.execute()]
  while (frames.length) {
    const next = frames[frames.length - 1].next()
    if (next.done) frames.pop()
    else frames.push(next.value.execute())
  }
}
