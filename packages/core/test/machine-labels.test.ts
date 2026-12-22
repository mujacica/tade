import { describe, expect, it } from 'vitest'
import {
  archLabel,
  LABEL,
  LABELS_AGAIN_MS,
  LABELS_MOST,
  type LabelLook,
  labelsTogether,
  machineLabelsHere,
  OwnLabels,
  osLabel,
} from '../src/machine-labels.ts'
import type { RunResult } from '../src/run.ts'

// What a machine is labelled with, worked out on it: a label is only ever a
// look that answered yes, and one that could not be had is said, never a no.

const ran = (over: Partial<RunResult> = {}): RunResult => ({
  code: 0,
  stdout: '',
  stderr: '',
  timedOut: false,
  missing: false,
  ...over,
})

/** A machine with exactly these commands, each answering as given. */
const machine =
  (answers: Record<string, RunResult>): LabelLook =>
  async (command) =>
    answers[command] ?? ran({ code: 127, missing: true })

const none = async () => false

describe('a machine’s labels', () => {
  it('names its OS and architecture as a report can carry them', () => {
    expect(osLabel('darwin')).toBe('os-macos')
    expect(osLabel('linux')).toBe('os-linux')
    expect(archLabel('arm64')).toBe('arch-arm64')
    expect(archLabel('x64')).toBe('arch-x64')
    // A node's report has always refused a label with a colon, and a server ends the link on one.
    for (const label of ['os-macos', 'arch-arm64', 'android-sdk'])
      expect(LABEL.test(label)).toBe(true)
    expect(LABEL.test('os:macos')).toBe(false)
  })

  it('is a Mac with Xcode and Docker, and nothing it was not asked about', async () => {
    const here = await machineLabelsHere({
      platform: 'darwin',
      arch: 'arm64',
      env: {},
      isDir: none,
      look: machine({
        xcodebuild: ran({ stdout: 'Xcode 27.3\nBuild version 27C47\n' }),
        docker: ran({ stdout: 'Docker version 28.0.1\n' }),
      }),
    })
    expect(here).toEqual({ labels: ['os-macos', 'arch-arm64', 'xcode', 'docker'], unsaid: [] })
  })

  it('takes no Xcode from the command line tools alone, and never asks a Linux machine for it', async () => {
    const asked: string[] = []
    const cltOnly: LabelLook = async (command) => {
      asked.push(command)
      return command === 'xcodebuild'
        ? ran({ code: 1, stderr: 'xcode-select: error: tool requires Xcode' })
        : ran({ code: 127, missing: true })
    }
    const mac = await machineLabelsHere({
      platform: 'darwin',
      arch: 'x64',
      env: {},
      isDir: none,
      look: cltOnly,
    })
    expect(mac.labels).toEqual(['os-macos', 'arch-x64'])
    asked.length = 0
    const linux = await machineLabelsHere({
      platform: 'linux',
      arch: 'x64',
      env: {},
      isDir: none,
      look: cltOnly,
    })
    expect(linux.labels).toEqual(['os-linux', 'arch-x64'])
    expect(asked).not.toContain('xcodebuild')
  })

  it('has an Android SDK where ANDROID_HOME names a folder that is there, without adb on PATH', async () => {
    const here = await machineLabelsHere({
      platform: 'linux',
      arch: 'x64',
      env: { ANDROID_HOME: '/opt/android' },
      isDir: async (path) => path === '/opt/android',
      look: machine({}),
    })
    expect(here.labels).toContain('android-sdk')
    // A variable naming a folder that is gone is not an SDK.
    const gone = await machineLabelsHere({
      platform: 'linux',
      arch: 'x64',
      env: { ANDROID_HOME: '/gone' },
      isDir: none,
      look: machine({}),
    })
    expect(gone.labels).not.toContain('android-sdk')
  })

  it('says a folder it could not look at, rather than taking it for no SDK', async () => {
    const here = await machineLabelsHere({
      platform: 'linux',
      arch: 'x64',
      env: { ANDROID_HOME: '/locked' },
      isDir: async () => {
        throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
      },
      look: machine({}),
    })
    expect(here.labels).not.toContain('android-sdk')
    expect(here.unsaid).toEqual([
      'android-sdk: the folder $ANDROID_HOME names could not be looked at (Error: permission denied)',
    ])
  })

  it('has a GPU only where nvidia-smi lists one', async () => {
    const listed = await machineLabelsHere({
      platform: 'linux',
      arch: 'x64',
      env: {},
      isDir: none,
      look: machine({ 'nvidia-smi': ran({ stdout: 'GPU 0: NVIDIA L4 (UUID: GPU-1)\n' }) }),
    })
    expect(listed.labels).toContain('gpu')
    const driverOnly = await machineLabelsHere({
      platform: 'linux',
      arch: 'x64',
      env: {},
      isDir: none,
      look: machine({ 'nvidia-smi': ran({ stdout: 'No devices were found\n' }) }),
    })
    expect(driverOnly.labels).not.toContain('gpu')
  })

  it('says a tool that did not answer in time, and makes no label of it', async () => {
    const here = await machineLabelsHere({
      platform: 'linux',
      arch: 'x64',
      env: {},
      isDir: none,
      look: machine({ docker: ran({ code: 137, timedOut: true }) }),
    })
    expect(here.labels).toEqual(['os-linux', 'arch-x64'])
    expect(here.unsaid).toEqual(['docker: docker did not answer in time'])
  })

  it('puts hand-set labels first, each once, only ones a report carries, and no more than it carries', () => {
    expect(labelsTogether(['gpu', 'fast'], ['os-linux', 'gpu'])).toEqual([
      'gpu',
      'fast',
      'os-linux',
    ])
    expect(labelsTogether(['Has Space', 'os:linux'], ['os-linux'])).toEqual(['os-linux'])
    const many = Array.from({ length: LABELS_MOST + 5 }, (_, i) => `l${i}`)
    expect(labelsTogether(many)).toHaveLength(LABELS_MOST)
  })
})

describe('labels looked at every so often', () => {
  it('asks once, shares a look already going, and asks again only when it is due', async () => {
    let now = 0
    let looks = 0
    const own = new OwnLabels(
      {
        platform: 'linux',
        arch: 'x64',
        env: {},
        isDir: none,
        look: async () => {
          looks++
          return ran({ code: 127, missing: true })
        },
      },
      () => now,
    )
    expect(own.latest()).toBeNull()
    const [a, b] = await Promise.all([own.now(), own.now()])
    expect(a).toBe(b)
    const once = looks
    expect(own.latest()?.labels).toEqual(['os-linux', 'arch-x64'])
    now = LABELS_AGAIN_MS - 1
    await own.now()
    expect(looks).toBe(once)
    now = LABELS_AGAIN_MS
    await own.now()
    expect(looks).toBe(once * 2)
  })
})
