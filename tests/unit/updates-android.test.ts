import { afterEach, beforeEach, expect, it, vi } from 'vitest'

type Answer = { problem?: string }
const phone = vi.hoisted(() => ({
  listeners: new Map<string, Set<() => void>>(),
  installs: [] as ((answer: { problem?: string }) => void)[],
}))
vi.mock('../../src/platform', () => ({ isNative: true }))
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: async (name: string, listener: () => void) => {
      const all = phone.listeners.get(name) ?? new Set()
      phone.listeners.set(name, all.add(listener))
      return { remove: async () => void all.delete(listener) }
    },
  },
}))
vi.mock('@capacitor/core', () => ({
  registerPlugin: () => ({
    current: async () => ({ version: '1.0.0' }),
    check: async () => ({ version: '1.1.0', size: 1, changelog: [] }),
    addListener: async () => ({ remove: async () => {} }),
    download: async () => ({}),
    // Like the app: asking again ends the question before it.
    install: () => {
      phone.installs.at(-1)?.({ problem: 'cancelled' })
      return new Promise<Answer>((resolve) => phone.installs.push(resolve))
    },
  }),
}))

const tell = (name: 'pause' | 'resume') => {
  for (const listener of [...(phone.listeners.get(name) ?? [])]) listener()
}
const listening = () => [...phone.listeners.values()].reduce((sum, all) => sum + all.size, 0)
const pass = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000)

let updates: typeof import('../../src/updates')
beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  phone.listeners.clear()
  phone.installs = []
  updates = await import('../../src/updates')
  await updates.checkForUpdates()
  await updates.downloadUpdate()
})
afterEach(() => vi.useRealTimers())

it('starts over once when Android never answers', async () => {
  void updates.installUpdate()
  await pass(44)
  expect(phone.installs).toHaveLength(1)
  await pass(2)
  expect(phone.installs).toHaveLength(2)
  await pass(600)
  expect(phone.installs).toHaveLength(2)
  expect(listening()).toBe(0)
})

it("waits as long as one of Android's questions is open", async () => {
  void updates.installUpdate()
  await pass(1)
  tell('pause')
  await pass(600)
  expect(phone.installs).toHaveLength(1)
  tell('resume')
  await pass(44)
  expect(phone.installs).toHaveLength(1)
  await pass(2)
  expect(phone.installs).toHaveLength(2)
})

it('leaves it at that when the person says no', async () => {
  const done = updates.installUpdate()
  await pass(1)
  phone.installs[0]?.({ problem: 'cancelled' })
  await done
  await pass(600)
  expect(phone.installs).toHaveLength(1)
  expect(listening()).toBe(0)
})

it('does not start over what the person already started over', async () => {
  void updates.installUpdate()
  await pass(30)
  void updates.installUpdate()
  await pass(30)
  expect(phone.installs).toHaveLength(2)
  await pass(20)
  expect(phone.installs).toHaveLength(3)
  await pass(600)
  expect(phone.installs).toHaveLength(3)
})

it('tells what went wrong with the second try', async () => {
  const done = updates.installUpdate()
  const failed = expect(done).rejects.toThrow("couldn't be opened")
  await pass(46)
  phone.installs[1]?.({ problem: 'refused' })
  await failed
  // The button is back to asking for an installation.
  void updates.installUpdate()
  await pass(1)
  expect(phone.installs).toHaveLength(3)
})
