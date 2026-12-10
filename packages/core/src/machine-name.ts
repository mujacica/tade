import { z } from 'zod'

// What this machine is called: `machine.name`, or the kind of machine it is,
// and never its host name (`test/hostname.test.ts`).

/**
 * What a person may call this machine (`machine.name`): the name Tade gives
 * it wherever it names this machine to anything else — a device's list, a
 * note's or a line's machine, a backup. Lowercase, digits and dashes, at most
 * 24; never `origin`, which is what the sources call origin. (`here` was
 * refused too while `machine.hub` called this machine that; it is a name like
 * any other now.)
 */
export const MachineName = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9-]{0,23}$/,
    'a machine is called by up to 24 lowercase letters, digits and dashes',
  )
  .refine((name) => name !== 'origin', {
    message: '`origin` already means something else, so no machine may be called it',
  })

/**
 * What this machine is called where the person has not named it: what kind of
 * machine it is, and nothing about which one.
 *
 * **Never the host name.** That is what this used to be, and it is the one
 * name the person did not choose: on a Mac it is a serial number and the
 * router's domain, and the machine that dials a server is known there by
 * nothing else — so the server named it that way in a merge it proposed, and
 * that merge went to a public forge as a branch, a title, a body and ten commit
 * messages. A name is what the person gave a machine or this; `test/hostname.test.ts` fails where the host name reaches anything Tade
 * publishes.
 *
 * The platform is read only where there is a `process`: the Settings page's
 * rows are made with this, and a browser draws that page too.
 */
export function machineNameByDefault(
  platform: string = typeof process === 'undefined' ? '' : process.platform,
): string {
  return platform === 'darwin' || platform === 'win32' ? 'laptop' : 'server'
}

/** This machine's `machine.name`, as the config last loaded here says it; unset is the default. */
let named: string | undefined

/**
 * This machine's name from its config, wherever a config is loaded or
 * replaced (`loadConfig`, the window's Settings, the workbench), so every
 * reader of `machineLabel` reads the name now and none holds a copy.
 */
export function nameThisMachine(name: string | undefined): void {
  named = name
}

/**
 * This machine, as Tade names it to anything else: its `machine.name`, or the
 * default for its kind. Handed a name, that name cut to what a label may be
 * and to characters a shell has no opinion about — a stored `from`, say.
 */
export function machineLabel(name: string = named ?? machineNameByDefault()): string {
  const plain = name.replace(/\.local$/, '').replace(/[^A-Za-z0-9._-]+/g, '-')
  return (plain === '' ? 'this machine' : plain).slice(0, 60)
}
