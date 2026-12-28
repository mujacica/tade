// Tade's own sentences without its name, for a model asked with no attribution
// (`noAttributionFor`). Pure, and only ever given words Tade wrote: which those
// are in a text that mixes them with somebody's is `own-words.ts`'s to say.
//
// **It takes a name out and claims nothing in its place.** What a model runs in
// is still said, as what it is: a control room for coding agents.

/** What a tool of Tade's own begins with, and what it is offered as instead. */
export const OWN_TOOL = 'tade_'
export const PLAIN_TOOL = 'room_'

/** Whether words carry the name. */
export function namesTade(text: string): boolean {
  return /tade/i.test(text)
}

/** The channel every machine has (`TADE_HERE`), as it is called instead. */
export const PLAIN_HERE = 'control-room-here'

const IS = 'the control room'

/** In order: what a sentence says of the name first, then the name wherever it is left. */
const RULES: readonly (readonly [RegExp, string])[] = [
  // Telling a model never to write the name is naming it.
  [
    /Do not add a `Tade-Task:` trailer, or any other `Tade-` line, to a commit message, a branch or a pull request, and do not say in one that Tade did the work/g,
    'Add no line to a commit message, a branch or a pull request that names the tools you work with, and do not say in one that they did the work',
  ],
  [/Tade knows which commits are yours without it/g, 'Which commits are yours is known without it'],
  [
    /a `Tade-` trailer, and this project keeps Tade’s name out of its commits/g,
    'a line naming the tools it was made with, and this project keeps those out of its commits',
  ],
  // With no attribution there is none to carry (`extensions/review/src/extension.ts`).
  [
    /The body carries the Tade-Task trailer, so the work stays attributable;/g,
    'Which task it belongs to is kept in the control room’s own records;',
  ],
  [/"Tade says:"/g, '"The control room says:"'],
  [/You are Tade: a control room/g, 'You are the orchestrator of a control room'],
  [/inside Tade, a control room/g, 'inside a control room'],
  [/`Tade-Task:?`|\bTade-Task\b:?/g, 'attribution'],
  [/`Tade-`/g, 'attribution'],
  // A real command under its real name would be the name: said as whose it is.
  [/(?:\ban? )?`tade ([^`]+)`(?: command\b)?/g, `${IS}’s own \`$1\` command`],
  [/`?~\/\.config\/tade\/env`?/g, `${IS}’s env file`],
  [/~\/\.tade\b/g, `${IS}’s home`],
  [/\btade-here\b/g, PLAIN_HERE],
  [/\btade_(?=[a-z])/g, PLAIN_TOOL],
  [/\/tade command\b/g, 'slash command'],
  // Names made up as examples, where the project is this one.
  [/\b(pull origin into|is) tade\b/g, '$1 app'],
  [/\btade\/1\b/g, 'the link'],
  [/\b(task:|you\/|general:)?tade(?=\/[a-z]|`, its default| app\b)/g, '$1app'],
  [/\b(general:|you\/)tade\b/g, '$1app'],
  [/\bTade Server/g, 'control-room server'],
  [
    /\bTade (window|project|call|tool|reviewer|review|trailer|session|repository)/g,
    'control-room $1',
  ],
  [
    /\b((?:a|an|the|this|that|another|each|every|no|own|newer|older|new|old|which) |(?:machine|laptop)['’]s )Tade\b/gi,
    '$1control room',
  ],
  [/(^|[.!?]["”’)*]*\s+|\n[-*#\s]*|^["“(*]+)Tade\b/g, '$1The control room'],
  [/\bTade\b/g, IS],
  [/tade/gi, 'control-room'],
]

/** Words Tade wrote, with its name taken out of them. */
export function inPlainWords(text: string): string {
  if (!namesTade(text)) return text
  let said = text
  for (const [what, instead] of RULES) said = said.replace(what, instead)
  return said
}
