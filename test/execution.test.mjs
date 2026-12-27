import test from 'node:test'
import assert from 'node:assert/strict'
import {
  EVM,
  runCode,
  disassemble,
  address,
  bytes,
  hex,
  integer,
  word,
  createAddress,
  create2Address,
  keccak,
  forks,
} from '../dist/index.js'

const max = (1n << 256n) - 1n
const encode = (n) => hex(word(n)).slice(2)
const target = 0x1234n,
  caller = 0x5678n
test('word arithmetic, operand order, signed overflow and wrapping', () => {
  for (const [code, value] of [
    ['6003600703', 4n],
    ['5f600704', 0n],
    ['5f19600101', 0n],
    ['600160ff1b5f1905', 0n],
    ['5f19600160ff1b05', 1n << 255n],
    ['60805f0b', max - 127n],
    ['5f195f191d', max],
    ['60035f195f1908', 0n],
    ['5f1e', 256n],
    ['600160ff1b1e', 0n],
  ])
    assert.deepEqual(runCode({ code }).stack, [value], code)
})
test('truncated PUSH is right-padded and its payload cannot be jumped into', () => {
  assert.deepEqual(runCode({ code: '6201' }).stack, [65536n])
  assert.equal(runCode({ code: '600456605b' }).error, 'invalid jump')
  assert.deepEqual(
    disassemble('605b5b61ab').map((i) => [i.pc, i.name, i.immediate]),
    [
      [0, 'PUSH1', '0x5b'],
      [2, 'JUMPDEST', '0x'],
      [3, 'PUSH2', '0xab'],
    ],
  )
})
test('exceptional halts consume gas and reverts preserve output and unused gas', () => {
  for (const [code, reason] of [
    ['5f50fe', 'invalid opcode'],
    ['01', 'stack underflow'],
    ['5f'.repeat(1025), 'stack overflow'],
    ['5b5f56', 'out of gas'],
    ['5f60015f3e', 'return data out of bounds'],
    ['5f1951', 'out of gas'],
  ]) {
    const r = runCode({ code, gasLimit: 3000n })
    assert.equal(r.error, reason)
    assert.equal(r.gasLeft, 0n)
    assert.equal(r.output.length, 0)
  }
  const r = runCode({ code: '60ab5f5360015ffd', gasLimit: 50n })
  assert.equal(r.status, 'revert')
  assert.equal(hex(r.output), '0xab')
  assert.equal(r.gasLeft, 34n)
})
test('memory expansion, zero length at huge offsets, overlapping MCOPY and zero filling', () => {
  assert.equal(runCode({ code: '5f5f19f3' }).gasUsed, 7n)
  assert.equal(runCode({ code: '5f195f525f5f195f3759' }).stack.at(-1), 32n)
  assert.equal(
    hex(runCode({ code: '63010203045f526003601c601d5e6004601cf3' }).output),
    '0x01010203',
  )
  assert.equal(
    hex(runCode({ code: '5f195f5260045f5f3760045ff3', data: 'ab' }).output),
    '0xab000000',
  )
  assert.equal(runCode({ code: '6104005159' }).gasUsed, 3n + 3n + 99n + 2n + 2n)
})
test('block environment, blob index consumption and fork boundaries', () => {
  const block = {
    number: 300n,
    blockHashes: new Map([
      [44n, 7n],
      [43n, 11n],
    ]),
    blobBaseFee: 8n,
    chainId: 42n,
  }
  assert.deepEqual(runCode({ block, code: '602c40602b4046405f494a' }).stack, [7n, 0n, 0n, 0n, 8n])
  assert.deepEqual(runCode({ code: '5f49600149', blobHashes: [12n] }).stack, [12n, 0n])
  assert.equal(runCode({ code: '5f49', fork: 'shanghai' }).error, 'invalid opcode')
  assert.equal(runCode({ code: '5f1e', fork: 'prague' }).error, 'invalid opcode')
  assert.throws(() => new EVM({ fork: 'future' }))
})
test('storage warmth, dirty restoration refunds, static mode and transient reset', () => {
  const vm = new EVM()
  assert.equal(vm.runCode({ code: '5f545f54' }).gasUsed, 2204n)
  const reset = vm.runCode({ code: '60015f555f5f55' })
  assert.equal(reset.gasUsed, 22209n)
  assert.equal(reset.gasRefund, 19900n)
  assert.deepEqual(vm.runCode({ code: '602a5f5d5f5c' }).stack, [42n])
  assert.deepEqual(vm.runCode({ code: '5f5c' }).stack, [0n])
  for (const code of ['5f5f55', '5f5f5d', '5f5fa0', '5fff', '5f5f5ff0'])
    assert.equal(vm.runCode({ code, static: true }).error, 'static violation')
})
test('child revert restores logs, transient state, value and storage and retains revert data', () => {
  const vm = new EVM({
    accounts: { 1234: { balance: 10n }, 3456: { code: '60015f5560025f5d5f5fa060ab5f5360015ffd' } },
  })
  const r = vm.runCode({ address: target, code: '60015f5f5f60016134565af13d60015ff3' })
  assert.equal(r.status, 'success')
  assert.deepEqual(r.stack, [0n, 1n])
  assert.equal(hex(r.output), '0xab')
  assert.equal(vm.getAccount(target).balance, 10n)
  assert.equal(vm.getAccount('3456').storage.size, 0)
  assert.deepEqual(r.logs, [])
  assert.deepEqual(vm.runCode({ address: target, code: '5f5f5f5f6134565af45f5c' }).stack, [0n, 0n])
})
test('CALLCODE, DELEGATECALL, STATICCALL and CALL preserve their distinct contexts', () => {
  const vm = new EVM({
    accounts: { 1234: { balance: 20n }, 3456: { code: '305f52336020523460405260605ff3' } },
  })
  for (const [op, expected] of [
    ['f1', [0x3456n, target, 1n]],
    ['f2', [target, target, 1n]],
    ['f4', [target, caller, 8n]],
    ['fa', [0x3456n, target, 0n]],
  ]) {
    const code =
      '60605f5f5f' + (op === 'f1' || op === 'f2' ? '6001' : '') + '6134565a' + op + '60605ff3'
    const r = vm.runCode({ code, address: target, caller, value: 8n })
    assert.deepEqual(r.stack, [1n])
    assert.deepEqual(
      [0, 32, 64].map((i) => integer(r.output.slice(i, i + 32))),
      expected,
    )
  }
})
test('deep calls finish at the EVM depth limit without exhausting the host stack', () => {
  const vm = new EVM({ accounts: { 1234: { code: '5f5f5f5f5f305af1' } } })
  let depth = 0
  const r = vm.call({
    to: target,
    gasLimit: 10n ** 15n,
    onStep: (s) => {
      depth = Math.max(depth, s.depth)
    },
  })
  assert.equal(r.status, 'success')
  assert.equal(depth, 1024)
})
test('CREATE2 uses the standard address and collisions consume child gas', () => {
  const vm = new EVM()
  const code = '5f60015f5ff5'
  const expected = create2Address(0n, 0n, '00')
  assert.equal(expected, '0x4d1a2e2bb4f88f0250f26ffff098b0b30b26bf38')
  assert.deepEqual(vm.runCode({ code, address: 0n }).stack, [BigInt(expected)])
  assert.deepEqual(vm.runCode({ code, address: 0n }).stack, [0n])
  assert.equal(vm.getAccount(0n).nonce, 2n)
})
test('state snapshots, simulation, trace isolation and rollback on callback failure', () => {
  const vm = new EVM({ accounts: { 1234: { code: '60015f5500' } } })
  const snapshot = vm.snapshot()
  vm.call({ to: target, commit: false })
  assert.deepEqual(vm.snapshot(), snapshot)
  assert.throws(
    () =>
      vm.call({
        to: target,
        onStep: (s) => {
          if (s.name === 'STOP') throw new Error('cancelled')
        },
      }),
    /cancelled/,
  )
  assert.deepEqual(vm.snapshot(), snapshot)
  vm.call({
    to: target,
    onStep: (s) => {
      s.stack.length = 0
    },
  })
  assert.equal(vm.getAccount(target).storage.get(0n), 1n)
  vm.restore(snapshot)
  snapshot.get(address(target)).code.fill(0)
  assert.equal(hex(vm.getAccount(target).code), '0x60015f5500')
})
test('SELFDESTRUCT behavior across Cancun', () => {
  for (const fork of forks) {
    const vm = new EVM({ fork, accounts: { 1234: { code: '615678ff', balance: 10n } } })
    vm.call({ to: target })
    assert.equal(vm.getAccount(caller).balance, 10n)
    assert.equal(vm.getAccount(target) === undefined, fork === 'shanghai')
    const created = vm.deploy({ caller, initCode: '615678ff' })
    assert.equal(vm.getAccount(created.createdAddress), undefined)
  }
})
// Solidity 0.8.35, Shanghai, optimizer 200 runs. Counter(uint initial), add(uint), count().
const counter =
  '6080604052348015600e575f5ffd5b50604051610145380380610145833981016040819052602b916031565b5f556047565b5f602082840312156040575f5ffd5b5051919050565b60f2806100535f395ff3fe6080604052348015600e575f5ffd5b50600436106030575f3560e01c806306661abd1460345780631003e2d214604d575b5f5ffd5b603b5f5481565b60405190815260200160405180910390f35b605c605836600460ab565b605e565b005b805f5f828254606c919060c1565b90915550505f5460405190815233907fb52dda022b6c1a1f40905a85f257f689aa5d69d850e49cf939d688fbe5af59469060200160405180910390a250565b5f6020828403121560ba575f5ffd5b5035919050565b8082018082111560df57634e487b7160e01b5f52601160045260245ffd5b9291505056fea164736f6c6343000823000a'
for (const fork of forks)
  test(fork + ' deploys and calls a compiled Solidity counter', () => {
    const vm = new EVM({ fork })
    const deployed = vm.deploy({ caller, initCode: counter + encode(41n) })
    const to = deployed.createdAddress
    assert.equal(to, createAddress(caller, 0n))
    const r = vm.call({ caller, to, data: '1003e2d2' + encode(1n) })
    assert.equal(r.status, 'success')
    assert.deepEqual(r.logs, [
      {
        address: to,
        topics: [integer(keccak(new TextEncoder().encode('Changed(address,uint256)'))), caller],
        data: word(42n),
      },
    ])
    const overflow = vm.call({ caller, to, data: '1003e2d2' + encode(max) })
    assert.equal(overflow.status, 'revert')
    assert.deepEqual(overflow.output, bytes('4e487b71' + encode(17n)))
    assert.equal(integer(vm.call({ to, static: true, data: '06661abd' }).output), 42n)
  })
test('input validation rejects malformed words, quantities, addresses and byte strings', () => {
  assert.throws(() => word(0n, 0), RangeError)
  assert.throws(() => word(256n, 1), RangeError)
  assert.throws(() => address(1n << 160n), RangeError)
  assert.throws(() => runCode({ code: '0x123' }))
  assert.throws(() => runCode({ code: '5f', block: { number: -1n } }))
  assert.throws(() => runCode({ code: '5f', gasLimit: 2 ** 53 }))
  assert.throws(() => runCode({ code: '5f', blobHashes: [1n << 256n] }))
})
test('external buffers and nested storage writes stay isolated across simulations', () => {
  const input = Buffer.from('60015f5500', 'hex')
  const vm = new EVM({ accounts: { 1234: { code: input, storage: { 0: 99n } } } })
  input.fill(0)
  const baseline = vm.snapshot()
  const code = '5f5f5f5f5f6112345af1'
  const simulated = vm.runCode({ code, commit: false })
  assert.deepEqual(simulated.stack, [1n])
  assert.deepEqual(vm.snapshot(), baseline)
  assert.equal(vm.runCode({ code: code + '5f5ffd' }).status, 'revert')
  assert.deepEqual(vm.snapshot(), baseline)
  vm.runCode({ code })
  assert.equal(vm.getAccount(target).storage.get(0n), 1n)
})
