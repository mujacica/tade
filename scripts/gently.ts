import { GIVE_WAY_DEFAULT } from '../packages/core/src/give-way.ts'
import { givesWay, type Launched, lowered } from '../packages/core/src/priority.ts'

/**
 * A test run started here, below what the person at this machine is doing: the
 * same steps down Tade puts between its window and a check run
 * (`packages/core/src/priority.ts` says what they are and what they cost). On
 * CI there is nobody to give way to, and nothing is lowered.
 */
export function gently<T extends Launched>(launch: T, env: NodeJS.ProcessEnv = process.env) {
  return lowered(launch, givesWay('tests', env.CI ? 0 : GIVE_WAY_DEFAULT, env))
}
