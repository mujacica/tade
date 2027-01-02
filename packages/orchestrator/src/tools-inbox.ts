import type { OrchestratorTool } from './tools-extension.ts'

// Questions as Inbox items, not turns of chat: `tade_ask` puts one, and
// `tade_answer` settles one an agent put to you.
//
// **Why a question needs a tool.** A question asked in a turn exists only in
// the transcript: it scrolls away, nothing knows it is open, and the person
// who comes back an hour later never sees it. Put with `tade_ask` it is a
// `question_asked` line, an item in the window's DECISIONS and the away view's
// Inbox until somebody answers it, and the answer is kept with who gave it
// (`@tade/core`'s `waiting.ts`).
//
// **You answer what you can.** An agent's `tade_ask` comes to you first; the
// person sees it only as "with Tade". Answer it with `tade_answer` when the
// answer is yours to give — it is told to the agent — and pass it on with
// `tade_ask` and `pass` when it is the person's: a taste call, a trade-off
// they own, something that spends their money or time. A proposal you cannot
// decide is passed the same way, with `about`.
//
// **Its own question it takes back, never answers** (`tade_ask_withdraw`): one
// it decided itself, or that went moot, leaves the Inbox with a reason, and
// nothing is written as the person's answer. An agent's question it passed on
// is not its to take back.
//
// Like everything pi loads, this file imports nothing from the Tade workspace.

const object = (
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

const string = (description: string) => ({ type: 'string', description })

export function inboxTools(
  rpc: (method: string, params: Record<string, unknown>) => Promise<unknown>,
): OrchestratorTool[] {
  return [
    {
      name: 'tade_ask',
      label: 'tade: ask the person',
      description:
        'Put a question to the person as an Inbox item, so it waits in the window’s DECISIONS and on their phone until they answer it, instead of scrolling away in this conversation. Use it for anything you need them to decide — which option, whether a plan is right, a taste call — with the options and the one you would choose, and then say the question in a sentence too. Write the question alone in question and the rest in details, drawn folded under the answers; never write where a file is, since the item opens its document. Pass pass with the id of a question an agent put to you that is the person’s to answer, not yours: it becomes theirs, with your reason. Pass about to put your question on something already waiting, as one item: doc:<task> or doc:<task>:<path> (document:<task> too, or the task’s name alone where it has one document waiting) for a document a task handed over — their answer decides the document too — proposal:<task> for a proposal, asked:<id> for an agent’s question. It is checked against what waits and refused, with the keys there are, when it names nothing. When a document was handed over with its agent’s own question, do not write a new one: pass it, with pass doc:<task> and your options, so it is asked once. For any question about a document, read it and pass summary: what it found, the options and what you recommend. Then give the person that executive summary in the conversation too, not just a link. An HTML page takes no summary: its item opens the page. Their answer comes back to you as a message; do not ask the same thing twice. Whenever a question decides a setting, a project’s setting or a watch, put the exact change on the option that makes it, in sets — the path tade_settings gives and the value — so the card shows it plainly and pressing that option applies exactly it as the person’s own act: an option’s words alone never change a setting, and asking without sets means they must type the answer instead. A key’s value, the machine’s name, backups, a server’s boxes and a project’s commands are never on an option.',
      parameters: object(
        {
          question: string('the question alone, in one or two sentences, in your own words'),
          details: string(
            'what they may want to know before answering, folded under the answers; only on a question of your own',
          ),
          summary: string(
            'required for a decision about a document that is not an HTML page: a brief executive summary of what it found, the options and your recommendation',
          ),
          options: {
            type: 'array',
            items: { type: 'string' },
            description:
              'the answers to choose from, each a few words; leave out for an open question',
          },
          recommended: {
            type: 'integer',
            description: 'which option you would choose, counting from 0',
          },
          pass: string(
            'the id of an agent’s question to hand to the person, as tade_inbox names it; or doc:<task> to put the question a document was handed over with',
          ),
          about: string(
            'what it is about: doc:<task>[:<path>], document:<task>, a task with one document waiting, proposal:<task>, or asked:<id>',
          ),
          sets: {
            type: 'array',
            description:
              'what each option changes when pressed, one list per option in the options’ order (an empty list for one that changes nothing): each change a setting as tade_settings names it ({path, value}), a project’s setting as tade_project_configure takes it ({project, setting, value}), or a watch ({watch, project, on}). Shown on the card and applied exactly as shown when the person presses that option',
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  path: { type: 'string' },
                  project: { type: 'string' },
                  setting: { type: 'string' },
                  value: { type: 'string' },
                  watch: { type: 'string' },
                  on: { type: 'boolean' },
                },
                additionalProperties: false,
              },
            },
          },
        },
        ['question'],
      ),
      run: (p) =>
        rpc('inbox/ask', {
          question: String(p.question ?? ''),
          ...(typeof p.details === 'string' ? { details: p.details } : {}),
          ...(typeof p.summary === 'string' ? { summary: p.summary } : {}),
          ...(Array.isArray(p.options) ? { options: p.options.map(String) } : {}),
          ...(typeof p.recommended === 'number' ? { recommended: p.recommended } : {}),
          ...(typeof p.pass === 'string' ? { pass: p.pass } : {}),
          ...(typeof p.about === 'string' ? { about: p.about } : {}),
          ...(Array.isArray(p.sets) ? { sets: p.sets } : {}),
        }),
    },
    {
      name: 'tade_answer',
      label: 'tade: answer a question',
      description:
        'Answer a question an agent put with tade_ask, when the answer is yours to give: it is written down as yours and told to that agent. If it is the person’s to decide, pass it to them with tade_ask and pass instead. Also how you carry out what the person said about a question in their Inbox — one they handed you, or your own: answer it with their choice, and pass said, their line word for word, so it is recorded as theirs. Your own question to them is never answered without their words: take it back with tade_ask_withdraw instead.',
      parameters: object(
        {
          id: string('the question’s id, as tade_inbox or the message about it names it'),
          answer: string('the answer, in a sentence or the option chosen'),
          picked: {
            type: 'integer',
            description: 'the option chosen, counting from 0, where one was',
          },
          said: string(
            'where this carries out the person’s words: their line, word for word, checked against what they said',
          ),
        },
        ['id', 'answer'],
      ),
      run: (p) =>
        rpc('inbox/answer', {
          id: String(p.id ?? ''),
          answer: String(p.answer ?? ''),
          ...(typeof p.picked === 'number' ? { picked: p.picked } : {}),
          ...(typeof p.said === 'string' ? { said: p.said } : {}),
        }),
    },
    {
      name: 'tade_ask_withdraw',
      label: 'tade: withdraw a question',
      description:
        'Take back a question you put to the person with tade_ask that no longer needs them — you decided it yourself, it went moot, it is stale or was asked twice — so it leaves their Inbox. Give the reason in a sentence: it is written down as why it left. It records no answer and no decision as theirs; if they had said what to do, use tade_answer with their words in said instead. Refused for an agent’s question, including one you passed on to them, which is theirs to answer. Ask again if it still needs them later.',
      parameters: object(
        {
          id: string('the question’s id, as tade_inbox names it'),
          reason: string('why it no longer needs the person, in a sentence of your own'),
        },
        ['id', 'reason'],
      ),
      run: (p) => rpc('inbox/withdraw', { id: String(p.id ?? ''), reason: String(p.reason ?? '') }),
    },
    {
      name: 'tade_inbox_dismiss',
      label: 'tade: dismiss an Inbox item',
      description:
        'Put away the Inbox item of an agent that stopped — it failed, got stuck, or ended its turn blocked, with uncommitted files say — which the person handed you, when it needs nothing more from them: they said to leave it or clear it, or you dealt with it. Steering the agent instead brings it back to them when that turn ends the same way. Changes nothing of the task: its agent, files and branch stay as they are, and it comes back when its agent next stops. Refused for one they did not hand you, one that asks something, and one a gate holds.',
      parameters: object(
        {
          task: string('the task, as project/name'),
          reason: string('why it needs nothing more from the person, in a sentence of your own'),
        },
        ['task', 'reason'],
      ),
      run: (p) =>
        rpc('inbox/dismiss', { task: String(p.task ?? ''), reason: String(p.reason ?? '') }),
    },
    {
      name: 'tade_inbox',
      label: 'tade: inbox',
      description:
        'The questions open now — the ones agents put to you, and the ones waiting on the person — each with its id, who asked, its options, and how long it has waited; and what was answered lately and by whom. Ask it before you tell anybody nothing is waiting.',
      parameters: object({}),
      run: () => rpc('inbox/list', {}),
    },
  ]
}
