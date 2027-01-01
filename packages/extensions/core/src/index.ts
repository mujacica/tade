// The doorbells' secrets, one table (`@tade/core`'s `hooks.ts`): an extension
// whose watch has a doorbell from a source it owns declares that source's
// secret from it, so the door and the setting can never name a different key.
export { HOOK_SECRETS, isBelow } from '@tade/core'
export * from './advise.ts'
export { notOwnCheckout, ownCheckout } from './checkout.ts'
export type * from './describe.ts'
export type { FolderFile } from './folders.ts'
export type * from './hold.ts'
export {
  type DeclaredSecret,
  ExtensionHost,
  type ExtensionRun,
  type ExtensionState,
  type ExtensionWhole,
  type HostOptions,
  type ListSection,
  type LoadedExtension,
  type SetupFieldView,
  type ToolSpec,
} from './host.ts'
export { gatedOf, type WakeCause, type WatchOffer, wokenBy } from './offer.ts'
export type * from './port.ts'
export { boolean, inputProblem, list, number, object, oneOf, string } from './schema.ts'
export { agentProject, NO_SUCH_PROJECT, NO_SUCH_TASK, taskIn } from './scope.ts'
export {
  type DeclaredSetting,
  type MapRow,
  mapFrom,
  mapRows,
  settingFrom,
} from './settings.ts'
export { intakeProblem, shapeProblem } from './shape.ts'
export type * from './watch.ts'
export { troubleOf, troubleUntil, Unreachable } from './watch.ts'
export { inTime } from './watching.ts'
