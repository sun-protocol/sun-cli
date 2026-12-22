import { createHash } from 'node:crypto'
import type {
  SignedTronTransaction,
  TypedDataPayload,
  UnsignedTronTransaction,
  WalletAdapter,
} from '@sun-protocol/sun-sdk-runtime'
import type { Wallet as AgentWallet, Eip712Capable } from '@bankofai/agent-wallet'

function supportsTypedData(wallet: AgentWallet): wallet is AgentWallet & Eip712Capable {
  return 'signTypedData' in wallet && typeof wallet.signTypedData === 'function'
}

function transactionId(tx: UnsignedTronTransaction): string {
  const hex = tx.raw_data_hex?.replace(/^0x/, '')
  if (!hex || hex.length % 2 !== 0 || !/^[\da-f]+$/i.test(hex)) {
    throw new Error('Invalid TRON transaction raw_data_hex')
  }
  // Some signers trust a supplied txID. Check it against the bytes before signing.
  const id = createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex')
  if (tx.txID !== undefined && tx.txID.replace(/^0x/, '').toLowerCase() !== id) {
    throw new Error('TRON transaction ID does not match raw_data_hex')
  }
  return id
}

export class AgentWalletSdkAdapter implements WalletAdapter {
  readonly kind = 'custom' as const
  readonly capabilities: WalletAdapter['capabilities']
  readonly signTypedData?: (payload: TypedDataPayload) => Promise<string>

  constructor(private readonly agentWallet: AgentWallet) {
    if (supportsTypedData(agentWallet)) {
      this.signTypedData = async (payload) => {
        const signature = await agentWallet.signTypedData({ ...payload })
        return signature.replace(/^0x/, '')
      }
    }
    this.capabilities = {
      signTransaction: true,
      signAndSendTransaction: false,
      signTypedData: this.signTypedData !== undefined,
      userInteractive: false,
    }
  }

  async getAddress(): Promise<string> {
    return this.agentWallet.getAddress()
  }

  async signTransaction(tx: UnsignedTronTransaction): Promise<SignedTronTransaction> {
    const txID = transactionId(tx)
    const signed = await this.agentWallet.signTransaction({ ...tx, txID })
    if (signed.family !== 'tron') throw new Error('Expected a signed TRON transaction')

    const { txID: signedId, signature } = signed.transaction
    if (signedId !== undefined && signedId !== txID) {
      throw new Error('Wallet returned a different TRON transaction ID')
    }
    if (
      !Array.isArray(signature) ||
      signature.length === 0 ||
      !signature.every((s) => typeof s === 'string' && /^[\da-f]{130}$/i.test(s))
    ) {
      throw new Error('Wallet returned an invalid TRON signature')
    }
    // Keep the original transaction body even when an external signer returns a full object.
    return { ...tx, txID, signature }
  }
}
