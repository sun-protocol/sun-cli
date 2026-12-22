import { SunApiClient } from '@sun-protocol/sun-sdk-api'
import { getChainConfig } from '@sun-protocol/sun-sdk-chains'
import type { Network } from '@sun-protocol/sun-sdk-core'
import { SunSDK } from '@sun-protocol/sun-sdk-protocols'
import {
  createRuntime,
  createContractRuntime,
  type ContractRuntime,
  type RuntimeNetwork,
  type AbiItem,
  type Runtime,
  type TronClient,
  type WalletAdapter,
} from '@sun-protocol/sun-sdk-runtime'
import { TronWeb } from 'tronweb'
import { TRX_ADDRESS } from './constants'
import type { CliSunSDK } from './types'

export interface SdkRuntimeOptions {
  network?: string
  wallet?: WalletAdapter
  tronGridApiKey?: string
  rpcUrl?: string
}

const CLI_ROUTER_ENDPOINTS: Record<Network, string> = {
  mainnet: 'https://rot.endjgfsv.link',
  nile: 'https://tnrouter.endjgfsv.link',
}

export function getCliRouterEndpoint(network: Network): string {
  return CLI_ROUTER_ENDPOINTS[network]
}

export function getNetworkFromEnv(env: NodeJS.ProcessEnv = process.env): Network {
  const network = env.TRON_NETWORK || 'mainnet'
  if (network === 'mainnet' || network === 'nile') return network
  throw new Error(`Unsupported SDK network: ${network}`)
}

function getDefaultRpcUrl(network: RuntimeNetwork): string {
  if (network === 'shasta') return 'https://api.shasta.trongrid.io'
  return network === 'nile' ? 'https://nile.trongrid.io' : 'https://api.trongrid.io'
}

export function createReadonlyTronWeb(options: SdkRuntimeOptions = {}): TronWeb {
  const network = options.network ?? 'mainnet'
  const fullHost = options.rpcUrl || getDefaultRpcUrl(assertRuntimeNetwork(network))
  const headers = options.tronGridApiKey
    ? { 'TRON-PRO-API-KEY': options.tronGridApiKey }
    : undefined
  const tronWeb = new TronWeb({ fullHost, headers })
  // TronGrid requires owner_address even for constant calls. Set the zero address
  // as a read-only caller without introducing a signing key.
  tronWeb.setAddress(TRX_ADDRESS)
  return tronWeb
}

function assertSdkNetwork(network: string): Network {
  if (network === 'mainnet' || network === 'nile') return network
  throw new Error(`Unsupported SDK network: ${network}`)
}

function assertRuntimeNetwork(network: string): RuntimeNetwork {
  const normalized = network.toLowerCase()
  if (normalized === 'tron') return 'mainnet'
  if (normalized === 'testnet') return 'nile'
  if (normalized === 'mainnet' || normalized === 'nile' || normalized === 'shasta')
    return normalized
  throw new Error(`Unsupported SDK network: ${network}`)
}

export function getAgentWalletNetwork(network: string): string {
  const runtimeNetwork = assertRuntimeNetwork(network)
  // Shasta supports generic TRON calls but has no SUN protocol deployment.
  const chainId =
    runtimeNetwork === 'shasta' ? 2494104990 : getChainConfig(runtimeNetwork).uniswapChainId
  return `tron:${chainId}`
}

export async function createGenericRuntime(
  options: SdkRuntimeOptions = {},
): Promise<ContractRuntime> {
  const network = assertRuntimeNetwork(options.network ?? 'mainnet')
  const tronWeb = createReadonlyTronWeb(options)
  const { createTronWebClient } = require('@sun-protocol/sun-sdk-runtime/node') as {
    createTronWebClient(input: {
      network: RuntimeNetwork
      tronWeb: TronWeb
    }): TronClient<RuntimeNetwork>
  }
  return createContractRuntime({
    network,
    tronClient: createTronWebClient({ network, tronWeb }),
    wallet: options.wallet,
  })
}

/** The CLI's optional --abi keeps on-chain discovery local to this command. */
export async function resolveCallAbi(
  runtime: Pick<ContractRuntime, 'tronClient'>,
  address: string,
  json: string | undefined,
): Promise<readonly AbiItem[]> {
  if (json !== undefined) return JSON.parse(json) as readonly AbiItem[]
  if (!runtime.tronClient.getContractAbi)
    throw new Error('Provider does not support contract ABI discovery')
  return runtime.tronClient.getContractAbi(address)
}

export async function createSdkRuntime(options: SdkRuntimeOptions = {}): Promise<Runtime> {
  const network = assertSdkNetwork(options.network ?? 'mainnet')
  const tronWeb = createReadonlyTronWeb(options)
  const { createTronWebClient } = require('@sun-protocol/sun-sdk-runtime/node') as {
    createTronWebClient(input: { network: Network; tronWeb: TronWeb }): TronClient
  }
  const tronClient = createTronWebClient({
    network,
    tronWeb,
  })
  return createRuntime({
    network,
    tronClient,
    wallet: options.wallet,
  })
}

export function createSunApiClient(): SunApiClient {
  return new SunApiClient()
}

export async function createSunSDK(options: SdkRuntimeOptions = {}): Promise<CliSunSDK> {
  const network = assertSdkNetwork(options.network ?? 'mainnet')
  const runtime = await createSdkRuntime(options)
  const sdk = await SunSDK.create({
    network,
    runtime,
    endpoints: { router: getCliRouterEndpoint(network) },
  })
  if (!sdk.runtime) {
    throw new Error('SUN SDK runtime initialization failed')
  }
  return sdk as CliSunSDK
}
