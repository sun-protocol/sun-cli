import { Command } from 'commander'
import { TronWeb } from 'tronweb'

describe('SDK command migrations', () => {
  beforeEach(() => {
    jest.resetModules()
    jest.clearAllMocks()
  })

  function makeProgram() {
    const program = new Command()
    program.exitOverride()
    return program
  }

  it.each(['read', 'send'])(
    'discovers a missing CLI contract %s ABI before calling the SDK',
    async (verb) => {
      const capture = jest.fn().mockResolvedValue(undefined)
      jest.doMock('../../src/lib/command', () => ({
        readRuntimeAction: capture,
        writeRuntimeAction: capture,
      }))
      jest.doMock('../../src/lib/context', () => ({ getNetwork: () => 'shasta' }))
      const { registerContractCommands } = require('../../src/commands/contract')
      const program = makeProgram()
      registerContractCommands(program)
      const address = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
      await program.parseAsync([
        'node',
        'sun',
        'contract',
        verb,
        TronWeb.address.toHex(address),
        'totalSupply',
      ])
      const call = jest.fn().mockResolvedValue('42')
      const abi = [
        { type: 'function', name: 'totalSupply', inputs: [], outputs: [{ type: 'uint256' }] },
      ]
      const getContractAbi = jest.fn().mockResolvedValue(abi)
      await capture.mock.calls[0][0].execute({
        runtime: { contract: { read: call, write: call }, tronClient: { getContractAbi } },
      })
      expect(getContractAbi).toHaveBeenCalledWith(address)
      expect(call).toHaveBeenCalledWith(
        expect.objectContaining({ address, functionName: 'totalSupply', abi, args: [] }),
      )
    },
  )

  it('wallet balances normalizes TRX and hex addresses while retaining input display', async () => {
    const readAction = jest.fn().mockResolvedValue(undefined)
    jest.doMock('../../src/lib/command', () => ({ readRuntimeAction: readAction }))
    jest.doMock('../../src/lib/context', () => ({ getNetwork: () => 'nile' }))
    const readBalances = jest.fn().mockImplementation(async (_client, input) =>
      input.tokens.map((token: string) => ({
        token,
        balance: token === 'TRX' ? '100' : '200',
        ...(token === 'TRX' ? { decimals: 6 } : {}),
      })),
    )
    jest.doMock('@sun-protocol/sun-sdk-runtime', () => ({ readBalances }))

    const { registerWalletCommands } = require('../../src/commands/wallet')
    const program = makeProgram()
    registerWalletCommands(program)
    const owner = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
    const ownerHex = TronWeb.address.toHex(owner)
    const zeroHex = '410000000000000000000000000000000000000000'

    await program.parseAsync(
      [
        'node',
        'sun',
        'wallet',
        'balances',
        '--owner',
        ownerHex,
        '--tokens',
        `tRx,TToken,${zeroHex}`,
      ],
      { from: 'node' },
    )

    const opts = readAction.mock.calls[0][0]
    const readContract = jest.fn().mockResolvedValue('300')
    const tronClient = { kind: 'tron-client', readContract }
    const runtime = { tronClient }
    await expect(opts.execute({ runtime })).resolves.toEqual([
      { address: ownerHex, type: 'TRX', tokenAddress: undefined, balance: '100' },
      { address: ownerHex, type: 'TRC20', tokenAddress: 'TToken', balance: '200' },
      {
        address: ownerHex,
        type: 'TRC20',
        tokenAddress: zeroHex,
        balance: '300',
      },
    ])
    expect(readBalances).toHaveBeenCalledWith(tronClient, {
      owner,
      tokens: ['TRX', 'TToken'],
    })
    expect(readContract).toHaveBeenCalledWith({
      target: 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb',
      functionSelector: 'balanceOf(address)',
      parameters: [{ type: 'address', value: owner }],
      outputs: [{ type: 'uint256' }],
    })
  })

  it('contract send calls SDK runtime contract client and maps tx result', async () => {
    const writeAction = jest.fn().mockResolvedValue(undefined)
    jest.doMock('../../src/lib/command', () => ({ writeRuntimeAction: writeAction }))
    jest.doMock('../../src/lib/context', () => ({ getNetwork: () => 'nile' }))
    const write = jest.fn().mockResolvedValue({ txid: 'tx1', raw: { result: true } })

    const { registerContractCommands } = require('../../src/commands/contract')
    const program = makeProgram()
    registerContractCommands(program)

    await program.parseAsync(
      [
        'node',
        'sun',
        'contract',
        'send',
        'TContract',
        'transfer',
        '--args',
        '["TA","1"]',
        '--abi',
        '[{"type":"function","name":"transfer","inputs":[]}]',
        '--value',
        '10',
      ],
      { from: 'node' },
    )

    const opts = writeAction.mock.calls[0][0]
    const sdk = { runtime: { contract: { write } } }
    await expect(opts.execute(sdk)).resolves.toEqual({ txid: 'tx1', result: true })
    expect(write).toHaveBeenCalledWith({
      address: 'TContract',
      functionName: 'transfer',
      args: ['TA', '1'],
      abi: [{ type: 'function', name: 'transfer', inputs: [] }],
      callValue: 10n,
    })
  })

  it('native swap quotes, executes, and maps the SDK result without Permit2', async () => {
    const writeAction = jest.fn().mockResolvedValue(undefined)
    jest.doMock('../../src/lib/command', () => ({ writeAction }))
    jest.doMock('../../src/lib/context', () => ({ getNetwork: () => 'nile' }))

    const { registerSwapCommands } = require('../../src/commands/swap')
    const program = makeProgram()
    registerSwapCommands(program)

    await program.parseAsync(['node', 'sun', 'swap', 'TRX', 'USDT', '1', '--slippage', '0.005'], {
      from: 'node',
    })

    const opts = writeAction.mock.calls[0][0]
    const quote = {
      kind: 'router',
      tokenIn: 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb',
      bestRoute: { amountIn: '1', amountOut: '2', symbols: ['TRX', 'USDT'] },
    }
    const sdk = {
      swap: {
        router: {
          quote: jest.fn().mockResolvedValue(quote),
          execute: jest.fn().mockResolvedValue({
            txids: ['swap-tx'],
            finalResult: { type: 'transaction', txid: 'swap-tx', raw: { result: true } },
          }),
        },
      },
    }

    await expect(opts.execute(sdk)).resolves.toEqual({
      txid: 'swap-tx',
      route: {
        amountIn: '1',
        amountOut: '2',
        symbols: ['TRX', 'USDT'],
        poolVersions: undefined,
        impact: undefined,
      },
    })
    expect(sdk.swap.router.quote).toHaveBeenCalledWith({
      tokenIn: 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb',
      tokenOut: 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf',
      amountIn: '1',
    })
    expect(sdk.swap.router.execute).toHaveBeenCalledWith({
      quote,
      route: quote.bestRoute,
      slippage: '0.5%',
      transactionValidForSeconds: 3600,
    })
  })

  it.each([true, false])(
    'uses exact one-hour Router approvals with SDK 0.2.1 (typed data: %s)',
    async (useTypedData) => {
      const writeAction = jest.fn().mockResolvedValue(undefined)
      jest.doMock('../../src/lib/command', () => ({ writeAction }))
      jest.doMock('../../src/lib/context', () => ({ getNetwork: () => 'nile' }))
      const { registerSwapCommands } = require('../../src/commands/swap')
      const { SunSDK } = jest.requireActual<typeof import('@sun-protocol/sun-sdk-protocols')>(
        '@sun-protocol/sun-sdk-protocols',
      )
      const program = makeProgram()
      registerSwapCommands(program)
      await program.parseAsync(['node', 'sun', 'swap', 'SUN', 'WTRX', '100'])

      const network = 'nile'
      const tokenIn = 'TWrZRHY9aKQZcyjpovdH6qeCEyYZrRQDZt'
      const tokenOut = 'TYsbWxNnyTgsZaTFaue9hqpxkU3Fkco94a'
      const owner = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf'
      const wallet = {
        getAddress: async () => owner,
        capabilities: { signTypedData: useTypedData },
      }
      const readContract = jest.fn(async ({ functionSelector }) => {
        if (functionSelector === 'allowance(address,address)') return '0'
        if (functionSelector === 'checkPermit2Allowance(address,address,address,address,uint256)')
          return false
        if (functionSelector === 'allowance(address,address,address)') return ['0', '0', '7']
        throw new Error(`Unexpected read ${functionSelector}`)
      })
      const events: string[] = []
      const sendAction = jest.fn(async ({ id, functionSelector }) => {
        events.push(functionSelector)
        return { txid: id }
      })
      const signTypedData = jest.fn(async () => {
        events.push('signTypedData')
        return `0x${'11'.repeat(65)}`
      })
      const runtime = {
        network,
        getWallet: async () => wallet,
        requireWallet: async () => wallet,
        readContract,
        sendAction,
        signTypedData,
        waitForTransactionReceipt: async (txid: string) => ({ txid, success: true }),
      }
      const route = {
        tokens: [tokenIn, tokenOut],
        symbols: ['SUN', 'WTRX'],
        amountIn: '100',
        amountInRaw: '100',
        amountOut: '200',
        amountOutRaw: '200',
        amountOutMinimum: '190',
        amountOutMinimumRaw: '190',
        poolFees: ['0'],
        poolVersions: ['v2'],
        poolKeys: [null],
        stepAmountsOut: ['200'],
        impact: '0',
        fee: '0',
      }
      const sdk = await SunSDK.create({
        network,
        runtime: runtime as never,
        endpoints: { router: 'https://router.example/swap' },
        fetchImpl: async () => new Response(JSON.stringify({ code: 0, data: [route] })),
        now: () => 1_000_000,
        getTransactionTime: async () => 1_000_000,
      })
      const action = writeAction.mock.calls[0][0]
      await action.prepare(sdk)
      await expect(action.execute(sdk)).resolves.toHaveProperty('txid')

      expect(sendAction.mock.calls[0][0]).toMatchObject({
        target: tokenIn,
        parameters: [
          { type: 'address', value: sdk.chain.contracts.permit2 },
          { type: 'uint256', value: '100' },
        ],
      })
      if (useTypedData) {
        expect(signTypedData).toHaveBeenCalledWith(
          expect.objectContaining({
            message: {
              details: { amount: '100', expiration: '4600', nonce: '7', token: expect.any(String) },
              spender: expect.any(String),
              sigDeadline: '4600',
            },
          }),
          expect.any(Object),
        )
      } else {
        expect(sendAction.mock.calls[1][0]).toMatchObject({
          target: sdk.chain.contracts.permit2,
          parameters: [
            { type: 'address', value: tokenIn },
            { type: 'address', value: sdk.chain.contracts.universalRouter },
            { type: 'uint160', value: '100' },
            { type: 'uint48', value: '4600' },
          ],
        })
      }
      expect(events).toEqual([
        'approve(address,uint256)',
        useTypedData ? 'signTypedData' : 'approve(address,address,uint160,uint48)',
        'execute(bytes,bytes[],uint256)',
      ])
    },
  )

  it.each([
    ['TRX', 'USDT', 'buy', { trxAmount: '1000000' }, { quotedTokenAmount: '2000000000000000000' }],
    ['USDT', 'TRX', 'sell', { tokenAmount: '1000000' }, { quotedTrxAmount: '2000000' }],
  ])(
    'routes %s to %s through SunPump for TRADING tokens',
    async (from, to, verb, input, amounts) => {
      const writeAction = jest.fn().mockResolvedValue(undefined)
      jest.doMock('../../src/lib/command', () => ({ writeAction }))
      jest.doMock('../../src/lib/context', () => ({ getNetwork: () => 'mainnet' }))
      const { registerSwapCommands } = require('../../src/commands/swap')
      const program = makeProgram()
      registerSwapCommands(program)
      await program.parseAsync(['node', 'sun', 'swap', from, to, '1000000'])

      const plan = {
        metadata: {
          operation: verb === 'buy' ? 'launchpad-buy-exact-trx' : 'launchpad-sell-exact-token',
          ...amounts,
        },
      }
      const pump = {
        plan: jest.fn().mockResolvedValue(plan),
        execute: jest
          .fn()
          .mockResolvedValue({ plan, finalResult: { type: 'transaction', txid: 'pump' } }),
      }
      const router = { quote: jest.fn() }
      const sdk = {
        pump: { state: jest.fn().mockResolvedValue(1), [verb]: pump },
        swap: { router },
      }
      const action = writeAction.mock.calls[0][0]
      await action.prepare(sdk)
      expect(action.summary.Venue).toBe('SunPump')
      expect(pump.plan).toHaveBeenCalledWith(
        expect.objectContaining({ ...input, launchpadOnly: true }),
      )
      await expect(action.execute(sdk)).resolves.toMatchObject({
        txid: 'pump',
        route: {
          symbols: verb === 'buy' ? ['TRX', 'MEME'] : ['MEME', 'TRX'],
          amountIn: '1000000',
          amountOut: verb === 'buy' ? '2000000000000000000' : '2000000',
          poolVersions: ['sunpump'],
        },
      })
      expect(pump.execute).toHaveBeenCalledWith(plan)
      expect(router.quote).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['TRX', 'WTRX', 'wrap', 'WTRX_WRAP'],
    ['WTRX', 'TRX', 'unwrap', 'WTRX_UNWRAP'],
  ])('displays %s to %s wrap amounts in whole-token units', async (from, to, operation, type) => {
    const writeAction = jest.fn().mockResolvedValue(undefined)
    jest.doMock('../../src/lib/command', () => ({ writeAction }))
    jest.doMock('../../src/lib/context', () => ({ getNetwork: () => 'nile' }))
    const { registerSwapCommands } = require('../../src/commands/swap')
    const program = makeProgram()
    registerSwapCommands(program)
    await program.parseAsync(['node', 'sun', 'swap', from, to, '1000000'])

    const route = { type, amountIn: '1000000', amountOut: '1000000' }
    const quote = { ...route, kind: 'wtrx', action: operation, route }
    const sdk = {
      swap: {
        router: {
          quote: jest.fn().mockResolvedValue(quote),
          execute: jest
            .fn()
            .mockResolvedValue({ finalResult: { type: 'transaction', txid: 'wtrx' } }),
        },
      },
    }
    await expect(writeAction.mock.calls[0][0].execute(sdk)).resolves.toEqual({
      txid: 'wtrx',
      route: {
        amountIn: '1',
        amountOut: '1',
        symbols: [from, to],
        poolVersions: ['wtrx'],
        impact: '0',
      },
    })
  })

  describe('swap:quote', () => {
    const output = jest.fn()
    const outputError = jest.fn()

    beforeEach(() => {
      jest.dontMock('@sun-protocol/sun-sdk-runtime')
      jest.doMock('../../src/lib/output', () => ({
        ...jest.requireActual('../../src/lib/output'),
        isJsonMode: () => true,
        output,
        outputError,
        withSpinner: (_label: string, run: () => Promise<unknown>) => run(),
      }))
    })

    afterEach(() => jest.restoreAllMocks())

    async function quote(network: string, ...args: string[]) {
      jest.doMock('../../src/lib/context', () => ({ getNetwork: () => network }))
      const { registerSwapCommands } = require('../../src/commands/swap')
      const program = makeProgram()
      registerSwapCommands(program)
      await program.parseAsync(['node', 'sun', 'swap:quote', ...args])
    }

    it.each([
      ['nile', 'TRX', 'WTRX', false],
      ['nile', 'WTRX', 'TRX', true],
      ['mainnet', 'TRX', 'WTRX', true],
      ['mainnet', 'WTRX', 'TRX', false],
    ])('quotes %s %s to %s 1:1 without Router HTTP (--all: %s)', async (network, from, to, all) => {
      const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Router offline'))
      const { resolveTokenAddress } = require('../../src/lib/tokens')
      const tokens = [resolveTokenAddress(from, network), resolveTokenAddress(to, network)]
      await quote(network, ...tokens, '1000001', ...(all ? ['--all'] : []))

      const direct = {
        amountIn: '1.000001',
        amountOut: '1.000001',
        amountInRaw: '1000001',
        amountOutRaw: '1000001',
        tokens,
        symbols: [from, to],
        poolVersions: ['wtrx'],
        impact: '0',
      }
      expect(output).toHaveBeenCalledWith(all ? [direct] : direct)
      expect(outputError).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    })

    it('preserves the Router response for ordinary quotes', async () => {
      const routes = [{ symbols: ['TRX', 'USDT'], poolVersions: ['v3'], amountOutRaw: '123' }]
      const fetch = jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(new Response(JSON.stringify({ code: 0, data: routes })))
      await quote('nile', 'TRX', 'USDT', '1000000', '--all')

      expect(outputError).not.toHaveBeenCalled()
      expect(output).toHaveBeenCalledWith(routes)
      const url = new URL(fetch.mock.calls[0][0].toString())
      expect(url.pathname).toBe('/swap/routerUniversal')
      expect(url.searchParams.get('maxCost')).toBe('3')
    })
  })
})
