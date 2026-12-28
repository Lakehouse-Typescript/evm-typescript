# EVM features

[Quick start](README.md) · [Interpreter guide](GUIDE.md)

## Trace bytecode

- [Execute a program](GUIDE.md#execute-bytecode) with `runCode` and inspect the program counter, stack and remaining gas before each instruction.
- Use the [command line](GUIDE.md#command-line) to disassemble bytecode or write a JSON trace alongside the execution result.

## Explore contract state

- [Deploy a contract](GUIDE.md#deploy-and-call-a-contract) from its initcode and call the resulting address with shared account storage.
- Save a [snapshot](GUIDE.md#state-and-simulation), try a sequence of calls and restore the original accounts to compare outcomes.

## Replay transactions

- Select [Shanghai, Cancun, Prague or Osaka](GUIDE.md#forks-and-context) and supply the starting accounts and block context.
- Run a signed transaction with `runSignedTransaction`, inspect fees and refunds, and encode a receipt from the result.
