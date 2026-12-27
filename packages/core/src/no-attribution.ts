// The words of the no attribution setting, on both of its rows: what it keeps
// out, and plainly what it does about a commit that names Tade anyway.
//
// **Reported, not stopped.** Tade sees an agent's command before it runs and
// the commits it made after. A message can come from a file, an editor or a
// hook, so refusing a command by its text would miss some and refuse others
// that only read a trailer. Every commit the command made is read instead.

export const NO_ATTRIBUTION_MEANS =
  'keeps Tade’s name out of what reaches a repository or a forge: no Tade-Task trailer in commits or reviews, no tade/ in new branch names, no Tade signature or marker in review comments. Tade keeps whose work is whose in its own home instead. A commit an agent makes with a Tade trailer anyway is reported, not stopped: the agent is told in that command’s result, and a warning is written. Agents already running keep what they were told until they start again. A GitHub App still shows as itself'

export const NO_ATTRIBUTION_SHORT =
  'keep Tade’s name out of commits, branches and reviews; a commit with a Tade trailer is reported, not stopped'

export const NO_ATTRIBUTION_SAID = ['no attribution', 'without attribution', 'tade attribution']

export const NO_ATTRIBUTION_WORDS = [
  'attribution',
  'trailer',
  'tade-task',
  'branch prefix',
  'signature',
  'anonymous',
  'credit',
]
