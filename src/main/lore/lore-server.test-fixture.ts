import { spawn, type ChildProcess } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer as createHttpServer, type Server } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { requireThrowawayLoreHome } from './lore-repository.test-fixture'

/** Path of a `loreserver` binary; the suites that need a server are skipped without it. */
export const LORE_SERVER_BINARY = process.env.ORCA_LORE_SERVER_BINARY

const READY_DEADLINE_MS = 20_000

export type LoreTestServer = {
  repositoryUrl(name: string): string
  stop(): Promise<void>
  /** Stops the server and starts it again on the same ports and store, now refusing callers with no login. */
  restartRequiringSignIn(): Promise<void>
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createNetServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() =>
        typeof address === 'object' && address ? resolve(address.port) : reject(address)
      )
    })
  })
}

async function waitUntilHealthy(server: ChildProcess, httpPort: number): Promise<void> {
  const deadline = Date.now() + READY_DEADLINE_MS
  while (Date.now() < deadline) {
    if (server.exitCode !== null || server.signalCode !== null) {
      throw new Error(
        `loreserver exited (${server.exitCode ?? server.signalCode}) before it was ready`
      )
    }
    const healthy = await fetch(`http://127.0.0.1:${httpPort}/health_check`).then(
      (response) => response.ok,
      () => false
    )
    if (healthy) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('loreserver did not become healthy in time')
}

async function stopProcess(server: ChildProcess): Promise<void> {
  if (server.exitCode !== null || server.signalCode !== null) {
    return
  }
  const exited = new Promise((resolve) => server.once('exit', resolve))
  server.kill()
  await exited
}

/** Serves one public key, which is all the server needs to start with sign-in required. */
async function startKeyServer(): Promise<{ url: string; close(): Promise<void> }> {
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({
    format: 'jwk'
  })
  const body = JSON.stringify({
    keys: [{ ...key, kid: 'orca-lore-test', use: 'sig', alg: 'RS256' }]
  })
  const server: Server = createHttpServer((_request, response) => {
    response.setHeader('content-type', 'application/json').end(body)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (typeof address !== 'object' || !address) {
    throw new Error('Key server has no address')
  }
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        // loreserver keeps its connection to the key endpoint open.
        server.closeAllConnections()
      })
  }
}

export async function startLoreTestServer(): Promise<LoreTestServer> {
  if (!LORE_SERVER_BINARY) {
    throw new Error('ORCA_LORE_SERVER_BINARY is not set')
  }
  requireThrowawayLoreHome()
  const binary = LORE_SERVER_BINARY
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'orca-lore-server-')))
  const configDirectory = join(directory, 'config')
  mkdirSync(configDirectory)
  const port = await freePort()
  const httpPort = await freePort()
  let server: ChildProcess | undefined
  let keyServer: Awaited<ReturnType<typeof startKeyServer>> | undefined

  async function start(signInConfig: string): Promise<void> {
    writeFileSync(
      join(configDirectory, 'local.toml'),
      [
        `[server.quic]\nhost = "127.0.0.1"\nport = ${port}`,
        `[server.grpc]\nhost = "127.0.0.1"\nport = ${port}`,
        `[server.http]\nhost = "127.0.0.1"\nport = ${httpPort}`,
        `[immutable_store.local]\npath = "${join(directory, 'store')}"`,
        `[mutable_store.local]\npath = "${join(directory, 'store')}"`,
        signInConfig
      ].join('\n\n')
    )
    const started = spawn(binary, ['--config', configDirectory], { stdio: 'ignore' })
    server = started
    // The server must not outlive a test run that is cut short.
    const kill = (): void => {
      started.kill('SIGKILL')
    }
    process.once('exit', kill)
    started.once('exit', () => process.off('exit', kill))
    await waitUntilHealthy(started, httpPort)
  }

  async function stopServer(): Promise<void> {
    if (server) {
      await stopProcess(server)
    }
  }

  async function stop(): Promise<void> {
    await stopServer()
    await keyServer?.close()
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }

  try {
    await start('')
  } catch (error) {
    await stop()
    throw error
  }

  return {
    repositoryUrl: (name) => `lore://127.0.0.1:${port}/${name}`,
    stop,
    async restartRequiringSignIn() {
      await stopServer()
      keyServer = await startKeyServer()
      await start(
        [
          `[server.auth]\njwt_issuer = "${keyServer.url}"\njwt_audience = ["orca-lore-test"]`,
          `[server.auth.jwk]\nendpoint = "${keyServer.url}/jwks.json"`,
          // The server refuses to start with sign-in required unless clients are told where to log in.
          `[environment.endpoint]\nauth_url = "ucs-auth://127.0.0.1:1"`
        ].join('\n\n')
      )
    }
  }
}
