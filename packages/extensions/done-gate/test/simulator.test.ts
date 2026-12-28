import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runProgram } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { promptOf } from '../src/checker.ts'
import { lookOf, sizeOf } from '../src/screens.ts'
import {
  DRAW_MOST_MS,
  devicesIn,
  drawn,
  launchArgs,
  SETTLE_MS,
  SIM_PREFIX,
  SIM_SIZES,
  shootSimulator,
  simShotFile,
  simulatorOf,
} from '../src/simulator.ts'

// A phone app's own screen runner: the project says which app, and the gate
// boots it in the iOS simulator at the iPhone Duo, an iPhone and an iPad, one
// at a time, pointed at the frozen copy. `xcrun` here is a script on PATH that
// writes down what it was asked and draws a picture where `simctl io` would,
// so these run on any machine; the real simulator is the person's.

const SETTINGS = {
  simulator: {
    'tade-mobile:app':
      '~/.cache/tade-mobile/dd/Build/Products/Debug-iphonesimulator/TadeMobile.app',
    'tade-mobile:bundle': 'net.mujacic.tade.mobile',
    // Typed in Settings, a `+` in a line splits it: put back as it was written.
    'tade-mobile:build': ['xcodebuild -scheme TadeMobile build CC=clang', '', ' x'],
    'tade-mobile:launch': ['-TadeFixture', '{tade}', '-TadeSection', '{place}'],
    'tade-mobile:places': 'inbox+agents',
    'shop:app': 'Shop.app',
  },
}

describe('a project’s simulator', () => {
  it('reads what a project says of its app, and what it leaves out', () => {
    expect(simulatorOf(SETTINGS, 'tade-mobile')).toEqual({
      app: '~/.cache/tade-mobile/dd/Build/Products/Debug-iphonesimulator/TadeMobile.app',
      bundle: 'net.mujacic.tade.mobile',
      build: 'xcodebuild -scheme TadeMobile build CC=clang+x',
      launch: ['-TadeFixture', '{tade}', '-TadeSection', '{place}'],
      places: ['inbox+agents'],
    })
    expect(simulatorOf(SETTINGS, 'shop')).toMatch(/without its bundle id \(shop:bundle\)/)
    expect(simulatorOf(SETTINGS, 'cafe')).toBeNull()
    expect(simulatorOf({}, 'tade-mobile')).toBeNull()
  })

  it('puts the copy’s address and the place into the launch arguments', () => {
    const app = { launch: ['-TadeFixture', '{tade}', '-TadeSection', '{place}'] }
    expect(launchArgs(app, 'agents', 'http://127.0.0.1:9')).toEqual([
      '-TadeFixture',
      'http://127.0.0.1:9',
      '-TadeSection',
      'agents',
    ])
    expect(launchArgs(app, null, null)).toEqual(['-TadeFixture', '', '-TadeSection', ''])
  })

  it('names each shot so the gate reads its screen and size', () => {
    const names = SIM_SIZES.map((size) => simShotFile('inbox', size))
    expect(names).toEqual([
      'inbox-duo-phone.png',
      'inbox-iphone-phone.png',
      'inbox-ipad-tablet.png',
    ])
    expect(names.map(sizeOf)).toEqual(['phone', 'phone', 'other'])
    expect(lookOf('inbox-duo-phone.png')).toBe('inbox-duo')
  })

  it('reads the devices simctl lists, and nothing it cannot', () => {
    const printed = JSON.stringify({
      devices: {
        'com.apple.CoreSimulator.SimRuntime.iOS-27-2': [
          { udid: 'A', name: 'Done-gate · iPhone Duo', state: 'Booted', isAvailable: true },
          { name: 'no udid' },
        ],
      },
    })
    expect(devicesIn(printed)).toEqual([
      { udid: 'A', name: 'Done-gate · iPhone Duo', state: 'Booted', isAvailable: true },
    ])
    expect(devicesIn('not json')).toBeNull()
    expect(devicesIn('{}')).toBeNull()
  })

  it('waits for the app to ask the copy and settle, never past its ceiling', async () => {
    let now = 1_000
    const wait = async (ms: number) => {
      now += ms
    }
    // Asked once a second in, then quiet: done once it has been quiet for SETTLE_MS.
    await drawn(
      () => now,
      wait,
      1_000,
      () => (now >= 2_000 ? 2_000 : 0),
    )
    expect(now).toBeGreaterThanOrEqual(2_000 + SETTLE_MS)
    expect(now).toBeLessThan(2_000 + SETTLE_MS + 500)
    // Never asks: given up at the ceiling.
    now = 0
    await drawn(
      () => now,
      wait,
      0,
      () => 0,
    )
    expect(now).toBe(DRAW_MOST_MS)
    // No copy to ask: a fixed settle.
    now = 0
    await drawn(() => now, wait, 0)
    expect(now).toBe(SETTLE_MS * 2)
  })

  it('shoots every place at every size, on its own simulators, shutting what it booted', async () => {
    const root = tmp('tade-sim-root-')
    const bin = tmp('tade-sim-bin-')
    const out = join(tmp('tade-sim-out-'), 'shots')
    const said = join(bin, 'said.log')
    // The Duo's simulator is already up; the other two are made and booted.
    const listed = JSON.stringify({
      devices: {
        ios: [
          { udid: 'DUO', name: `${SIM_PREFIX}iPhone Duo`, state: 'Booted', isAvailable: true },
          { udid: 'AGENTS', name: 'Tade · iPhone 17 Pro', state: 'Booted', isAvailable: true },
        ],
      },
    })
    writeFileSync(join(bin, 'list.json'), listed)
    writeFileSync(
      join(bin, 'xcrun'),
      [
        '#!/bin/sh',
        `echo "$* DONE_GATE_TADE=$SIMCTL_CHILD_DONE_GATE_TADE" >> ${said}`,
        'case "$2" in',
        `  list) cat ${join(bin, 'list.json')} ;;`,
        '  create) echo "NEW-$3" | tr -d " " ;;',
        '  io) printf png > "$5" ;;',
        // The iPad's install fails: named, and the rest still shot.
        '  install) case "$3" in NEW-*iPad*) echo "no room" >&2; exit 1 ;; esac ;;',
        'esac',
      ].join('\n'),
    )
    chmodSync(join(bin, 'xcrun'), 0o755)
    const exec = async (
      command: string,
      args: readonly string[],
      options: { cwd?: string; timeoutMs?: number; env?: Readonly<Record<string, string>> } = {},
    ) => {
      const ran = await runProgram(command, args, {
        cwd: options.cwd ?? root,
        timeoutMs: options.timeoutMs ?? 60_000,
        env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, ...options.env },
      })
      return { code: ran.code, stdout: ran.stdout, stderr: ran.stderr }
    }
    let now = 0
    const shot = await shootSimulator(
      { exec, now: () => now },
      {
        project: 'tade-mobile',
        root,
        out,
        app: {
          app: 'build/TadeMobile.app',
          bundle: 'net.mujacic.tade.mobile',
          build: `echo built > ${join(root, 'built')}`,
          launch: ['-TadeFixture', '{tade}', '-TadeSection', '{place}'],
          places: ['inbox', 'agents'],
        },
        tade: 'http://127.0.0.1:7',
        askedAt: () => now,
        wait: async (ms) => {
          now += ms
        },
      },
    )
    expect(existsSync(join(root, 'built'))).toBe(true)
    expect(shot.why).toBeNull()
    expect(shot.shots.map((one) => one.file).sort()).toEqual([
      'agents-duo-phone.png',
      'agents-iphone-phone.png',
      'inbox-duo-phone.png',
      'inbox-iphone-phone.png',
    ])
    expect(shot.picked).toMatch(/Not shot: iPad Pro 13-inch \(M5\): .* did not install \(no room\)/)
    expect(JSON.parse(readFileSync(join(out, 'loads.json'), 'utf8'))).toContainEqual({
      file: 'inbox-duo-phone.png',
      look: 'inbox',
      loads: [],
    })
    const asked = readFileSync(said, 'utf8').trim().split('\n')
    // Its own simulators, made where missing; an agent's is never touched.
    expect(asked.some((one) => one.includes('AGENTS'))).toBe(false)
    expect(asked).toContainEqual(
      expect.stringMatching(/^simctl create Done-gate · iPhone 17 Pro iPhone 17 Pro/),
    )
    // Booted here, shut here; the Duo was up already and is left up.
    expect(
      asked.filter((one) => one.startsWith('simctl boot ')).map((one) => one.split(' ')[2]),
    ).toEqual(['NEW-Done-gate·iPhone17Pro', 'NEW-Done-gate·iPadPro13-inch(M5)'])
    expect(asked.filter((one) => one.startsWith('simctl shutdown')).length).toBe(2)
    expect(asked.some((one) => one.startsWith('simctl shutdown DUO'))).toBe(false)
    // Launched at each place, pointed at the copy both ways.
    expect(asked).toContainEqual(
      'simctl launch DUO net.mujacic.tade.mobile -TadeFixture http://127.0.0.1:7 -TadeSection agents DONE_GATE_TADE=http://127.0.0.1:7',
    )
    expect(asked).toContainEqual(
      expect.stringMatching(new RegExp(`^simctl install DUO ${root}/build/TadeMobile.app`)),
    )
  })

  it('says why there are no shots where nothing could be shot', async () => {
    const exec = async (command: string) =>
      command === '/bin/sh'
        ? { code: 65, stdout: '', stderr: 'error: no scheme TadeMobile' }
        : { code: 0, stdout: '', stderr: '' }
    const out = join(tmp('tade-sim-none-'), 'shots')
    const app = { app: 'A.app', bundle: 'a', launch: [], places: [] }
    const built = await shootSimulator(
      { exec, now: () => 0 },
      { project: 'p', root: '/', out, app: { ...app, build: 'xcodebuild' }, tade: null },
    )
    expect(built).toEqual({
      shots: [],
      why: 'building p’s app answered 65: error: no scheme TadeMobile',
    })
    const unlisted = await shootSimulator(
      { exec, now: () => 0 },
      { project: 'p', root: '/', out, app: { ...app, build: null }, tade: null },
    )
    expect(unlisted.why).toMatch(/could not be asked which devices it has/)
  })

  it('tells the checker the shots are of the simulator’s sizes', () => {
    const base = {
      task: 'tade-mobile/a',
      ask: 'fix the scroll',
      folder: '/f',
      shots: [{ file: 'inbox-duo-phone.png', size: 'phone' as const }],
      noShots: null,
      preview: null,
      tells: null,
      noTells: 'no web files',
      uiFiles: ['App/Sources/A.swift'],
    }
    expect(promptOf({ ...base, sizes: 'in the iOS simulator on an iPhone Duo' })).toMatch(
      /Screenshots of the result in the iOS simulator on an iPhone Duo, taken after/,
    )
    expect(promptOf(base)).toMatch(/at a 390 px phone and a 1440 px desktop, taken after/)
  })
})
