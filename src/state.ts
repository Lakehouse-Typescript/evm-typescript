import { address, bytes, EMPTY, MAX_NONCE, uint, type Hex } from './bytes.js'
import type { Account, AccountInput, State, Log, Context, Fork } from './types.js'
export function account(input: AccountInput = {}): Account {
  const storage = new Map<bigint, bigint>()
  const entries = input.storage instanceof Map ? input.storage : Object.entries(input.storage ?? {})
  for (const [k, v] of entries) {
    const key = uint(BigInt(k))
    if (uint(v)) storage.set(key, v)
  }
  return {
    balance: uint(input.balance ?? 0n),
    nonce: uint(input.nonce ?? 0n, MAX_NONCE),
    code: bytes(input.code ?? EMPTY),
    storage,
  }
}
export function alive(a: Account | undefined) {
  return !!(a && (a.balance || a.nonce || a.code.length))
}
export function clone(state: State): State {
  return new Map([...state].map(([k, a]) => [k, account(a)]))
}
export class Transaction {
  readonly logs: Log[] = []
  readonly transient = new Map<string, bigint>()
  readonly warm = new Set<string>()
  readonly created = new Set<Hex>()
  readonly destroyed = new Set<Hex>()
  readonly originals = new Map<string, bigint>()
  private readonly ownedStorage = new WeakSet<Map<bigint, bigint>>()
  readonly undo: Array<() => void> = []
  refund = 0n
  readonly origin: Hex
  readonly coinbase: Hex
  readonly precompiles = new Set<Hex>()
  constructor(
    readonly state: State,
    readonly fork: Fork,
    readonly options: Context,
    caller: Hex,
    target: Hex,
  ) {
    this.origin = address(options.origin ?? caller)
    this.coinbase = address(options.block?.coinbase ?? 0n)
    for (const a of [this.origin, caller, target, this.coinbase]) this.warm.add(a)
    const last = fork === 'shanghai' ? 9 : fork === 'cancun' ? 10 : 17
    for (let i = 1; i <= last; i++) this.precompiles.add(address(BigInt(i)))
    if (fork === 'osaka') this.precompiles.add(address(256n))
    for (const a of this.precompiles) this.warm.add(a)
    for (const item of options.accessList ?? []) {
      const a = address(item.address)
      this.warm.add(a)
      for (const k of item.storageKeys ?? []) this.warm.add(a + ':' + uint(k))
    }
  }
  checkpoint() {
    return { undo: this.undo.length, logs: this.logs.length, refund: this.refund }
  }
  revert(mark: ReturnType<Transaction['checkpoint']>) {
    while (this.undo.length > mark.undo) this.undo.pop()!()
    this.logs.length = mark.logs
    this.refund = mark.refund
  }
  add(set: Set<string>, key: string) {
    if (set.has(key)) return false
    set.add(key)
    this.undo.push(() => {
      set.delete(key)
    })
    return true
  }
  change(a: Hex, patch: Partial<Account>) {
    const old = this.state.get(a)
    this.undo.push(() => {
      if (old) this.state.set(a, old)
      else this.state.delete(a)
    })
    this.state.set(a, { ...(old ?? account()), ...patch })
  }
  balance(a: Hex) {
    return this.state.get(a)?.balance ?? 0n
  }
  transfer(from: Hex, to: Hex, value: bigint) {
    if (from === to || !value) return
    this.change(from, { balance: this.balance(from) - value })
    this.change(to, { balance: this.balance(to) + value })
  }
  write<K>(map: Map<K, bigint>, key: K, value: bigint) {
    const old = map.get(key)
    this.undo.push(() => {
      if (old === undefined) map.delete(key)
      else map.set(key, old)
    })
    if (value) map.set(key, value)
    else map.delete(key)
  }
  store(a: Hex, key: bigint, value: bigint) {
    const slot = a + ':' + key
    const current = this.state.get(a)?.storage.get(key) ?? 0n
    if (!this.originals.has(slot)) this.originals.set(slot, current)
    const original = this.originals.get(slot)!
    let cost = this.add(this.warm, slot) ? 2100n : 0n
    cost += original === current && current !== value ? (original === 0n ? 20000n : 2900n) : 100n
    if (current !== value) {
      if (original !== 0n) {
        if (current === 0n) this.refund -= 4800n
        if (value === 0n) this.refund += 4800n
      }
      if (original === value) this.refund += original === 0n ? 19900n : 2800n
      // Keep untouched accounts shared with the pre-state. A reverted child
      // can restore a previous storage map, so track ownership by map identity.
      let storage = this.state.get(a)?.storage
      if (!storage || !this.ownedStorage.has(storage)) {
        storage = new Map(storage)
        this.ownedStorage.add(storage)
        this.change(a, { storage })
      }
      this.write(storage, key, value)
    }
    return cost
  }
}
