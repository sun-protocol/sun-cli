import { Command } from 'commander'

const nileSun = 'TWrZRHY9aKQZcyjpovdH6qeCEyYZrRQDZt'
const nileUsdt = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf'
const v3PoolState = {
  sqrtRatioX96: '79228162514264337593543950336',
  liquidity: '1000000',
  tickCurrent: 0,
  tickSpacing: 60,
}

function v4PositionSnapshot() {
  return {
    tokenId: '7',
    poolKey: { currency0: nileSun, currency1: nileUsdt, fee: 500 },
    liquidity: '1000',
  }
}

function v4Plan() {
  return {
    owner: nileSun,
    approvals: [],
    transactions: [
      {
        type: 'contract-call',
        tokenRequirements: [
          { token: nileSun, spender: nileUsdt, amount: '100' },
          { token: nileUsdt, spender: nileUsdt, amount: '200' },
        ],
      },
    ],
    metadata: {
      protocol: 'sunswap-v4',
      computedAmounts: { amount0Desired: '100', amount1Desired: '200' },
    },
  }
}

describe('liquidity SDK integration', () => {
  beforeEach(() => {
    jest.resetModules()
    jest.clearAllMocks()
  })

  it('unwraps TronWeb single-output address arrays', () => {
    const { unwrapContractAddressResult } = require('../../src/commands/liquidity')
    expect(unwrapContractAddressResult(['41abc'], 'getPair')).toBe('41abc')
    expect(unwrapContractAddressResult({ pair: '41def' }, 'getPair')).toBe('41def')
    expect(() => unwrapContractAddressResult([], 'getPair')).toThrow(
      'getPair did not return an address',
    )
  })

  async function captureWriteAction(args: string[]) {
    jest.resetModules()
    const writeAction = jest.fn().mockResolvedValue(undefined)
    jest.doMock('../../src/lib/command', () => ({
      writeAction,
      readAction: jest.fn().mockResolvedValue(undefined),
    }))
    jest.doMock('../../src/lib/context', () => ({ getNetwork: () => 'nile' }))
    jest.doMock('../../src/lib/sdk/liquidity-v3', () => ({
      resolveV3PoolState: async () => v3PoolState,
    }))
    jest.doMock('@sun-protocol/sun-sdk-protocols', () => ({
      ...jest.requireActual('@sun-protocol/sun-sdk-protocols'),
      createContextExecutor: jest.fn(),
      planRouterPermit2Authorization: jest.fn(async () => ({ actions: [] })),
      executeTransactionPlan: jest.fn(async (plan) => ({
        plan,
        finalResult: { type: 'transaction', txid: 'v4-tx' },
      })),
    }))

    const { registerLiquidityCommands } = require('../../src/commands/liquidity')
    const program = new Command()
    program.exitOverride()
    registerLiquidityCommands(program)
    await program.parseAsync(['node', 'sun', 'liquidity', ...args], { from: 'node' })

    return writeAction.mock.lastCall?.[0]
  }

  it.each([
    ['mint', ['v4:mint', '--token0', 'SUN', '--token1', 'USDT']],
    ['increase', ['v4:increase', '--token-id', '7', '--token0', 'SUN', '--token1', 'USDT']],
  ])(
    'returns a structured invalid-params error when V4 %s omits both amounts',
    async (_name, args) => {
      const outputError = jest.fn()
      const writeAction = jest.fn().mockResolvedValue(undefined)
      jest.doMock('../../src/lib/output', () => ({
        outputError,
        withSpinner: async (_label: string, run: () => Promise<unknown>) => run(),
      }))
      jest.doMock('../../src/lib/command', () => ({
        writeAction,
        readAction: jest.fn().mockResolvedValue(undefined),
      }))
      jest.doMock('../../src/lib/context', () => ({ getNetwork: () => 'nile' }))

      const { registerLiquidityCommands } = require('../../src/commands/liquidity')
      const program = new Command()
      program.exitOverride()
      registerLiquidityCommands(program)
      await program.parseAsync(['node', 'sun', 'liquidity', ...args], { from: 'node' })

      expect(outputError).toHaveBeenCalledWith(
        'Invalid liquidity amounts',
        expect.objectContaining({
          code: 'INVALID_PARAMS',
          message: 'At least one of --amount0 or --amount1 is required',
        }),
      )
      expect(writeAction).not.toHaveBeenCalled()
    },
  )

  it.each([
    [
      'V3 mint',
      ['v3:mint', '--token0', 'SUN', '--token1', 'USDT', '--amount0', '0', '--amount1', '0'],
    ],
    ['V3 increase', ['v3:increase', '--token-id', '7', '--amount0', '0', '--amount1', '0']],
    [
      'V4 mint',
      ['v4:mint', '--token0', 'SUN', '--token1', 'USDT', '--amount0', '0', '--amount1', '0'],
    ],
    ['V4 increase', ['v4:increase', '--token-id', '7', '--amount0', '0', '--amount1', '0']],
  ])(
    'rejects explicit zero-only amounts before %s reaches dry-run or the SDK',
    async (_name, args) => {
      const outputError = jest.fn()
      const writeAction = jest.fn().mockResolvedValue(undefined)
      jest.doMock('../../src/lib/output', () => ({
        outputError,
        withSpinner: async (_label: string, run: () => Promise<unknown>) => run(),
      }))
      jest.doMock('../../src/lib/command', () => ({
        writeAction,
        readAction: jest.fn().mockResolvedValue(undefined),
      }))
      jest.doMock('../../src/lib/context', () => ({ getNetwork: () => 'nile' }))

      const { registerLiquidityCommands } = require('../../src/commands/liquidity')
      const program = new Command()
      program.exitOverride()
      registerLiquidityCommands(program)
      await program.parseAsync(['node', 'sun', 'liquidity', ...args], { from: 'node' })

      expect(outputError).toHaveBeenCalledWith(
        'Invalid liquidity amounts',
        expect.objectContaining({
          code: 'INVALID_PARAMS',
          message: 'At least one of --amount0 or --amount1 must be greater than zero',
        }),
      )
      expect(writeAction).not.toHaveBeenCalled()
    },
  )

  it('rejects a single V4 position token assertion before loading the SDK', async () => {
    const outputError = jest.fn()
    const writeAction = jest.fn().mockResolvedValue(undefined)
    jest.doMock('../../src/lib/output', () => ({
      outputError,
      withSpinner: async (_label: string, run: () => Promise<unknown>) => run(),
    }))
    jest.doMock('../../src/lib/command', () => ({
      writeAction,
      readAction: jest.fn().mockResolvedValue(undefined),
    }))
    jest.doMock('../../src/lib/context', () => ({ getNetwork: () => 'nile' }))

    const { registerLiquidityCommands } = require('../../src/commands/liquidity')
    const program = new Command()
    program.exitOverride()
    registerLiquidityCommands(program)
    await program.parseAsync(
      [
        'node',
        'sun',
        'liquidity',
        'v4:increase',
        '--token-id',
        '7',
        '--token0',
        'SUN',
        '--amount0',
        '1',
      ],
      { from: 'node' },
    )

    expect(outputError).toHaveBeenCalledWith(
      'Invalid V4 position assertions',
      expect.objectContaining({ code: 'INVALID_PARAMS' }),
    )
    expect(writeAction).not.toHaveBeenCalled()
  })

  it('retains partial V3 tick ranges and lets the SDK derive omitted minima', async () => {
    const action = await captureWriteAction([
      'v3:mint',
      '--token0',
      'SUN',
      '--token1',
      'USDT',
      '--tick-lower',
      '-600',
      '--amount0',
      '1000',
    ])
    const execute = jest.fn().mockResolvedValue({ txids: ['mint-tx'] })
    await action.execute({ liquidity: { v3: { add: { execute } } } })
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        tickLower: -600,
        tickUpper: undefined,
        tickRangeMode: 'legacy',
        tickRangeWidth: 100,
        ttlSeconds: 1800,
        amount0Min: undefined,
        amount1Min: undefined,
        amountInputMode: 'legacy-cli',
        approvalAmount: 'exact',
      }),
    )
  })

  it('uses exact approvals for V2 add liquidity', async () => {
    const action = await captureWriteAction([
      'v2:add',
      '--token-a',
      'SUN',
      '--token-b',
      'USDT',
      '--amount-a',
      '100',
      '--amount-b',
      '200',
    ])
    const execute = jest.fn().mockResolvedValue({ txids: ['v2-add-tx'] })

    await action.execute({ liquidity: { v2: { add: { execute } } } })
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        amountADesired: '100',
        amountBDesired: '200',
        approvalAmount: 'exact',
        slippage: '5%',
      }),
    )
  })

  it('passes V2 remove minimum amounts to the SDK', async () => {
    const action = await captureWriteAction([
      'v2:remove',
      '--token-a',
      'SUN',
      '--token-b',
      'USDT',
      '--liquidity',
      '100',
      '--min-a',
      '11',
      '--min-b',
      '22',
    ])
    const execute = jest.fn().mockResolvedValue({ txids: ['v2-remove-tx'] })

    await action.execute({ liquidity: { v2: { remove: { execute } } } })
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        liquidity: '100',
        amountAMin: '11',
        amountBMin: '22',
        slippage: '5%',
      }),
    )
  })

  it('passes V3 increase minimum amounts to the SDK', async () => {
    const action = await captureWriteAction([
      'v3:increase',
      '--pm',
      'TCustomPositionManager',
      '--token-id',
      '7',
      '--amount0',
      '100',
      '--amount1',
      '200',
      '--min0',
      '11',
      '--min1',
      '22',
    ])
    const execute = jest.fn().mockResolvedValue({ txids: ['v3-increase-tx'] })

    await action.execute({ liquidity: { v3: { increase: { execute } } } })
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        tokenId: '7',
        amount0: '100',
        amount1: '200',
        pool: v3PoolState,
        amount0Min: '11',
        amount1Min: '22',
        amountInputMode: 'legacy-cli',
        approvalAmount: 'exact',
      }),
    )
  })

  it('resolves the original Nile pool for default V3 dual-sided increases', async () => {
    const action = await captureWriteAction([
      'v3:increase',
      '--token-id',
      '7',
      '--amount0',
      '100',
      '--amount1',
      '200',
    ])
    const execute = jest.fn().mockResolvedValue({ txids: ['v3-increase-tx'] })

    await action.execute({ liquidity: { v3: { increase: { execute } } } })
    expect(execute.mock.calls[0][0].pool).toEqual(v3PoolState)
  })

  it('preserves automatic V3 mint ticks through the SDK tick range width', async () => {
    const action = await captureWriteAction([
      'v3:mint',
      '--token0',
      'TRX',
      '--token1',
      'USDT',
      '--amount0',
      '100',
      '--amount1',
      '200',
      '--min0',
      '11',
      '--min1',
      '22',
    ])
    const execute = jest.fn().mockResolvedValue({ txids: ['v3-mint-tx'] })

    await action.execute({ liquidity: { v3: { add: { execute } } } })
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        tickLower: undefined,
        tickUpper: undefined,
        tickRangeWidth: 100,
        tokenA: 'TYsbWxNnyTgsZaTFaue9hqpxkU3Fkco94a',
        tokenB: 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf',
        amount0: '200',
        amount1: '100',
        amount0Min: '22',
        amount1Min: '11',
        approvalAmount: 'exact',
      }),
    )
  })

  it('passes V3 decrease minimum amounts to the SDK', async () => {
    const action = await captureWriteAction([
      'v3:decrease',
      '--pm',
      'TCustomPositionManager',
      '--token-id',
      '7',
      '--liquidity',
      '100',
      '--min0',
      '11',
      '--min1',
      '22',
    ])
    const execute = jest.fn().mockResolvedValue({ txids: ['v3-decrease-tx'] })

    await action.execute({ positions: { v3: { remove: { execute } } } })
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        tokenId: '7',
        liquidity: '100',
        pool: v3PoolState,
        amount0Min: '11',
        amount1Min: '22',
        collectFees: false,
      }),
    )
  })

  it('resolves the original Nile pool for default V3 decreases', async () => {
    const action = await captureWriteAction([
      'v3:decrease',
      '--token-id',
      '7',
      '--liquidity',
      '100',
    ])
    const execute = jest.fn().mockResolvedValue({ txids: ['v3-decrease-tx'] })

    await action.execute({ positions: { v3: { remove: { execute } } } })
    expect(execute.mock.calls[0][0]).toMatchObject({
      pool: v3PoolState,
      amount0Min: '0',
      amount1Min: '0',
    })
  })

  it('maps V4 mint defaults and recipient to the public SDK input', async () => {
    const action = await captureWriteAction([
      'v4:mint',
      '--token0',
      'SUN',
      '--token1',
      'USDT',
      '--amount0',
      '100',
      '--recipient',
      'TOwner',
    ])
    const plan = jest.fn().mockResolvedValue(v4Plan())
    const read = jest
      .fn()
      .mockResolvedValue({ sqrtPriceX96: '79228162514264337593543950336', tick: 12347 })

    const sdk = {
      network: 'nile',
      runtime: { readContract: read },
      liquidity: { v4: { add: { plan } } },
    }
    await action.prepare(sdk)
    await expect(action.execute(sdk)).resolves.toMatchObject({ txResult: { txid: 'v4-tx' } })
    expect(action.summary.Fee).toBe('500 (default)')
    expect(action.summary['Tick Range']).toBe('[11350, 13350]')
    expect(action.summary['Max Amount0 (raw)']).toBe('100')
    expect(action.summary['Max Amount1 (raw)']).toBe('200')
    expect(action.summary.Recipient).toBe('TOwner')
    expect(plan).toHaveBeenCalledWith(
      expect.objectContaining({
        fee: 500,
        tickSpacing: 10,
        tickLower: 11350,
        tickUpper: 13350,
        amount0: '100',
        amountInputMode: 'legacy-cli',
        slippage: '0%',
        roundingMode: 'floor',
        approval: 'none',
        recipient: 'TOwner',
      }),
    )
    expect(plan.mock.calls[0][0]).not.toHaveProperty('owner')
    expect(plan.mock.calls[0][0]).not.toHaveProperty('sweepRecipient')
  })

  it('shows the active wallet as the default V4 NFT recipient', async () => {
    const action = await captureWriteAction([
      'v4:mint',
      '--token0',
      'SUN',
      '--token1',
      'USDT',
      '--amount0',
      '100',
    ])

    expect(action.summary.Recipient).toBe('(active wallet)')
  })

  it('preserves explicit V4 fees and tick zero while checking initialization', async () => {
    const action = await captureWriteAction([
      'v4:mint',
      '--token0',
      'SUN',
      '--token1',
      'USDT',
      '--amount0',
      '100',
      '--amount1',
      '200',
      '--fee',
      '3000',
      '--tick-lower',
      '0',
      '--tick-upper',
      '120',
    ])
    const plan = jest.fn().mockResolvedValue(v4Plan())
    const read = jest.fn().mockResolvedValue({ sqrtPriceX96: '1', tick: 0 })

    await action.prepare({
      network: 'nile',
      runtime: { readContract: read },
      liquidity: { v4: { add: { plan } } },
    })

    expect(read).toHaveBeenCalledTimes(1)
    expect(action.summary.Fee).toBe('3000')
    expect(action.summary['Tick Range']).toBe('[0, 120]')
    expect(plan).toHaveBeenCalledWith(
      expect.objectContaining({
        fee: 3000,
        tickSpacing: 60,
        tickLower: 0,
        tickUpper: 120,
        createPool: false,
      }),
    )
  })

  it('does not submit V4 mint when automatic ticks cannot be resolved', async () => {
    const action = await captureWriteAction([
      'v4:mint',
      '--token0',
      'SUN',
      '--token1',
      'USDT',
      '--amount0',
      '100',
    ])
    const plan = jest.fn()
    const read = jest.fn().mockRejectedValue(new Error('Pool unavailable'))

    await expect(
      action.prepare({
        network: 'nile',
        runtime: { readContract: read },
        liquidity: { v4: { add: { plan } } },
      }),
    ).rejects.toMatchObject({ code: 'POOL_NOT_FOUND', cause: new Error('Pool unavailable') })
    expect(plan).not.toHaveBeenCalled()
  })

  it('shows the V4 tick spacing encoded in the pool key and preserves missing-data output', async () => {
    const readAction = jest.fn().mockResolvedValue(undefined)
    jest.doMock('../../src/lib/command', () => ({
      writeAction: jest.fn().mockResolvedValue(undefined),
      readAction,
    }))
    jest.doMock('../../src/lib/context', () => ({ getNetwork: () => 'nile' }))

    const { registerLiquidityCommands } = require('../../src/commands/liquidity')
    const program = new Command()
    program.exitOverride()
    registerLiquidityCommands(program)
    await program.parseAsync(
      ['node', 'sun', 'liquidity', 'v4:info', '--pm', 'TPositionManager', '--token-id', '7'],
      { from: 'node' },
    )

    const action = readAction.mock.calls[0][0]
    const position = {
      poolKey: { currency0: 'TToken0', currency1: 'TToken1', fee: 500 },
      tickLower: -120,
      tickUpper: 120,
      liquidity: '199999',
    }
    expect(action.transform(position)).toEqual({
      currency0: 'TToken0',
      currency1: 'TToken1',
      fee: '500',
      tickSpacing: 0,
      tickLower: -120,
      tickUpper: 120,
      liquidity: '199999',
    })
    const { encodeV4PoolParameters } = require('@sun-protocol/sun-sdk-sunswap-v4')
    for (const tickSpacing of [10, 37]) {
      const parameters = encodeV4PoolParameters({ tickSpacing })
      expect(
        action.transform({ ...position, poolKey: { ...position.poolKey, parameters } }),
      ).toMatchObject({ tickSpacing })
    }
  })

  it.each([
    ['v4:mint', '28.08', '28.08%', '28.08%'],
    ['v4:increase', '28.079999999999999999', '28.07%', '28.07%'],
    ['v4:increase', '100.000000000000000000', '100%', '100.00%'],
  ])(
    'preserves the exact V4 %s payment tolerance %s',
    async (command, slippage, expected, display) => {
      const args =
        command === 'v4:mint' ? ['--token0', 'SUN', '--token1', 'USDT'] : ['--token-id', '7']
      const action = await captureWriteAction([
        command,
        ...args,
        '--amount0',
        '10000',
        '--slippage',
        slippage,
      ])
      const plan = jest.fn().mockResolvedValue(v4Plan())
      await action.prepare({
        network: 'nile',
        runtime: { readContract: jest.fn().mockResolvedValue({ sqrtPriceX96: '1', tick: 0 }) },
        positions: { v4: { read: jest.fn().mockResolvedValue(v4PositionSnapshot()) } },
        liquidity: { v4: { add: { plan }, increase: { plan } } },
      })
      expect(plan).toHaveBeenCalledWith(expect.objectContaining({ slippage: expected }))
      expect(action.summary.Slippage).toBe(display)
    },
  )

  it('rejects V4 slippage above 100% even after many decimal places', async () => {
    const outputError = jest.fn()
    jest.doMock('../../src/lib/output', () => ({
      ...jest.requireActual('../../src/lib/output'),
      outputError,
    }))
    await expect(
      captureWriteAction([
        'v4:increase',
        '--token-id',
        '7',
        '--amount0',
        '1',
        '--slippage',
        '100.000000000000000001',
      ]),
    ).resolves.toBeUndefined()
    expect(outputError).toHaveBeenCalledWith(
      'Invalid --slippage',
      new Error('--slippage must be a percentage between 0 and 100'),
    )
  })

  it('uses tokenId-derived V4 pool data and legacy CLI amount semantics', async () => {
    const action = await captureWriteAction([
      'v4:increase',
      '--token-id',
      '7',
      '--token0',
      'SUN',
      '--token1',
      'USDT',
      '--amount1',
      '200',
      '--slippage',
      '0.01',
    ])
    const plan = jest.fn().mockResolvedValue(v4Plan())
    const read = jest.fn().mockResolvedValue(v4PositionSnapshot())
    const sdk = {
      positions: { v4: { read } },
      liquidity: { v4: { increase: { plan } } },
    }

    await action.prepare(sdk)
    await action.execute(sdk)
    expect(read).toHaveBeenCalledTimes(1)
    expect(action.summary).toMatchObject({
      Token0: `SUN (${nileSun})`,
      Token1: `USDT (${nileUsdt})`,
      Fee: 500,
    })
    expect(plan).toHaveBeenCalledWith({
      tokenId: '7',
      amount0: undefined,
      amount1: '200',
      amountInputMode: 'legacy-cli',
      slippage: '0.01%',
      roundingMode: 'floor',
      approval: 'none',
      includeComputedMetadata: true,
      transactionMode: 'multicall',
      ttlSeconds: 1800,
      deadline: undefined,
    })
    expect(action.summary.Slippage).toBe('0.01%')
    const { planRouterPermit2Authorization } = require('@sun-protocol/sun-sdk-protocols')
    expect(planRouterPermit2Authorization).toHaveBeenCalledTimes(2)
    expect(planRouterPermit2Authorization).toHaveBeenCalledWith(undefined, {
      owner: nileSun,
      token: nileUsdt,
      spender: nileUsdt,
      amount: '200',
      approval: 'approve',
      approveAmountType: 'exact',
      ttlSeconds: 3600,
    })
  })

  it.each(
    [
      ['v4:mint', '--token0', 'SUN', '--token1', 'USDT'],
      ['v4:increase', '--token-id', '7'],
    ].map((args) => ({ command: args[0], args })),
  )('checks new Permit2 approvals after confirmation in $command', async ({ args }) => {
    const action = await captureWriteAction([...args, '--amount0', '100', '--deadline', '8200'])
    const {
      executeTransactionPlan,
      planRouterPermit2Authorization,
    } = require('@sun-protocol/sun-sdk-protocols')
    planRouterPermit2Authorization.mockResolvedValueOnce({
      actions: [
        {
          type: 'contract-call',
          functionSelector: 'approve(address,uint256)',
        },
        {
          type: 'contract-call',
          functionSelector: 'approve(address,address,uint160,uint48)',
          parameters: [nileSun, nileUsdt, '100', '4600'].map((value) => ({ value })),
        },
      ],
    })
    const plan = jest.fn().mockResolvedValue(v4Plan())
    const now = jest.fn().mockReturnValue(1000_000)
    const sdk = {
      network: 'nile',
      context: { now },
      runtime: { readContract: jest.fn().mockResolvedValue({ sqrtPriceX96: '1', tick: 0 }) },
      positions: { v4: { read: jest.fn().mockResolvedValue(v4PositionSnapshot()) } },
      liquidity: { v4: { add: { plan }, increase: { plan } } },
    }
    await action.prepare(sdk)

    now.mockReturnValue(4599_000)
    await expect(action.execute(sdk)).resolves.toMatchObject({ txResult: { txid: 'v4-tx' } })
    expect(executeTransactionPlan).toHaveBeenCalledTimes(1)
    executeTransactionPlan.mockClear()

    now.mockReturnValue(4600_000)
    await expect(action.execute(sdk)).rejects.toMatchObject({
      code: 'PERMIT2_APPROVAL_EXPIRED',
      message: 'V4 Permit2 approval expired. Run the command again.',
    })
    expect(executeTransactionPlan).not.toHaveBeenCalled()
  })

  it('lets the SDK derive the V4 pool key for remove and collect', async () => {
    const removeAction = await captureWriteAction([
      'v4:decrease',
      '--token-id',
      '7',
      '--liquidity',
      '10',
      '--min0',
      '1',
    ])
    const remove = jest.fn().mockResolvedValue({ txids: ['remove-tx'] })
    const removeRead = jest.fn().mockResolvedValue(v4PositionSnapshot())
    const removeSdk = { positions: { v4: { read: removeRead, remove: { execute: remove } } } }
    await removeAction.prepare(removeSdk)
    await removeAction.execute(removeSdk)
    expect(removeRead).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith(
      expect.objectContaining({
        tokenId: '7',
        liquidity: '10',
        amount0Min: '1',
        amount1Min: undefined,
        slippage: undefined,
        transactionMode: 'multicall',
        settlementMode: 'close-currency',
        deadline: undefined,
      }),
    )
    expect(remove.mock.calls[0][0]).not.toHaveProperty('poolKey')

    const collectAction = await captureWriteAction(['v4:collect', '--token-id', '7'])
    const collect = jest.fn().mockResolvedValue({ txids: ['collect-tx'] })
    const collectRead = jest.fn().mockResolvedValue(v4PositionSnapshot())
    const collectSdk = {
      positions: { v4: { read: collectRead, collect: { execute: collect } } },
    }
    await collectAction.prepare(collectSdk)
    await collectAction.execute(collectSdk)
    expect(collectRead).toHaveBeenCalledTimes(1)
    expect(collect).toHaveBeenCalledWith({
      tokenId: '7',
      deadline: undefined,
      transactionMode: 'multicall',
      settlementMode: 'close-currency',
      ttlSeconds: 1800,
    })
  })

  it('maps reversed V4 token inputs and corresponding amounts to position order', async () => {
    const increaseAction = await captureWriteAction([
      'v4:increase',
      '--token-id',
      '7',
      '--token0',
      'USDT',
      '--token1',
      'SUN',
      '--amount0',
      '200',
      '--amount1',
      '100',
    ])
    const increase = jest.fn().mockResolvedValue(v4Plan())
    const increaseSdk = {
      positions: { v4: { read: jest.fn().mockResolvedValue(v4PositionSnapshot()) } },
      liquidity: { v4: { increase: { plan: increase } } },
    }
    await increaseAction.prepare(increaseSdk)
    await expect(increaseAction.execute(increaseSdk)).resolves.toMatchObject({
      computedAmounts: { amount0Desired: '200', amount1Desired: '100' },
    })
    expect(increase).toHaveBeenCalledWith(
      expect.objectContaining({ amount0: '100', amount1: '200', slippage: '0%' }),
    )

    const decreaseAction = await captureWriteAction([
      'v4:decrease',
      '--token-id',
      '7',
      '--liquidity',
      '10',
      '--token0',
      'USDT',
      '--token1',
      'SUN',
      '--min0',
      '22',
      '--min1',
      '11',
    ])
    const remove = jest.fn().mockResolvedValue({ txids: ['remove-reversed-tx'] })
    const decreaseSdk = {
      positions: {
        v4: {
          read: jest.fn().mockResolvedValue(v4PositionSnapshot()),
          remove: { execute: remove },
        },
      },
    }
    await decreaseAction.prepare(decreaseSdk)
    await decreaseAction.execute(decreaseSdk)
    expect(remove).toHaveBeenCalledWith(
      expect.objectContaining({ amount0Min: '11', amount1Min: '22' }),
    )
  })

  it('rejects V4 position token and fee assertions that do not match tokenId', async () => {
    const tokenAction = await captureWriteAction([
      'v4:collect',
      '--token-id',
      '7',
      '--token0',
      'TRX',
      '--token1',
      'USDT',
    ])
    const tokenSdk = {
      positions: { v4: { read: jest.fn().mockResolvedValue(v4PositionSnapshot()) } },
    }
    await expect(tokenAction.prepare(tokenSdk)).rejects.toMatchObject({ code: 'INVALID_PARAMS' })

    const feeAction = await captureWriteAction(['v4:collect', '--token-id', '7', '--fee', '3000'])
    const feeSdk = {
      positions: { v4: { read: jest.fn().mockResolvedValue(v4PositionSnapshot()) } },
    }
    await expect(feeAction.prepare(feeSdk)).rejects.toMatchObject({ code: 'INVALID_PARAMS' })
  })

  it('keeps native TRX unwrapped for V4 SDK calls', async () => {
    const action = await captureWriteAction([
      'v4:mint',
      '--token0',
      'TRX',
      '--token1',
      'USDT',
      '--amount0',
      '100',
      '--tick-lower',
      '-100',
      '--tick-upper',
      '100',
    ])
    const plan = jest.fn().mockResolvedValue(v4Plan())
    const readContract = jest.fn().mockResolvedValue({ sqrtPriceX96: '1', tick: 0 })

    await action.prepare({
      network: 'nile',
      runtime: { readContract },
      liquidity: { v4: { add: { plan } } },
    })

    expect(plan).toHaveBeenCalledWith(
      expect.objectContaining({
        token0: 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb',
        token1: 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf',
      }),
    )
  })
})
