import { resolveWalletProvider } from '@bankofai/agent-wallet'
import type { WalletAdapter } from '@sun-protocol/sun-sdk-runtime'
import { getAgentWalletNetwork } from './sdk/factory'
import { AgentWalletSdkAdapter } from './sdk/wallet'

export type Wallet = WalletAdapter

let _wallet: Wallet | null = null

export async function initWallet(): Promise<void> {
  _wallet = null
  const network = getAgentWalletNetwork(process.env.TRON_NETWORK || 'mainnet')
  // A 2.x password selected file-backed storage. Never silently switch to an environment key.
  if (process.env.AGENT_WALLET_PASSWORD?.trim()) return
  try {
    const provider = resolveWalletProvider({ network })
    const activeWallet = await provider.getActiveWallet()
    if (activeWallet === null || activeWallet === undefined) {
      _wallet = null
      return
    }
    _wallet = new AgentWalletSdkAdapter(activeWallet)
  } catch {
    _wallet = null
  }
}

export function getWallet(): Wallet {
  if (!_wallet) {
    if (process.env.AGENT_WALLET_PASSWORD?.trim()) {
      throw new Error('Migrate your wallet to agent-wallet 3.x and unset AGENT_WALLET_PASSWORD.')
    }
    throw new Error(
      'No wallet configured. Check your agent-wallet 3.x config or set AGENT_WALLET_PRIVATE_KEY or AGENT_WALLET_MNEMONIC.',
    )
  }
  return _wallet
}

export function isWalletConfigured(): boolean {
  return _wallet !== null
}

export async function getWalletAddress(): Promise<string> {
  return getWallet().getAddress()
}
