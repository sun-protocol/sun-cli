import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runCli } from '../helpers/run-cli'

describe('agent-wallet configuration', () => {
  const fixture = {
    type: 'raw_secret',
    params: { source: 'private_key', private_key: '1'.repeat(64) },
  }

  async function readAddress(wallets: Record<string, unknown>) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sun-cli-config-'))
    try {
      fs.writeFileSync(
        path.join(dir, 'wallets_config.json'),
        JSON.stringify({ active_wallet: 'fixture', wallets }),
      )
      return await runCli(['--json', '--network', 'nile', 'wallet', 'address'], {
        env: { AGENT_WALLET_DIR: dir },
      })
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }

  it('resolves the configured TRON address through the wallet SDK', async () => {
    const result = await readAddress({ fixture })
    expect(result.code).toBe(0)
    expect(JSON.parse(result.stdout)).toMatchObject({
      address: 'TCLBgkbfVkJroVBJVqBEsxtPNQEQMTQCLQ',
    })
  })

  it('rejects a mismatched wallet type even when the active wallet is valid', async () => {
    const result = await readAddress({ fixture, invalid: { ...fixture, type: 'local_secure' } })
    expect(result.code).toBe(1)
    expect(JSON.parse(result.stdout)).toMatchObject({ code: 'WALLET_NOT_CONFIGURED' })
  })
})
