import { bn254 } from '@noble/curves/bn254.js'
import { bls12_381 as bls } from '@noble/curves/bls12-381.js'
import { pippenger } from '@noble/curves/abstract/curve.js'
import { concatBytes } from '@noble/hashes/utils.js'
import { integer, padded, word } from './bytes.js'
import { G1_K_DISCOUNT, G2_K_DISCOUNT } from './discounts.js'
import { ExecutionError } from './types.js'

function check(ok: boolean) {
  if (!ok) throw new ExecutionError('invalid precompile input')
}
type Curve = typeof bn254 | typeof bls
function field(curve: Curve, data: Uint8Array, i: number) {
  const width = curve === bn254 ? 32 : 64
  const n = integer(data.subarray(i, i + width))
  check(n < curve.fields.Fp.ORDER)
  return n
}
function g1(curve: Curve, data: Uint8Array, i: number, subgroup = true) {
  const x = field(curve, data, i),
    y = field(curve, data, i + (curve === bn254 ? 32 : 64))
  if (!x && !y) return curve.G1.Point.ZERO
  const p = curve.G1.Point.fromAffine({ x, y })
  if (subgroup) p.assertValidity()
  else check((y * y - x * x * x - curve.G1.Point.CURVE().b) % curve.fields.Fp.ORDER === 0n)
  return p
}
function g2(curve: Curve, data: Uint8Array, i: number, subgroup = true) {
  const w = curve === bn254 ? 32 : 64
  function pair(offset: number) {
    const a = field(curve, data, offset),
      b = field(curve, data, offset + w)
    return curve === bn254 ? { c0: b, c1: a } : { c0: a, c1: b }
  }
  const x = pair(i),
    y = pair(i + 2 * w),
    F = curve.fields.Fp2
  if (F.is0(x) && F.is0(y)) return curve.G2.Point.ZERO
  const p = curve.G2.Point.fromAffine({ x, y })
  if (subgroup) p.assertValidity()
  else check(F.eql(F.sqr(y), F.add(F.mul(x, F.sqr(x)), curve.G2.Point.CURVE().b)))
  return p
}
function encode1(p: typeof bls.G1.Point.BASE, width = 64) {
  const { x, y } = p.toAffine()
  return concatBytes(word(x, width), word(y, width))
}
function encode2(p: typeof bls.G2.Point.BASE) {
  const { x, y } = p.toAffine()
  return concatBytes(word(x.c0, 64), word(x.c1, 64), word(y.c0, 64), word(y.c1, 64))
}
export function curveOp(id: number, data: Uint8Array, charge: (n: bigint) => void) {
  const n = data.length
  switch (id) {
    case 6:
    case 7: {
      charge(id === 6 ? 150n : 6000n)
      const input = padded(data, 0, id === 6 ? 128 : 96)
      const p = g1(bn254, input, 0)
      return encode1(
        id === 6
          ? p.add(g1(bn254, input, 64))
          : p.multiplyUnsafe(integer(input.subarray(64)) % bn254.fields.Fr.ORDER),
        32,
      )
    }
    case 8:
    case 15: {
      const bn = id === 8,
        curve = bn ? bn254 : bls,
        width = bn ? 192 : 384
      check((bn || n > 0) && n % width === 0)
      charge((bn ? 45000n : 37700n) + (bn ? 34000n : 32600n) * BigInt(n / width))
      const pairs = []
      for (let i = 0; i < n; i += width) {
        const a = g1(curve, data, i),
          b = g2(curve, data, i + width / 3)
        if (!a.is0() && !b.is0()) pairs.push({ g1: a, g2: b })
      }
      const F = curve.fields.Fp12
      return word(BigInt(F.eql(curve.pairingBatch(pairs), F.ONE)))
    }
    case 11:
      check(n === 256)
      charge(375n)
      return encode1(g1(bls, data, 0, false).add(g1(bls, data, 128, false)))
    case 13:
      check(n === 512)
      charge(600n)
      return encode2(g2(bls, data, 0, false).add(g2(bls, data, 256, false)))
    case 12:
    case 14: {
      const first = id === 12,
        width = first ? 160 : 288,
        count = n / width
      check(n > 0 && n % width === 0)
      const discount = (first ? G1_K_DISCOUNT : G2_K_DISCOUNT)[Math.min(128, count) - 1]
      charge((BigInt(count) * (first ? 12000n : 22500n) * BigInt(discount)) / 1000n)
      const scalars = Array.from(
        { length: count },
        (_, i) =>
          integer(data.subarray((i + 1) * width - 32, (i + 1) * width)) % bls.fields.Fr.ORDER,
      )
      if (first)
        return encode1(
          pippenger(
            bls.G1.Point,
            scalars.map((_, i) => g1(bls, data, i * width)),
            scalars,
          ),
        )
      return encode2(
        pippenger(
          bls.G2.Point,
          scalars.map((_, i) => g2(bls, data, i * width)),
          scalars,
        ),
      )
    }
    case 16: {
      check(n === 64)
      charge(5500n)
      // Noble's runtime accepts a single scalar for the base field.
      const map = bls.G1.mapToCurve as unknown as (x: bigint) => typeof bls.G1.Point.BASE
      return encode1(map(field(bls, data, 0)))
    }
    case 17: {
      check(n === 128)
      charge(23800n)
      const map = bls.G2.mapToCurve as unknown as (x: bigint[]) => typeof bls.G2.Point.BASE
      return encode2(map([field(bls, data, 0), field(bls, data, 64)]))
    }
    default:
      throw new Error('Unknown curve operation')
  }
}
