// The words of the no attribution setting, on both of its rows: what it keeps
// out, and plainly what it does about a commit that names Tade anyway.
//
// **Reported, not stopped.** Tade sees an agent's command before it runs and
// the commits it made after. A message can come from a file, an editor or a
// hook, so refusing a command by its text would miss some and refuse others
// that only read a trailer. Every commit the command made is read instead.

export const NO_ATTRIBUTION_MEANS =
  'keeps Tade’s name out of what reaches a repository or a forge: no Tade-Task trailer in commits or reviews, no tade/ in new branch names, no Tade signature or marker in review comments, and agents are told to say nowhere that an AI, a model or an agent did the work — a review or a reply that signs it so (a Tade- line, an AI co-author, a “Generated with” line, a robot emoji) is refused. Nor does what Tade writes in a request to a model name it: its instructions, its tools and its messages say “the control room”. Paths, your own words and what is in a repository are left as they are; the orchestrator and chats go by the machine’s setting. Tade keeps whose work is whose in its own home instead. A commit an agent makes with a Tade trailer anyway is reported, not stopped: the agent is told in that command’s result, and a warning is written. Agents already running, and the orchestrator, change when they start again. A GitHub App still shows as itself'

export const NO_ATTRIBUTION_SHORT =
  'keep Tade’s name, and any AI’s, out of commits, branches, reviews and model requests; a trailer is reported not stopped'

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
