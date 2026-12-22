import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runCli } from '../helpers/run-cli'

describe('agent-wallet configuration', () => {
  const fixture = {
    type: 'raw_secret',
    params: { source: 'private_key', private_key: '1'.repeat(64) },
  }

  async function readAddress(wallets: Record<string, unknown>, env: NodeJS.ProcessEnv = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sun-cli-config-'))
    try {
      fs.writeFileSync(
        path.join(dir, 'wallets_config.json'),
        JSON.stringify({ active_wallet: 'fixture', wallets }),
      )
      return await runCli(['--json', '--network', 'nile', 'wallet', 'address'], {
        env: { ...env, AGENT_WALLET_DIR: dir },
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
    const result = await readAddress({ fixture, invalid: { ...fixture, type: 'privy' } })
    expect(result.code).toBe(1)
    expect(JSON.parse(result.stdout)).toMatchObject({ code: 'WALLET_NOT_CONFIGURED' })
  })

  it('rejects a legacy local_secure configuration without using an environment key', async () => {
    const result = await readAddress(
      { fixture: { type: 'local_secure', params: { secret_ref: 'legacy' } } },
      { AGENT_WALLET_PRIVATE_KEY: fixture.params.private_key },
    )
    expect(result.code).toBe(1)
    expect(JSON.parse(result.stdout)).toMatchObject({ code: 'WALLET_NOT_CONFIGURED' })
  })

  it.each(['--agent-wallet-password=example', '-pexample'])(
    'rejects retired password syntax without echoing the value %#',
    async (flag) => {
      const result = await runCli([flag, 'wallet', 'address'])
      expect(result.code).toBe(1)
      expect(result.stderr).toContain('Wallet passwords were removed')
      expect(result.stdout + result.stderr).not.toContain('example')
    },
  )
})
