import { bytes, hex, type Bytes, type Hex } from './bytes.js'
import type { Fork } from './types.js'
const names = new Map<number, string>()
function group(start: number, list: string) {
  list.split(' ').forEach((name, i) => names.set(start + i, name))
}
group(0, 'STOP ADD MUL SUB DIV SDIV MOD SMOD ADDMOD MULMOD EXP SIGNEXTEND')
group(0x10, 'LT GT SLT SGT EQ ISZERO AND OR XOR NOT BYTE SHL SHR SAR CLZ')
group(0x20, 'KECCAK256')
group(
  0x30,
  'ADDRESS BALANCE ORIGIN CALLER CALLVALUE CALLDATALOAD CALLDATASIZE CALLDATACOPY CODESIZE CODECOPY GASPRICE EXTCODESIZE EXTCODECOPY RETURNDATASIZE RETURNDATACOPY EXTCODEHASH',
)
group(
  0x40,
  'BLOCKHASH COINBASE TIMESTAMP NUMBER PREVRANDAO GASLIMIT CHAINID SELFBALANCE BASEFEE BLOBHASH BLOBBASEFEE',
)
group(
  0x50,
  'POP MLOAD MSTORE MSTORE8 SLOAD SSTORE JUMP JUMPI PC MSIZE GAS JUMPDEST TLOAD TSTORE MCOPY PUSH0',
)
for (let i = 1; i <= 32; i++) names.set(0x5f + i, 'PUSH' + i)
for (let i = 1; i <= 16; i++) {
  names.set(0x7f + i, 'DUP' + i)
  names.set(0x8f + i, 'SWAP' + i)
}
group(0xa0, 'LOG0 LOG1 LOG2 LOG3 LOG4')
group(0xf0, 'CREATE CALL CALLCODE RETURN DELEGATECALL CREATE2')
group(0xfa, 'STATICCALL')
group(0xfd, 'REVERT INVALID SELFDESTRUCT')
export function opcodeName(op: number, fork: Fork = 'osaka'): string {
  if (op === 0x1e && fork !== 'osaka') return 'INVALID'
  if (fork === 'shanghai' && (op === 0x49 || op === 0x4a || (op >= 0x5c && op <= 0x5e)))
    return 'INVALID'
  return names.get(op) ?? 'INVALID'
}
export function pushSize(op: number) {
  return op >= 0x60 && op <= 0x7f ? op - 0x5f : 0
}
export interface Instruction {
  pc: number
  opcode: number
  name: string
  immediate: Hex
}

export function disassemble(input: Bytes, fork: Fork = 'osaka'): Instruction[] {
  const code = bytes(input),
    instructions = []
  for (let pc = 0; pc < code.length; pc++) {
    const opcode = code[pc],
      size = pushSize(opcode)
    instructions.push({
      pc,
      opcode,
      name: opcodeName(opcode, fork),
      immediate: size ? hex(code.subarray(pc + 1, pc + 1 + size)) : ('0x' as const),
    })
    pc += size
  }
  return instructions
}
export function jumpDestinations(code: Uint8Array) {
  const dest = new Set<number>()
  for (let i = 0; i < code.length; i++) {
    if (code[i] === 0x5b) dest.add(i)
    i += pushSize(code[i])
  }
  return dest
}
