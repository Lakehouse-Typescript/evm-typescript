// EIP-152 exposes the compression function with a caller-selected round count.
const iv = [
  0x6a09e667f3bcc908n,
  0xbb67ae8584caa73bn,
  0x3c6ef372fe94f82bn,
  0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n,
  0x9b05688c2b3e6c1fn,
  0x1f83d9abfb41bd6bn,
  0x5be0cd19137e2179n,
]
const sigma = [
  '0123456789abcdef',
  'ea489fd61c02b753',
  'b8c052fdae367194',
  '7931dcbe265a40f8',
  '905724afe1bc683d',
  '2c6a0b834d75fe19',
  'c51fed4a0763928b',
  'db7ec13950f4862a',
  '6fe9b308c2d714a5',
  'a2847615fb9e3cd0',
].map((s) => Array.from(s, (c) => parseInt(c, 16)))
function rotate(x: bigint, n: bigint) {
  return BigInt.asUintN(64, (x >> n) | (x << (64n - n)))
}
export function blake2f(data: Uint8Array, rounds: number) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const read = (start: number, n: number) =>
    Array.from({ length: n }, (_, i) => view.getBigUint64(start + 8 * i, true))
  const h = read(4, 8),
    m = read(68, 16),
    t = read(196, 2),
    v = [...h, ...iv]
  v[12] ^= t[0]
  v[13] ^= t[1]
  if (data[212]) v[14] ^= 0xffffffffffffffffn
  function mix(a: number, b: number, c: number, d: number, x: bigint, y: bigint) {
    v[a] = BigInt.asUintN(64, v[a] + v[b] + x)
    v[d] = rotate(v[d] ^ v[a], 32n)
    v[c] = BigInt.asUintN(64, v[c] + v[d])
    v[b] = rotate(v[b] ^ v[c], 24n)
    v[a] = BigInt.asUintN(64, v[a] + v[b] + y)
    v[d] = rotate(v[d] ^ v[a], 16n)
    v[c] = BigInt.asUintN(64, v[c] + v[d])
    v[b] = rotate(v[b] ^ v[c], 63n)
  }
  for (let r = 0; r < rounds; r++) {
    const s = sigma[r % 10]
    for (let i = 0; i < 4; i++) mix(i, i + 4, i + 8, i + 12, m[s[2 * i]], m[s[2 * i + 1]])
    for (let i = 0; i < 4; i++)
      mix(
        i,
        4 + ((i + 1) % 4),
        8 + ((i + 2) % 4),
        12 + ((i + 3) % 4),
        m[s[8 + 2 * i]],
        m[s[9 + 2 * i]],
      )
  }
  const out = new DataView(new ArrayBuffer(64))
  for (let i = 0; i < 8; i++) out.setBigUint64(i * 8, h[i] ^ v[i] ^ v[i + 8], true)
  return new Uint8Array(out.buffer)
}
