import { EnvWalletProvider } from '@bankofai/agent-wallet'
import { TronWeb, Trx, utils } from 'tronweb'
import { AgentWalletSdkAdapter } from '../../../src/lib/sdk/wallet'

const tx = {
  raw_data_hex: '0801',
  txID: 'fb8da7eb5b1b399e7321179dac9e9f65773d7331e1e30554e3911e4325e1ef19',
}
const signature = ['ab'.repeat(65)]
const payload = {
  domain: { name: 'Sun', chainId: 3448148188 },
  types: { Message: [{ name: 'value', type: 'string' }] },
  primaryType: 'Message',
  message: { value: 'offline test' },
}

describe('AgentWalletSdkAdapter', () => {
  it('signs a transaction and typed data offline using the actual wallet SDK', async () => {
    const provider = new EnvWalletProvider({
      network: 'tron:3448148188',
      env: { AGENT_WALLET_PRIVATE_KEY: '1'.repeat(64) },
    })
    const wallet = new AgentWalletSdkAdapter(await provider.getActiveWallet())
    expect(wallet.kind).toBe('custom')
    expect(wallet.capabilities).toEqual({
      signTransaction: true,
      signAndSendTransaction: false,
      signTypedData: true,
      userInteractive: false,
    })
    const address = await wallet.getAddress()
    expect(address).toBe('TCLBgkbfVkJroVBJVqBEsxtPNQEQMTQCLQ')
    const signed = await wallet.signTransaction({ raw_data_hex: tx.raw_data_hex })
    expect(signed).toMatchObject(tx)
    const [sig] = signed.signature ?? []
    expect(TronWeb.address.fromHex(utils.crypto.ecRecover(tx.txID, sig))).toBe(address)

    if (!wallet.signTypedData) throw new Error('Expected typed-data support')
    const typedSig = await wallet.signTypedData(payload)
    expect(
      Trx.verifyTypedData(payload.domain, payload.types, payload.message, typedSig, address),
    ).toBe(true)
  })

  it('only uses signatures from a TRON result and reports optional capabilities', async () => {
    const signer = {
      getAddress: jest.fn(),
      signTransaction: jest.fn().mockResolvedValue({
        family: 'tron',
        transaction: { ...tx, raw_data: { changed: true }, signature },
      }),
    }
    const wallet = new AgentWalletSdkAdapter(signer)
    expect(wallet.capabilities.signTypedData).toBe(false)
    expect(wallet.signTypedData).toBeUndefined()
    expect(wallet).not.toHaveProperty('signMessage')
    await expect(wallet.signTransaction(tx)).resolves.toEqual({ ...tx, signature })
    expect(signer.signTransaction).toHaveBeenCalledWith(tx)
  })

  it.each([
    { family: 'evm', rawTransaction: '0x00' },
    { family: 'tron', transaction: { txID: '00'.repeat(32), signature } },
    { family: 'tron', transaction: { signature: [] } },
    { family: 'tron', transaction: { signature: ['invalid'] } },
  ])('rejects incompatible signing result %#', async (result) => {
    const wallet = new AgentWalletSdkAdapter({
      getAddress: jest.fn(),
      signTransaction: jest.fn().mockResolvedValue(result),
    })
    await expect(wallet.signTransaction(tx)).rejects.toThrow('TRON')
  })

  it.each([{ ...tx, txID: '00'.repeat(32) }, { raw_data_hex: 'abc' }, { raw_data_hex: 'xx' }])(
    'rejects inconsistent or malformed input before signing %#',
    async (input) => {
      const signTransaction = jest.fn()
      const wallet = new AgentWalletSdkAdapter({ getAddress: jest.fn(), signTransaction })
      await expect(wallet.signTransaction(input)).rejects.toThrow('TRON')
      expect(signTransaction).not.toHaveBeenCalled()
    },
  )
})
