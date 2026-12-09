import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { runProcessSync } from '@orca/process-host'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const {
  createPackagedRuntimeNodeModuleResources,
  prunePackagedNodePty,
  prunePackagedRuntimeNodeModules,
  readPackage
} = require('../../../packaged-runtime-node-modules.cjs')
const { copyPackagedTranscribeCpp } = require('../../../packaged-transcribe-cpp.cjs')
const { copyPackagedLoreSdk, missingLoreSdkPackages } = require('../../../packaged-lore-sdk.cjs')
const {
  minifyPackagedRuntimeNodeModules
} = require('../../../minify-packaged-runtime-node-modules.cjs')
const {
  prunedRuntimeModuleReferences,
  snapshotRuntimeModulePaths
} = require('../../../packaged-runtime-module-references.cjs')

function stagePackagedRuntimeResources(resourcesDir, electronPlatformName) {
  for (const { from, to } of createPackagedRuntimeNodeModuleResources(electronPlatformName)) {
    cpSync(from, join(resourcesDir, to), {
      recursive: true,
      dereference: true,
      // Why not the returned electron-builder globs: cpSync takes a predicate. This mirrors their
      // process-host dist-only and native .staging/.unusable rules; extra files only widen the walk.
      filter: (source) =>
        !relative(from, source)
          .split(sep)
          .some((segment) => segment === 'node_modules' || /\.(?:staging|unusable)-/.test(segment))
    })
  }
}

function listFiles(directory) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort()
}

function readVersion(packageDir) {
  return JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')).version
}

describe('packaged runtime node_modules prune', () => {
  let resourcesDir

  afterEach(() => {
    rmSync(resourcesDir, { recursive: true, force: true })
  })

  it('flags only imports whose target the prune deleted', () => {
    resourcesDir = realpathSync(mkdtempSync(join(tmpdir(), 'orca-runtime-prune-')))
    const nodeModulesDir = join(resourcesDir, 'node_modules')
    const packageDir = join(nodeModulesDir, 'ffi')
    mkdirSync(join(packageDir, 'src'), { recursive: true })
    writeFileSync(
      join(packageDir, 'package.json'),
      JSON.stringify({ name: 'ffi', exports: { '.': { import: './index.js' } } })
    )
    writeFileSync(
      join(packageDir, 'index.js'),
      "import { loadStatic } from './src/static.js'\nimport 'gone'\ntry { require('./build/addon.node') } catch {}\n"
    )
    writeFileSync(join(packageDir, 'src', 'static.js'), 'export const loadStatic = () => null\n')
    mkdirSync(join(nodeModulesDir, 'gone'))
    writeFileSync(join(nodeModulesDir, 'gone', 'package.json'), '{"name":"gone"}')
    const pathsBeforePrune = snapshotRuntimeModulePaths(nodeModulesDir)

    rmSync(join(packageDir, 'src'), { recursive: true })
    rmSync(join(nodeModulesDir, 'gone'), { recursive: true })

    expect(prunedRuntimeModuleReferences(nodeModulesDir, pathsBeforePrune)).toEqual([
      'ffi/index.js -> ./src/static.js',
      'ffi/index.js -> gone'
    ])
  })

  it('scopes exemptPaths to package.json exports so retained JS imports to pruned files still fail', () => {
    resourcesDir = realpathSync(mkdtempSync(join(tmpdir(), 'orca-runtime-prune-')))
    const nodeModulesDir = join(resourcesDir, 'node_modules')
    const sdkDir = join(nodeModulesDir, '@anthropic-ai', 'claude-agent-sdk')
    mkdirSync(sdkDir, { recursive: true })
    writeFileSync(
      join(sdkDir, 'package.json'),
      JSON.stringify({
        name: '@anthropic-ai/claude-agent-sdk',
        exports: {
          '.': { import: './sdk.mjs' },
          './bridge': { import: './bridge.mjs' },
          './core': { import: './core.mjs' }
        }
      })
    )
    writeFileSync(join(sdkDir, 'sdk.mjs'), "import './bridge.mjs'\n")
    writeFileSync(join(sdkDir, 'bridge.mjs'), 'export const bridge = 1\n')
    writeFileSync(join(sdkDir, 'core.mjs'), 'export const core = 1\n')
    const pathsBeforePrune = snapshotRuntimeModulePaths(nodeModulesDir)

    rmSync(join(sdkDir, 'bridge.mjs'))
    rmSync(join(sdkDir, 'core.mjs'))

    const exemptPaths = [
      join('@anthropic-ai', 'claude-agent-sdk', 'bridge.mjs'),
      join('@anthropic-ai', 'claude-agent-sdk', 'core.mjs')
    ]
    // package.json ./core export is exempted, but sdk.mjs importing ./bridge.mjs must still be flagged.
    expect(prunedRuntimeModuleReferences(nodeModulesDir, pathsBeforePrune, exemptPaths)).toEqual([
      '@anthropic-ai/claude-agent-sdk/sdk.mjs -> ./bridge.mjs'
    ])
  })

  it('preserves node-pty build/Debug and Unix prebuilds unless build/Release is verified for the target arch', () => {
    const makeElf64 = (type, machine) => {
      const buf = Buffer.alloc(20)
      buf[0] = 0x7f
      buf[1] = 0x45
      buf[2] = 0x4c
      buf[3] = 0x46
      buf[4] = 2 // ELFCLASS64
      buf[5] = 1 // little-endian
      buf.writeUInt16LE(type, 16)
      buf.writeUInt16LE(machine, 18)
      return buf
    }

    resourcesDir = realpathSync(mkdtempSync(join(tmpdir(), 'orca-runtime-prune-')))
    const nodePtyDir = join(resourcesDir, 'node_modules', 'node-pty')
    mkdirSync(join(nodePtyDir, 'build', 'Release', 'obj.target'), { recursive: true })
    mkdirSync(join(nodePtyDir, 'build', 'Debug', 'obj.target'), { recursive: true })
    mkdirSync(join(nodePtyDir, 'prebuilds', 'linux-x64'), { recursive: true })
    mkdirSync(join(nodePtyDir, 'bin', 'linux-x64-123'), { recursive: true })
    writeFileSync(join(nodePtyDir, 'build', 'Makefile'), 'all:\n')
    writeFileSync(join(nodePtyDir, 'build', 'Debug', 'pty.node'), makeElf64(3, 0x3e))
    writeFileSync(join(nodePtyDir, 'prebuilds', 'linux-x64', 'pty.node'), makeElf64(3, 0x3e))
    writeFileSync(join(nodePtyDir, 'bin', 'linux-x64-123', 'node-pty.node'), makeElf64(3, 0x3e))
    // Relocatable object (ET_REL = 1), not a loadable ET_DYN shared library.
    writeFileSync(join(nodePtyDir, 'build', 'Release', 'pty.node'), makeElf64(1, 0x3e))

    prunePackagedNodePty(resourcesDir, 'linux', 'x64')
    expect(existsSync(join(nodePtyDir, 'build', 'Debug', 'pty.node'))).toBe(true)
    expect(existsSync(join(nodePtyDir, 'build', 'Debug', 'obj.target'))).toBe(false)
    expect(existsSync(join(nodePtyDir, 'build', 'Makefile'))).toBe(false)
    expect(existsSync(join(nodePtyDir, 'prebuilds', 'linux-x64', 'pty.node'))).toBe(true)
    expect(existsSync(join(nodePtyDir, 'bin', 'linux-x64-123', 'node-pty.node'))).toBe(true)

    // Once build/Release/pty.node is a valid 64-bit ET_DYN x64 ELF, Debug/prebuilds/bin are pruned.
    writeFileSync(join(nodePtyDir, 'build', 'Release', 'pty.node'), makeElf64(3, 0x3e))
    prunePackagedNodePty(resourcesDir, 'linux', 'x64')
    expect(existsSync(join(nodePtyDir, 'build', 'Release', 'pty.node'))).toBe(true)
    expect(existsSync(join(nodePtyDir, 'build', 'Debug'))).toBe(false)
    expect(existsSync(join(nodePtyDir, 'prebuilds'))).toBe(false)
    expect(existsSync(join(nodePtyDir, 'bin'))).toBe(false)
  })

  it('keeps every file the installed runtime packages import', { timeout: 120_000 }, () => {
    resourcesDir = realpathSync(mkdtempSync(join(tmpdir(), 'orca-runtime-prune-')))
    stagePackagedRuntimeResources(resourcesDir, process.platform)
    copyPackagedTranscribeCpp(readPackage, resourcesDir, process.platform, process.arch)
    copyPackagedLoreSdk(readPackage, resourcesDir, process.platform, process.arch)

    // Throws when a prune rule deletes a file a packaged entry point imports (#52890).
    expect(() =>
      prunePackagedRuntimeNodeModules(resourcesDir, process.platform, process.arch)
    ).not.toThrow()
  })
})

// The Lore SDK's only native package is darwin-arm64, so only that host has its files to stage.
describe.skipIf(process.platform !== 'darwin' || process.arch !== 'arm64')(
  'packaged Lore SDK on darwin-arm64',
  () => {
    let resourcesDir
    let nodeModulesDir

    beforeAll(() => {
      // The OS temp dir has no node_modules above it, so nothing resolves from the checkout.
      resourcesDir = realpathSync(mkdtempSync(join(tmpdir(), 'orca-packaged-lore-')))
      nodeModulesDir = join(resourcesDir, 'node_modules')
      stagePackagedRuntimeResources(resourcesDir, 'darwin')
      copyPackagedTranscribeCpp(readPackage, resourcesDir, 'darwin', 'arm64')
      copyPackagedLoreSdk(readPackage, resourcesDir, 'darwin', 'arm64')
      prunePackagedRuntimeNodeModules(resourcesDir, 'darwin', 'arm64')
      // The probe runs the bytes afterPack ships, which are minified after the prune.
      minifyPackagedRuntimeNodeModules(resourcesDir)
    }, 120_000)

    afterAll(() => {
      rmSync(resourcesDir, { recursive: true, force: true })
    })

    it('ships the SDK, its own koffi for darwin_arm64 only, and the native library', () => {
      const sdkDir = join(nodeModulesDir, '@lore-vcs', 'sdk')
      expect(existsSync(join(sdkDir, 'dist', 'types', 'enums', 'index.cjs'))).toBe(true)
      expect(listFiles(join(sdkDir, 'node_modules', 'koffi'))).toEqual([
        'LICENSE.txt',
        'build/koffi/darwin_arm64/koffi.node',
        'index.js',
        'package.json'
      ])
      expect(readVersion(join(sdkDir, 'node_modules', 'koffi'))).toBe('2.16.2')
      expect(
        existsSync(
          join(
            nodeModulesDir,
            '@lore-vcs',
            'sdk-arm64-apple-darwin',
            'lorelib-arm64-apple-darwin.dylib'
          )
        )
      ).toBe(true)
      expect(readVersion(join(nodeModulesDir, 'koffi'))).toBe('3.3.6')
    })

    it('loads the SDK from the packaged layout in a plain Node process', () => {
      const homeDir = mkdtempSync(join(tmpdir(), 'orca-packaged-lore-home-'))
      try {
        const mainDir = join(resourcesDir, 'app.asar.unpacked', 'out', 'main')
        mkdirSync(mainDir, { recursive: true })
        const probe = join(mainDir, 'probe.cjs')
        writeFileSync(
          probe,
          [
            "const { createRequire } = require('node:module')",
            "const { relative } = require('node:path')",
            "const { LoreErrorCode } = require('@lore-vcs/sdk/types/enums')",
            "const sdkEntry = require.resolve('@lore-vcs/sdk')",
            "const koffiEntry = createRequire(sdkEntry).resolve('koffi')",
            "import('@lore-vcs/sdk').then(({ lore }) => {",
            `  const resourcesDir = ${JSON.stringify(resourcesDir)}`,
            "  console.log('enums', typeof LoreErrorCode)",
            "  console.log('sdk', relative(resourcesDir, sdkEntry))",
            "  console.log('koffi', require(koffiEntry.replace(/index\\.js$/, 'package.json')).version, relative(resourcesDir, koffiEntry))",
            "  console.log('export repositoryStatus', typeof lore.repositoryStatus)",
            '})'
          ].join('\n')
        )
        const { LORE_LIB_PATH: _loreLibPath, ...env } = process.env
        const result = runProcessSync({
          program: process.env.ORCA_TEST_NODE_EXECUTABLE ?? process.execPath,
          args: [probe],
          cwd: resourcesDir,
          timeoutMs: 30_000,
          env: { ...env, HOME: homeDir, NODE_PATH: '', NODE_OPTIONS: '' }
        })
        expect({ code: result.code, stdout: result.stdout, stderr: result.stderr }).toEqual({
          code: 0,
          stdout: [
            'enums object',
            'sdk node_modules/@lore-vcs/sdk/dist/index.cjs',
            'koffi 2.16.2 node_modules/@lore-vcs/sdk/node_modules/koffi/index.js',
            'export repositoryStatus function',
            ''
          ].join('\n'),
          stderr: ''
        })
      } finally {
        rmSync(homeDir, { recursive: true, force: true })
      }
    })
  }
)

describe('packaged Lore SDK on darwin-x64', () => {
  let resourcesDir

  afterEach(() => {
    rmSync(resourcesDir, { recursive: true, force: true })
  })

  it('ships only the SDK JavaScript and needs no native package', () => {
    resourcesDir = realpathSync(mkdtempSync(join(tmpdir(), 'orca-packaged-lore-')))
    const loreDir = join(resourcesDir, 'node_modules', '@lore-vcs')
    copyPackagedLoreSdk(readPackage, resourcesDir, 'darwin', 'x64')

    expect(existsSync(join(loreDir, 'sdk', 'dist', 'types', 'enums', 'index.cjs'))).toBe(true)
    expect(readdirSync(loreDir)).toEqual(['sdk'])
    expect(existsSync(join(loreDir, 'sdk', 'node_modules'))).toBe(false)
    expect(missingLoreSdkPackages(readPackage, 'darwin', 'x64')).toEqual([])
  })
})
