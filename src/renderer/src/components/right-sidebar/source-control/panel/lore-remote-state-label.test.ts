import { describe, expect, it } from 'vitest'
import type { LoreRemoteState } from '../../../../../../shared/lore/lore-remote-state'
import { loreRemoteStateLabel } from './lore-remote-state-label'

describe('loreRemoteStateLabel', () => {
  it('names each remote state, and which side is ahead without a count', () => {
    const states: LoreRemoteState[] = [
      { state: 'none' },
      { state: 'not-signed-in' },
      { state: 'unreachable' },
      { state: 'tracked', localAhead: false, remoteAhead: false },
      { state: 'tracked', localAhead: true, remoteAhead: false },
      { state: 'tracked', localAhead: false, remoteAhead: true },
      { state: 'tracked', localAhead: true, remoteAhead: true }
    ]

    expect(states.map((remote) => loreRemoteStateLabel(remote))).toEqual([
      'No remote',
      'Not signed in',
      'Server unreachable',
      'Up to date',
      'Ahead of remote',
      'Behind remote',
      'Ahead of and behind remote'
    ])
  })
})
