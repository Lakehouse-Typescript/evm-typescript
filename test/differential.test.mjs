import test from 'node:test'
import assert from 'node:assert/strict'
import { createEVM } from '@ethereumjs/evm'
import { Common, Mainnet } from '@ethereumjs/common'
import { address, bytes, EVM, forks, hex, word } from '../dist/index.js'

function programs() {
  const list = [
    '5f1e',
    '5f49',
    '4a',
    '5f5f5f5e',
    '5f5c',
    '5f5f5d',
    '61ffff60ff5300',
    '6112346000526010601060115e60216000f3',
    '6003565b58595a',
    '60026000576001',
    '600160005260206000fd',
    '60056000526020600020',
    '60025f5f3e',
    '7f01',
    '60003560026004376001600051',
  ]
  const inputs = [
    0n,
    1n,
    2n,
    31n,
    32n,
    255n,
    256n,
    (1n << 255n) - 1n,
    1n << 255n,
    (1n << 256n) - 1n,
  ]
  const push = (n) => '7f' + hex(word(n)).slice(2)
  for (let op = 1; op <= 0x1e; op++) {
    if (op > 11 && op < 16) continue
    for (let i = 0; i < inputs.length; i++) {
      list.push(
        push(inputs[(i + 5) % 10]) +
          push(inputs[(i + 1) % 10]) +
          push(inputs[i]) +
          op.toString(16).padStart(2, '0'),
      )
    }
  }
  for (let i = 0; i < 32; i++) list.push((0x60 + i).toString(16) + 'ab'.repeat(i + 1))
  for (let i = 0; i < 32; i++) list.push('6001'.repeat(16) + '6002' + (0x80 + i).toString(16))
  for (let i = 0; i < 5; i++) list.push('6007'.repeat(i) + '60036004' + (0xa0 + i).toString(16))
  return list
}
for (const fork of forks)
  test(fork + ' bytecode matches EthereumJS', async () => {
    const ref = await createEVM({ common: new Common({ chain: Mainnet, hardfork: fork }) })
    const vm = new EVM({ fork })
    for (const code of programs()) {
      const opts = { code: bytes(code), data: bytes('abcdef'), gasLimit: 120000n }
      const r = vm.runCode({ ...opts, address: 0n })
      const expected = await ref.runCode({
        ...opts,
        block: { header: { getBlobGasPrice: () => 1n } },
      })
      assert.equal(
        r.status,
        expected.exceptionError
          ? expected.exceptionError.error === 'revert'
            ? 'revert'
            : 'exception'
          : 'success',
        code,
      )
      assert.equal(r.gasUsed, expected.executionGasUsed, code)
      assert.deepEqual(r.output, expected.returnValue, code)
      if (r.status === 'success')
        assert.deepEqual(r.stack, expected.runState.stack.getStack(), code)
    }
  })
test('precompile output and gas match EthereumJS', async () => {
  const common = new Common({ chain: Mainnet, hardfork: 'osaka' })
  const ref = await createEVM({ common })
  const vm = new EVM()
  for (const [id, size] of [
    [1, 128],
    [2, 60],
    [3, 88],
    [4, 48],
    [5, 0],
    [6, 128],
    [7, 96],
    [8, 192],
    [9, 213],
    [11, 256],
    [12, 160],
    [13, 512],
    [14, 288],
    [15, 384],
    [16, 64],
    [17, 128],
    [256, 160],
  ]) {
    const data = new Uint8Array(size)
    if (id === 9) {
      data[3] = 12
      data[4] = 33
      data[212] = 1
    }
    if (id === 16 || id === 17 || id < 5) data[size - 1] = 7
    const to = BigInt(id),
      gasLimit = 1000000n
    const reference = await ref.getPrecompile(address(to))({ data, gasLimit, common, _EVM: ref })
    const result = vm.call({ to, data, gasLimit })
    assert.equal(result.status, 'success', 'precompile ' + id)
    assert.deepEqual(result.output, reference.returnValue, 'precompile ' + id)
    assert.equal(result.gasUsed, reference.executionGasUsed, 'precompile ' + id)
  }
})
