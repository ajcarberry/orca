// @vitest-environment happy-dom
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { documentQueryClient } from '../../test-support/rpc-recording/react-mounting/hook-mount'
import { HostStatusGatesContext } from '../../components/host-connection/host-protocol-gates-context'
import { RpcClientProvider } from '../../transport/connection/client-context.web'
import type { HostStatusGates } from '../../transport/connection/host-status-gates'
import type * as RoutePanelModule from '../MobileSourceControlRoutePanel'
import type * as ReviewScreenModule from '../review/MobileDiffReviewRouteScreen'
import { connectedLorePage, LORE_WORKTREE, type LoreHost } from './lore-page-host.test-fixture'

// The page bundle defines this, as Metro does.
vi.hoisted(() => Object.assign(globalThis, { __DEV__: false }))
// The route the screen under test was opened at.
const route = vi.hoisted((): { params: Record<string, string> } => ({
  params: { hostId: 'host-1' }
}))

// The page bundle resolves react-native to react-native-web and each module to its .web twin; so does this mount.
vi.mock('react-native', () => vi.importActual('react-native-web'))
vi.mock('expo-router', async () => {
  const react = await import('react')
  return {
    // Shown once, as a screen that stays on top.
    useFocusEffect: (effect: () => void | (() => void)) => react.useEffect(effect, [effect]),
    useRouter: () => ({ push: () => {}, back: () => {}, canGoBack: () => true }),
    usePathname: () => '/h/host-1/source-control/lore',
    useLocalSearchParams: () => route.params,
    useGlobalSearchParams: () => route.params,
    useNavigation: () => ({ addListener: () => () => {} })
  }
})
// Motion lands at once, so a drawer is open (or gone) as soon as it is asked to be.
vi.mock('react-native-reanimated', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web')
  const land = (value: number, _config?: unknown, done?: (finished: boolean) => void) => {
    done?.(true)
    return value
  }
  return {
    default: {
      View: web.View,
      ScrollView: web.ScrollView,
      createAnimatedComponent: (component: unknown) => component
    },
    Easing: { bezier: () => (t: number) => t, out: () => (t: number) => t },
    ReduceMotion: { System: 'system', Always: 'always', Never: 'never' },
    runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
    cancelAnimation: () => {},
    useAnimatedStyle: () => ({}),
    useAnimatedScrollHandler: () => () => {},
    useSharedValue: (value: number) => ({ value }),
    withTiming: land,
    withSpring: land
  }
})
vi.mock('react-native-gesture-handler', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web')
  // A swipe never starts here; every configuration call hands the gesture back.
  const gesture: object = new Proxy(
    {},
    { get: (_, name) => (name === 'then' ? undefined : () => gesture) }
  )
  return {
    Gesture: new Proxy({}, { get: () => () => gesture }),
    GestureDetector: ({ children }: { children?: unknown }) => children,
    GestureHandlerRootView: web.View,
    ScrollView: web.ScrollView
  }
})
// Icons draw nothing here; their SVG needs the native host.
vi.mock(
  'lucide-react-native',
  () =>
    new Proxy({}, { get: (_, name) => (name === 'then' ? undefined : () => null), has: () => true })
)
vi.mock('react-native-safe-area-context', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web')
  return {
    SafeAreaView: web.View,
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 })
  }
})
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} }
}))

// The host route's protocol gate, for a current desktop that advertises nothing extra.
const GATES: HostStatusGates = {
  hostId: 'host-1',
  hostCapabilities: [],
  floatingWorkspaceEnabled: false,
  desktopAppVersion: null,
  compatVerdict: { kind: 'ok' },
  hostProtocolWindow: { protocolVersion: undefined, minCompatibleMobileVersion: undefined },
  statusPending: false,
  statusReadable: true
}

let RoutePanel: typeof RoutePanelModule.MobileSourceControlRoutePanel
let ReviewScreen: typeof ReviewScreenModule.MobileDiffReviewRouteScreen

beforeAll(async () => {
  // A browser marks a cancelled animation's `finished` as handled; happy-dom reports it unhandled.
  const animate = Element.prototype.animate
  Element.prototype.animate = function (...args) {
    const animation = animate.apply(this, args)
    animation.finished.catch(() => {})
    return animation
  }
  const source = path.resolve(import.meta.dirname, '../..')
  const webTwins = readdirSync(source, { recursive: true, encoding: 'utf8' }).filter((file) =>
    /\.web\.tsx?$/.test(file)
  )
  for (const twin of webTwins.filter((file) => !file.includes('.test.'))) {
    const web = path.join(source, twin)
    vi.doMock(web.replace(/\.web\.tsx?$/, ''), () => vi.importActual(web))
  }
  RoutePanel = (await import('../MobileSourceControlRoutePanel')).MobileSourceControlRoutePanel
  ReviewScreen = (await import('../review/MobileDiffReviewRouteScreen')).MobileDiffReviewRouteScreen
})

let root: Root | null = null
let container: HTMLElement | null = null
const queries = documentQueryClient()

afterEach(async () => {
  route.params = { hostId: 'host-1' }
  act(() => root?.unmount())
  root = null
  container?.remove()
  container = null
  await queries.end()
})

async function settle(): Promise<void> {
  for (let turn = 0; turn < 8; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

async function mount(host: LoreHost, screen: ReactNode): Promise<void> {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => {
    root?.render(
      queries.wrap(
        <RpcClientProvider client={host.client}>
          <HostStatusGatesContext.Provider value={GATES}>{screen}</HostStatusGatesContext.Provider>
        </RpcClientProvider>
      )
    )
  })
  await settle()
}

function openLoreSourceControl(host: LoreHost, worktreeId: string = LORE_WORKTREE): Promise<void> {
  return mount(host, <RoutePanel hostId="host-1" worktreeId={worktreeId} name="game" />)
}

function text(): string {
  return document.body.textContent ?? ''
}

function byLabel(label: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>('[aria-label]')].find(
    (element) => element.getAttribute('aria-label') === label
  )
  if (!found) {
    throw new Error(`Nothing is labelled ${label}`)
  }
  return found
}

// The innermost element that reads `label`; a press on it reaches the control it sits in.
function byText(label: string): HTMLElement {
  const found = [...document.body.querySelectorAll<HTMLElement>('*')].findLast(
    (element) => element.textContent?.trim() === label
  )
  if (!found) {
    throw new Error(`Nothing reads ${label}; the page reads ${text()}`)
  }
  return found
}

async function press(element: HTMLElement): Promise<void> {
  act(() => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
  })
  await settle()
}

// The menu fades out before a row that opens its own sheet runs, as on the phone.
async function pressMenuItem(label: string): Promise<void> {
  await press(byLabel('More source control actions'))
  await press(byText(label))
  await vi.waitFor(() => expect(document.querySelector('[aria-label="Close menu"]')).toBeNull())
  await act(async () => {
    await new Promise(requestAnimationFrame)
  })
  await settle()
}

async function typeCommitMessage(message: string): Promise<void> {
  const box = document.querySelector<HTMLTextAreaElement>('textarea')
  if (!box) {
    throw new Error('No commit message box')
  }
  act(() => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    setValue?.call(box, message)
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await settle()
}

it('opens with status and the remote state, and none of the git-only reads', async () => {
  const host = connectedLorePage()
  await openLoreSourceControl(host)

  const methods = host.sent.map((request) => request.method)
  expect(host.refused).toEqual([])
  expect(methods).toContain('git.status')
  expect(methods).toContain('git.upstreamStatus')
})

// The page cannot redial, so its offline state has no Reconnect; the app's does.
it('shows a git project offline, not loading, while the host is away and its project list unread', async () => {
  await openLoreSourceControl(
    connectedLorePage({ connection: 'disconnected' }),
    'repo-git::/work/app'
  )

  expect(text()).toContain('Waiting for host')
  expect(text()).not.toContain('Loading changes')
})

it('stages, commits, pushes, syncs and switches branch in this workspace, re-reading the remote', async () => {
  const host = connectedLorePage()
  await openLoreSourceControl(host)

  await press(byLabel('Stage notes.txt'))
  expect(host.last('git.stage')).toEqual({ worktree: `id:${LORE_WORKTREE}`, filePath: 'notes.txt' })

  await typeCommitMessage('from the phone')
  await press(byText('Commit 1 file'))
  expect(host.last('git.commit')).toEqual({
    worktree: `id:${LORE_WORKTREE}`,
    message: 'from the phone'
  })
  expect(text()).toContain('r4 · Ahead of remote')

  await pressMenuItem('Push')
  expect(host.last('git.push')).toEqual({ worktree: `id:${LORE_WORKTREE}` })
  expect(text()).toContain('r4 · Up to date')

  await pressMenuItem('Sync')
  expect(host.last('git.pull')).toEqual({ worktree: `id:${LORE_WORKTREE}` })
  // Lore's sync is its pull alone, never git's fetch, pull and push.
  expect(host.count('git.fetch')).toBe(0)

  await pressMenuItem('Switch branch')
  await press(byText('feature'))
  expect(host.last('git.checkout')).toEqual({ worktree: `id:${LORE_WORKTREE}`, branch: 'feature' })
  expect(text()).toContain('feature')

  expect(host.refused).toEqual([])
})

it('offers no AI commit message, which the runtime refuses for Lore', async () => {
  await openLoreSourceControl(connectedLorePage())
  await press(byLabel('Stage notes.txt'))

  expect(text()).toContain('Commit 1 file')
  expect(document.querySelector('[aria-label="Generate commit message with AI"]')).toBeNull()
})

it.each([
  ['the read fails', 'read-fails' as const],
  ['Lore cannot reach it', { state: 'unreachable' as const }]
])('shows Server unreachable when %s', async (_, remote) => {
  await openLoreSourceControl(connectedLorePage({ remote }))

  expect(text()).toContain('main')
  expect(text()).toContain('r3 · Server unreachable')
})

it('lists the history with rows that open nothing', async () => {
  const host = connectedLorePage()
  await openLoreSourceControl(host)

  await pressMenuItem('Open commits')
  expect(host.last('git.history')).toMatchObject({ worktree: `id:${LORE_WORKTREE}` })
  expect(text()).toContain('first revision')
  const subject = [...document.querySelectorAll<HTMLElement>('div')].find(
    (element) => element.textContent === 'first revision'
  )
  expect(subject).toBeDefined()
  expect(subject?.closest('[role="button"]')).toBeNull()
  expect(host.refused).toEqual([])
})

it('opens a changed file for review with only the reads Lore answers', async () => {
  const host = connectedLorePage()
  route.params = {
    hostId: 'host-1',
    worktreeId: LORE_WORKTREE,
    name: 'game',
    file: 'notes.txt',
    area: 'untracked'
  }
  await mount(host, <ReviewScreen />)

  // No base ref, branch compare or pull request lookup: the runtime refuses each one for Lore.
  expect(host.refused).toEqual([])
  expect(host.last('git.diff')).toMatchObject({
    worktree: `id:${LORE_WORKTREE}`,
    filePath: 'notes.txt'
  })
  expect(host.count('git.status')).toBeGreaterThan(0)
  expect(text()).toContain('Untracked')
  expect(text()).not.toContain('Not supported')
})
