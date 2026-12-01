import { Fraction, type Network } from '@sun-protocol/sun-sdk-core'
import { nearestUsableTick, TickMath } from '@sun-protocol/sun-sdk-sunswap-v3'
import {
  computeV4PoolId,
  buildV4PoolSlot0Read,
  createV4PoolKey,
  encodeV4PoolParameters,
} from '@sun-protocol/sun-sdk-sunswap-v4'
import type { CliSunSDK } from './types'

const DEFAULT_TICK_RANGE_FACTOR = 100

const TICK_SPACING_BY_FEE: Record<number, number> = {
  100: 1,
  500: 10,
  3000: 60,
  10000: 200,
}

export function v4TickSpacingForFee(fee: number): number {
  return TICK_SPACING_BY_FEE[fee] ?? 10
}

export function v4PoolKeyFromCli(network: Network, token0: string, token1: string, fee: number) {
  return createV4PoolKey({
    network,
    currencyA: token0,
    currencyB: token1,
    fee,
    parameters: encodeV4PoolParameters({ tickSpacing: v4TickSpacingForFee(fee) }),
  })
}

interface V4MintTickInput {
  token0: string
  token1: string
  fee: number
  tickLower?: number
  tickUpper?: number
  sqrtPriceX96?: string
}

/** Resolve omitted V4 mint ticks from the pool state, as SunKit did. */
export async function resolveV4MintTicks(sdk: CliSunSDK, input: V4MintTickInput) {
  const tickSpacing = v4TickSpacingForFee(input.fee)
  const poolKey = v4PoolKeyFromCli(sdk.network, input.token0, input.token1, input.fee)
  const priceRead = buildV4PoolSlot0Read({ network: sdk.network, poolId: computeV4PoolId(poolKey) })
  const poolNotFound = () =>
    Object.assign(new Error('V4 pool is not initialized. Provide --sqrt-price to create it.'), {
      code: 'POOL_NOT_FOUND',
    })
  // Only the price slot determines ticks. Preserve the old explicit initial-price fallback.
  const slot = await sdk.runtime
    .readContract<Record<string, unknown>>(priceRead)
    .catch((cause): Record<string, unknown> => {
      if (input.sqrtPriceX96 === undefined) throw Object.assign(poolNotFound(), { cause })
      return { sqrtPriceX96: '0' }
    })
  const createPool = BigInt(String(slot.sqrtPriceX96 ?? slot[0])) === 0n
  if (createPool && input.sqrtPriceX96 === undefined) {
    throw poolNotFound()
  }
  const currentTick = createPool
    ? TickMath.getTickAtSqrtRatio(new Fraction(input.sqrtPriceX96!).quotient)
    : Number(slot.tick ?? slot[1])
  if (
    !Number.isInteger(currentTick) ||
    currentTick < TickMath.MIN_TICK ||
    currentTick > TickMath.MAX_TICK
  ) {
    throw new Error('V4 pool returned an invalid current tick')
  }
  const autoTick = (tick: number) =>
    nearestUsableTick(Math.max(TickMath.MIN_TICK, Math.min(TickMath.MAX_TICK, tick)), tickSpacing)

  return {
    tickSpacing,
    tickLower: input.tickLower ?? autoTick(currentTick - DEFAULT_TICK_RANGE_FACTOR * tickSpacing),
    tickUpper: input.tickUpper ?? autoTick(currentTick + DEFAULT_TICK_RANGE_FACTOR * tickSpacing),
    createPool,
  }
}
