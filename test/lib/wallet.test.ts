describe('wallet', () => {
  const originalEnv = process.env

  beforeEach(() => {
    jest.resetModules()
    jest.clearAllMocks()
    process.env = { ...originalEnv }
    delete process.env.TRON_NETWORK
    delete process.env.AGENT_WALLET_PASSWORD
    delete process.env.AGENT_WALLET_PRIVATE_KEY
    delete process.env.AGENT_WALLET_MNEMONIC
    delete process.env.AGENT_WALLET_MNEMONIC_ACCOUNT_INDEX
    delete process.env.AGENT_WALLET_DIR
  })

  afterAll(() => {
    process.env = originalEnv
  })

  function loadWalletModule(options?: {
    activeWallet?: Record<string, any>
    getActiveWalletError?: Error
    getActiveWalletValue?: Record<string, any> | null
  }) {
    const activeWallet = options?.activeWallet ?? {
      getAddress: jest.fn().mockResolvedValue('TWalletAddress'),
      signTransaction: jest.fn(),
      signTypedData: jest.fn().mockResolvedValue('0xsignedtypeddata'),
    }

    const provider = {
      getActiveWallet: options?.getActiveWalletError
        ? jest.fn().mockRejectedValue(options.getActiveWalletError)
        : jest
            .fn()
            .mockResolvedValue(
              options?.getActiveWalletValue === undefined
                ? activeWallet
                : options.getActiveWalletValue,
            ),
    }

    const resolveWalletProvider = jest.fn().mockReturnValue(provider)

    jest.doMock('@bankofai/agent-wallet', () => ({
      resolveWalletProvider,
    }))

    const walletModule = require('../../src/lib/wallet')
    return {
      walletModule,
      activeWallet,
      provider,
      resolveWalletProvider,
    }
  }

  it('leaves wallet unconfigured when the wallet provider cannot resolve an active wallet', async () => {
    const { walletModule, resolveWalletProvider, provider } = loadWalletModule({
      getActiveWalletError: new Error('No active wallet'),
    })

    await walletModule.initWallet()

    expect(walletModule.isWalletConfigured()).toBe(false)
    expect(resolveWalletProvider).toHaveBeenCalledWith({ network: 'tron:728126428' })
    expect(provider.getActiveWallet).toHaveBeenCalledTimes(1)
    expect(() => walletModule.getWallet()).toThrow('No wallet configured')
  })

  it('leaves wallet unconfigured when the wallet provider returns null', async () => {
    const { walletModule, resolveWalletProvider, provider } = loadWalletModule({
      getActiveWalletValue: null,
    })

    await walletModule.initWallet()

    expect(walletModule.isWalletConfigured()).toBe(false)
    expect(resolveWalletProvider).toHaveBeenCalledWith({ network: 'tron:728126428' })
    expect(provider.getActiveWallet).toHaveBeenCalledTimes(1)
    expect(() => walletModule.getWallet()).toThrow('No wallet configured')
  })

  it.each([
    ['mainnet', 'tron:728126428'],
    ['nile', 'tron:3448148188'],
    ['shasta', 'tron:2494104990'],
    ['testnet', 'tron:3448148188'],
    ['tron', 'tron:728126428'],
  ])('selects the correct wallet network for %s', async (name, network) => {
    process.env.TRON_NETWORK = name
    process.env.AGENT_WALLET_PRIVATE_KEY = 'private-key'
    process.env.AGENT_WALLET_DIR = '/tmp/agent-wallet'

    const { walletModule, resolveWalletProvider, provider } = loadWalletModule()

    await walletModule.initWallet()

    expect(resolveWalletProvider).toHaveBeenCalledWith({ network })
    expect(provider.getActiveWallet).toHaveBeenCalledTimes(1)
    expect(process.env.AGENT_WALLET_PRIVATE_KEY).toBe('private-key')
    expect(process.env.AGENT_WALLET_DIR).toBe('/tmp/agent-wallet')
    await expect(walletModule.getWalletAddress()).resolves.toBe('TWalletAddress')
  })

  it('does not fall back to mainnet for unsupported networks', async () => {
    process.env.TRON_NETWORK = 'unknown'
    const { walletModule, resolveWalletProvider } = loadWalletModule()
    await expect(walletModule.initWallet()).rejects.toThrow('Unsupported SDK network')
    expect(resolveWalletProvider).not.toHaveBeenCalled()
    expect(walletModule.isWalletConfigured()).toBe(false)
  })

  it('does not switch a password-based wallet to an environment key', async () => {
    process.env.AGENT_WALLET_PASSWORD = 'legacy'
    process.env.AGENT_WALLET_PRIVATE_KEY = '1'.repeat(64)
    const { walletModule, resolveWalletProvider } = loadWalletModule()
    await walletModule.initWallet()
    expect(resolveWalletProvider).not.toHaveBeenCalled()
    expect(() => walletModule.getWallet()).toThrow('unset AGENT_WALLET_PASSWORD')
  })

  it('normalizes a prefixed typed-data signature', async () => {
    const { walletModule, activeWallet } = loadWalletModule()
    await walletModule.initWallet()
    const payload = {
      domain: { name: 'Sun', chainId: 728126428 },
      types: { Permit: [{ name: 'owner', type: 'address' }] },
      primaryType: 'Permit',
      message: { owner: 'TWalletAddress' },
    }
    await expect(walletModule.getWallet().signTypedData(payload)).resolves.toBe('signedtypeddata')
    expect(activeWallet.signTypedData).toHaveBeenCalledWith(payload)
  })
})
