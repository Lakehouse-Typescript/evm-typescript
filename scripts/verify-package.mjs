import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const cwd = mkdtempSync(join(tmpdir(), 'evm-consumer-'))
const npm = process.env.npm_execpath
const run = (args, dir = cwd) =>
  execFileSync(process.execPath, args, { cwd: dir, encoding: 'utf8' })
try {
  const [packed] = JSON.parse(
    run([npm, 'pack', '--ignore-scripts', '--json', '--pack-destination', cwd], process.cwd()),
  )
  assert.ok(
    packed.files.every(
      (f) =>
        f.path.startsWith('dist/') ||
        ['README.md', 'FEATURES.md', 'GUIDE.md', 'package.json', 'LICENSE'].includes(f.path),
    ),
  )
  for (const name of ['README.md', 'FEATURES.md', 'GUIDE.md', 'LICENSE']) {
    assert.ok(
      packed.files.some((f) => f.path === name),
      name,
    )
  }
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  run([
    npm,
    'install',
    '--ignore-scripts',
    '--prefer-offline',
    '--no-fund',
    '--no-audit',
    './' + packed.filename,
  ])
  writeFileSync(
    join(cwd, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: { strict: true, target: 'ES2023', module: 'NodeNext', types: [] },
    }),
  )
  writeFileSync(
    join(cwd, 'example.ts'),
    `
    import { EVM, hex, type Result } from 'evm-typescript'
    const evm = new EVM({ fork: 'osaka' })
    const result: Result = evm.runCode({code:'602a5f5260205ff3'})
    if (result.status !== 'success' || BigInt(hex(result.output)) !== 42n) throw new Error('Execution failed')
  `,
  )
  run([resolve('node_modules/typescript/bin/tsc'), '-p', '.'])
  run(['example.js'])
  run([
    '--input-type=commonjs',
    '-e',
    "if (require('evm-typescript').runCode({code:'00'}).status !== 'success') process.exit(1)",
  ])
  for (const bin of ['evm-ts', 'evm-typescript']) {
    const output = execFileSync(
      join(cwd, 'node_modules', '.bin', bin),
      ['run', '602a5f5260205ff3'],
      { cwd, encoding: 'utf8' },
    )
    assert.equal(BigInt(JSON.parse(output).output), 42n)
  }
  console.log('Packed consumer passed TypeScript, ESM, CommonJS and CLI checks.')
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
