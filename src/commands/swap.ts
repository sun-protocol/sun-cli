import { Command } from 'commander'
import { assertTronAddress, formatUnits, type JsonObject } from '@sun-protocol/sun-sdk-core'
import {
  planRouterPermit2Authorization,
  type SwapRouterPlanInput,
  type TransactionPlan,
} from '@sun-protocol/sun-sdk-protocols'
import { getNetwork } from '../lib/context'
import { writeAction, writeRuntimeAction, readRuntimeAction as readAction } from '../lib/command'
import { isJsonMode, output, outputError, withSpinner } from '../lib/output'
import { resolveTokenAddress, getSymbolOrAddress } from '../lib/tokens'
import { toCliTxResult } from '../lib/sdk/compat'
import { createSunSDK, resolveCallAbi } from '../lib/sdk/factory'
import { parseDecimalSlippage } from '../lib/slippage'
import { TRX_ADDRESS, WTRX_MAINNET, WTRX_NILE } from '../lib/sdk/constants'
import type { CliSunSDK } from '../lib/sdk/types'

const ROUTER_API: Record<string, string> = {
  mainnet: 'https://rot.endjgfsv.link',
  nile: 'https://tnrouter.endjgfsv.link',
}

interface RouteData {
  amountIn: string
  amountOut: string
  symbols: string[]
  poolVersions: string[]
  impact: string
  tokens?: string[]
  amountInRaw?: string
  amountOutRaw?: string
}

const ROUTER_ALLOWANCE_TTL_SECONDS = 3600
const SUNPUMP_TRADING_STATE = 1

/** Compose the CLI's authorization policy using the public SUN SDK 0.2.1 planner. */
async function executeRouterSwap(sdk: CliSunSDK, input: SwapRouterPlanInput) {
  const router = sdk.swap.router
  if (input.quote.kind === 'wtrx' || input.quote.tokenIn === TRX_ADDRESS) {
    return router.execute(input)
  }

  const plan = await router.plan({ ...input, approval: 'none' })
  if (!plan.owner) throw new Error('Router swap plan is missing a wallet')
  const authorization = await planRouterPermit2Authorization(sdk.context, {
    owner: plan.owner,
    token: assertTronAddress(input.quote.tokenIn, 'tokenIn'),
    amount: input.quote.amountIn,
    approval: 'auto',
    approveAmountType: 'exact',
    ttlSeconds: ROUTER_ALLOWANCE_TTL_SECONDS,
  })
  if (authorization.mode !== 'typed-data') {
    return router.execute({ ...plan, approvals: authorization.actions })
  }

  const [transaction] = plan.transactions
  const { signatureActionId, permitSingle } = authorization
  if (
    plan.transactions.length !== 1 ||
    transaction?.type !== 'deferred-contract-call' ||
    transaction.materialization.kind !== 'universal-router-swap' ||
    !signatureActionId ||
    !permitSingle
  ) {
    throw new Error('Router swap plan cannot use the requested Permit2 authorization')
  }

  return router.execute({
    ...plan,
    approvals: authorization.actions,
    transactions: [
      {
        ...transaction,
        materialization: {
          ...transaction.materialization,
          data: {
            ...transaction.materialization.data,
            signatureActionId,
            permitSingle: permitSingle as JsonObject,
          },
        },
      },
    ],
  })
}

function formatWtrxRoute(
  quote: { amountIn: string; amountOut: string },
  symbols: string[],
): RouteData {
  return {
    amountIn: formatUnits(BigInt(quote.amountIn), 6),
    amountOut: formatUnits(BigInt(quote.amountOut), 6),
    symbols,
    poolVersions: ['wtrx'],
    impact: '0',
  }
}

async function fetchSwapQuote(
  tokenIn: string,
  tokenOut: string,
  amountIn: string,
  network: string,
): Promise<RouteData[]> {
  const baseUrl = ROUTER_API[network]
  if (!baseUrl) {
    throw new Error(`Unsupported network: ${network}. Supported: mainnet, nile`)
  }

  const wtrx = network === 'nile' ? WTRX_NILE : WTRX_MAINNET
  if (
    (tokenIn === TRX_ADDRESS && tokenOut === wtrx) ||
    (tokenIn === wtrx && tokenOut === TRX_ADDRESS)
  ) {
    const sdk = await createSunSDK({ network })
    const quote = await sdk.swap.router.quote({ tokenIn, tokenOut, amountIn })
    if (quote.kind !== 'wtrx') throw new Error('Expected a direct TRX/WTRX quote')
    return [
      {
        ...formatWtrxRoute(quote, [
          getSymbolOrAddress(tokenIn, network),
          getSymbolOrAddress(tokenOut, network),
        ]),
        tokens: [quote.tokenIn, quote.tokenOut],
        amountInRaw: quote.amountIn,
        amountOutRaw: quote.amountOut,
      },
    ]
  }

  const url = new URL('/swap/routerUniversal', baseUrl)
  url.searchParams.append('fromToken', tokenIn)
  url.searchParams.append('toToken', tokenOut)
  url.searchParams.append('amountIn', amountIn)
  url.searchParams.append('typeList', '')
  url.searchParams.append('maxCost', '3')
  url.searchParams.append('includeUnverifiedV4Hook', 'true')

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  })

  if (!response.ok) {
    throw new Error(`Router API HTTP error: ${response.status}`)
  }

  const data = (await response.json()) as { code: number; message?: string; data?: RouteData[] }
  if (data.code !== 0) {
    throw new Error(`Router API error: ${data.message || 'Unknown error'}`)
  }

  return data.data || []
}

export function registerSwapCommands(program: Command) {
  program
    .command('swap <tokenIn> <tokenOut> <amountIn>')
    .description('Swap tokens via Universal Router (high-level, finds best route)')
    .option('--slippage <n>', 'Slippage tolerance as decimal (e.g. 0.005 for 0.5%)', '0.005')
    .action(async (tokenInArg: string, tokenOutArg: string, amountIn: string, opts) => {
      const network = getNetwork()
      let slippage
      try {
        slippage = parseDecimalSlippage(opts.slippage)
      } catch (err) {
        outputError('Invalid --slippage', err)
        return
      }

      let tokenIn: string, tokenOut: string
      try {
        tokenIn = resolveTokenAddress(tokenInArg, network)
        tokenOut = resolveTokenAddress(tokenOutArg, network)
      } catch (err: any) {
        console.error(err.message)
        process.exitCode = 1
        return
      }

      const tokenInDisplay = getSymbolOrAddress(tokenIn, network)
      const tokenOutDisplay = getSymbolOrAddress(tokenOut, network)
      const trxIn = tokenIn === TRX_ADDRESS
      const trxOut = tokenOut === TRX_ADDRESS
      const pumpToken = trxIn ? tokenOut : tokenIn
      const canUseSunPump = network === 'mainnet' && trxIn !== trxOut && pumpToken !== WTRX_MAINNET
      const summary = {
        'Token In': `${tokenInDisplay} (${tokenIn})`,
        'Token Out': `${tokenOutDisplay} (${tokenOut})`,
        'Amount In': amountIn,
        Slippage: slippage.display,
        Venue: canUseSunPump ? 'Auto (SunPump or Universal Router)' : 'Universal Router / WTRX',
        Network: network,
      }
      let pumpSwap: { plan: TransactionPlan; route: RouteData } | undefined

      await writeAction({
        title: 'Swap Preview',
        summary,
        prepare: async (sdk) => {
          const isTrading =
            canUseSunPump &&
            (await sdk.pump.state({ token: pumpToken }).catch(() => undefined)) ===
              SUNPUMP_TRADING_STATE
          if (!isTrading) {
            const wrapped = trxIn !== trxOut && pumpToken === sdk.chain.contracts.wtrx
            summary.Venue = wrapped ? 'WTRX' : 'Universal Router'
            return
          }
          const input = { token: pumpToken, slippage: slippage.sdk, launchpadOnly: true }
          const plan = trxIn
            ? await sdk.pump.buy.plan({ ...input, trxAmount: amountIn })
            : await sdk.pump.sell.plan({ ...input, tokenAmount: amountIn })
          const quotedOut = trxIn ? plan.metadata.quotedTokenAmount : plan.metadata.quotedTrxAmount
          if (typeof quotedOut !== 'string')
            throw new Error('SunPump plan is missing a quote amount')
          pumpSwap = {
            plan,
            route: {
              amountIn,
              amountOut: quotedOut,
              symbols: trxIn ? ['TRX', 'MEME'] : ['MEME', 'TRX'],
              poolVersions: ['sunpump'],
              impact: 'N/A',
            },
          }
          summary.Venue = 'SunPump'
        },
        confirmMsg: 'Execute this swap?',
        spinnerLabel: 'Executing swap...',
        errorLabel: 'Swap failed',
        execute: async (sdk) => {
          if (pumpSwap) {
            const result = trxIn
              ? await sdk.pump.buy.execute(pumpSwap.plan)
              : await sdk.pump.sell.execute(pumpSwap.plan)
            if (result.finalResult?.type !== 'transaction') {
              throw new Error('SunPump swap did not return a transaction')
            }
            return { txid: result.finalResult.txid, route: pumpSwap.route }
          }
          const quote = await sdk.swap.router.quote({
            tokenIn,
            tokenOut,
            amountIn,
          })
          const route = quote.kind === 'wtrx' ? quote.route : quote.bestRoute
          const result = await executeRouterSwap(sdk, {
            quote,
            route,
            slippage: slippage.sdk,
            // SunKit router swaps used a one-hour transaction deadline.
            transactionValidForSeconds: 3600,
          })
          return {
            txid: (toCliTxResult(result) as { txid: string }).txid,
            route:
              quote.kind === 'wtrx'
                ? formatWtrxRoute(quote, [tokenInDisplay, tokenOutDisplay])
                : {
                    amountIn: quote.bestRoute.amountIn,
                    amountOut: quote.bestRoute.amountOut,
                    symbols: quote.bestRoute.symbols,
                    poolVersions: quote.bestRoute.poolVersions,
                    impact: quote.bestRoute.impact,
                  },
          }
        },
        onSuccess: async (result: any) => {
          if (!isJsonMode()) {
            const chalk = (await import('chalk')).default
            console.log()
            console.log(chalk.green('Swap executed successfully'))
            console.log(`  TxID: ${chalk.bold(result.txid)}`)
            if (result.tronscanUrl) {
              console.log(`  Tronscan: ${chalk.underline(result.tronscanUrl)}`)
            }
            if (result.route) {
              console.log(`  Route: ${result.route.symbols?.join(' → ')}`)
              console.log(`  Amount Out: ${result.route.amountOut}`)
              console.log(`  Price Impact: ${result.route.impact}`)
            }
          }
        },
      })
    })

  program
    .command('swap:quote <tokenIn> <tokenOut> <amountIn>')
    .description('Get swap quote without executing (read-only)')
    .option('--all', 'Show all available routes instead of just the best one')
    .action(async (tokenInArg: string, tokenOutArg: string, amountIn: string, opts) => {
      try {
        const network = getNetwork()

        let tokenIn: string, tokenOut: string
        try {
          tokenIn = resolveTokenAddress(tokenInArg, network)
          tokenOut = resolveTokenAddress(tokenOutArg, network)
        } catch (err: any) {
          outputError('Invalid token', err)
          return
        }

        const routes = await withSpinner('Fetching quote...', () =>
          fetchSwapQuote(tokenIn, tokenOut, amountIn, network),
        )

        if (!routes || routes.length === 0) {
          outputError('No route found', new Error('No route available for this token pair'))
          return
        }

        const displayRoutes = opts.all ? routes : [routes[0]]

        if (isJsonMode()) {
          output(opts.all ? routes : routes[0])
        } else {
          const chalk = (await import('chalk')).default
          console.log()
          console.log(chalk.bold(`Found ${routes.length} route(s) for swap:`))
          console.log()

          for (let i = 0; i < displayRoutes.length; i++) {
            const route = displayRoutes[i]
            if (displayRoutes.length > 1) {
              console.log(chalk.cyan(`Route ${i + 1}:`))
            }
            console.log(`  ${chalk.gray('Path:')}         ${route.symbols.join(' → ')}`)
            console.log(`  ${chalk.gray('Pools:')}        ${route.poolVersions.join(' → ')}`)
            console.log(`  ${chalk.gray('Amount In:')}    ${route.amountIn}`)
            console.log(`  ${chalk.gray('Amount Out:')}   ${chalk.green(route.amountOut)}`)
            console.log(`  ${chalk.gray('Price Impact:')} ${route.impact}`)
            if (displayRoutes.length > 1) console.log()
          }

          if (!opts.all && routes.length > 1) {
            console.log()
            console.log(
              chalk.gray(`  (${routes.length - 1} more route(s) available, use --all to see them)`),
            )
          }
        }
      } catch (err: any) {
        outputError('Quote failed', err)
      }
    })

  program
    .command('swap:quote-raw')
    .description('Quote an exact-input swap via smart router contract (low-level)')
    .requiredOption('--router <address>', 'Smart router contract address')
    .option('--fn <name>', 'Quote function name', 'quoteExactInput')
    .requiredOption('--args <json>', 'Arguments as JSON array')
    .option('--abi <json>', 'Optional router ABI as JSON array')
    .action(async (opts) => {
      await readAction({
        spinnerLabel: 'Quoting swap...',
        errorLabel: 'Quote failed',
        execute: async (sdk) =>
          sdk.runtime.contract.read({
            address: opts.router,
            functionName: opts.fn,
            args: JSON.parse(opts.args),
            abi: await resolveCallAbi(sdk.runtime, opts.router, opts.abi),
          }),
        transform: (result) => ({ result }),
      })
    })

  program
    .command('swap:exact-input')
    .description('Execute a low-level swapExactInput via smart router')
    .requiredOption('--router <address>', 'Smart router contract address')
    .option('--fn <name>', 'Swap function name', 'swapExactInput')
    .requiredOption('--args <json>', 'Arguments as JSON array')
    .option('--value <sun>', 'TRX call value in Sun')
    .option('--abi <json>', 'Optional router ABI as JSON array')
    .action(async (opts) => {
      await writeRuntimeAction({
        title: 'SwapExactInput',
        summary: {
          Router: opts.router,
          Function: opts.fn,
          Args: opts.args,
          Value: opts.value || '0',
        },
        confirmMsg: 'Execute this swap?',
        spinnerLabel: 'Executing swap...',
        errorLabel: 'SwapExactInput failed',
        execute: async (kit) =>
          kit.runtime.contract
            .write({
              address: opts.router,
              functionName: opts.fn,
              args: JSON.parse(opts.args),
              callValue: opts.value === undefined ? undefined : BigInt(opts.value),
              abi: await resolveCallAbi(kit.runtime, opts.router, opts.abi),
            })
            .then(toCliTxResult),
      })
    })
}
