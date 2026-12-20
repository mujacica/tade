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
        'Put a question to the person as an Inbox item, so it waits in the window’s DECISIONS and on their phone until they answer it, instead of scrolling away in this conversation. Use it for anything you need them to decide — which option, whether a plan is right, a taste call — with the options and the one you would choose, and then say the question in a sentence too. Pass pass with the id of a question an agent put to you that is the person’s to answer, not yours: it becomes theirs, with your reason. Pass about with an Inbox key — proposal:<task>, or doc:<task> for the document a task handed over — to put it to them with your question on it: one item, and their answer decides the document too. Their answer comes back to you as a message; do not ask the same thing twice.',
      parameters: object(
        {
          question: string('the question, in one or two sentences, in your own words'),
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
            'the id of an agent’s question to hand to the person, as tade_inbox names it',
          ),
          about: string('the Inbox key it is about: proposal:<task> or doc:<task>'),
        },
        ['question'],
      ),
      run: (p) =>
        rpc('inbox/ask', {
          question: String(p.question ?? ''),
          ...(Array.isArray(p.options) ? { options: p.options.map(String) } : {}),
          ...(typeof p.recommended === 'number' ? { recommended: p.recommended } : {}),
          ...(typeof p.pass === 'string' ? { pass: p.pass } : {}),
          ...(typeof p.about === 'string' ? { about: p.about } : {}),
        }),
    },
    {
      name: 'tade_answer',
      label: 'tade: answer a question',
      description:
        'Answer a question an agent put with tade_ask, when the answer is yours to give: it is written down as yours and told to that agent. If it is the person’s to decide, pass it to them with tade_ask and pass instead. Also how you carry out what the person said about a question they handed you from the Inbox: answer it with their choice.',
      parameters: object(
        {
          id: string('the question’s id, as tade_inbox or the message about it names it'),
          answer: string('the answer, in a sentence or the option chosen'),
          picked: {
            type: 'integer',
            description: 'the option chosen, counting from 0, where one was',
          },
        },
        ['id', 'answer'],
      ),
      run: (p) =>
        rpc('inbox/answer', {
          id: String(p.id ?? ''),
          answer: String(p.answer ?? ''),
          ...(typeof p.picked === 'number' ? { picked: p.picked } : {}),
        }),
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
