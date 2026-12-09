import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveLocalRegistrationKind } from './local-registration-kind'

const folders: string[] = []

function folderWith(...entries: string[]): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'orca-registration-kind-')))
  folders.push(folder)
  for (const entry of entries) {
    mkdirSync(join(folder, entry))
  }
  return folder
}

afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true })
  }
})

describe('resolveLocalRegistrationKind', () => {
  it('registers a folder with a .lore or .urc marker as lore, whichever kind was asked for', async () => {
    expect(await resolveLocalRegistrationKind(folderWith('.lore'), undefined, true)).toEqual({
      kind: 'lore'
    })
    expect(await resolveLocalRegistrationKind(folderWith('.urc'), 'folder', true)).toEqual({
      kind: 'lore'
    })
  })

  it('keeps a git repository git even when it also has a Lore marker', async () => {
    expect(
      await resolveLocalRegistrationKind(folderWith('.git', '.lore'), undefined, true)
    ).toEqual({ kind: 'git' })
  })

  it('keeps a plain folder as the kind that was asked for', async () => {
    expect(await resolveLocalRegistrationKind(folderWith(), 'folder', true)).toEqual({
      kind: 'folder'
    })
    expect(await resolveLocalRegistrationKind(folderWith(), undefined, true)).toEqual({
      kind: 'git'
    })
  })

  it('ignores a Lore marker while Lore is off', async () => {
    expect(await resolveLocalRegistrationKind(folderWith('.lore'), 'folder', false)).toEqual({
      kind: 'folder'
    })
  })

  it('rejects a kind it does not know, and never registers it as git', async () => {
    expect(await resolveLocalRegistrationKind(folderWith(), 'svn', true)).toEqual({
      error: 'Unknown project kind: svn'
    })
  })
})
