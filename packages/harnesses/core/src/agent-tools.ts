// What an agent may report it found and did not fix, as every harness's tool
// server offers it: `tade_leftovers`, and the `leftovers` field of `tade_done`.
//
// One copy, imported by the tool server a durable agent starts — which is why
// this file imports nothing: it is loaded at the start of every agent's
// session, before anything else is.
//
// Both ways go to the same door in the window (`workbench/src/leftovers.ts`):
// `tade_done` sends its `leftovers` there first, as a call to `tade_leftovers`,
// so a report that is refused is said before anything is finished.

/**
 * How long a tool server waits for Tade's answer to a call, and then how long
 * the harness waits for the tool server's. Neither is what ends a call: a tool
 * has its own deadline in the window, which stops its work and says so
 * (`ExtensionTool.deadlineMs`), and the longest of those is `checks_run`'s two
 * hours. These sit above it, in this order, so that the first to fire is the
 * one that knows what happened; held there by `extensions/checks/test`.
 */
export const TOOL_CALL_MS = 125 * 60_000
export const TOOL_WAIT_MS = 130 * 60_000

/**
 * How long `tade_done` waits to hear it was heard. The window has only to reach
 * it, so a slow answer is a busy window: long enough not to call that closed, and
 * far short of `TOOL_CALL_MS`, since no work is running that a wedged window
 * would be holding an agent's last word for.
 */
export const DONE_CALL_MS = 60_000

/** One thing found and not fixed, as the model fills it in. */
export const LEFTOVER_ITEMS = {
  type: 'array',
  description:
    'Each thing you found wrong and did not fix — outside your task, or left on purpose — so it is not lost in your last message. Leave it out when there is nothing.',
  maxItems: 10,
  items: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'What is wrong, in one line.' },
      where: {
        type: 'string',
        description:
          'Where it is: a file and line, like src/listen.ts:42, or the command that shows it.',
      },
      why: { type: 'string', description: 'Why you left it rather than fixing it.' },
      sure: {
        type: 'string',
        enum: ['certain', 'likely', 'unsure'],
        description: 'How sure you are that it is real.',
      },
    },
    required: ['title', 'where', 'why', 'sure'],
    additionalProperties: false,
  },
} as const

/**
 * How an agent asks something it cannot go on without: an Inbox item, put to
 * the orchestrator first, which answers what it can and passes the rest to the
 * person (`@tade/core`'s `waiting.ts`). A question in a last message is one
 * nobody is told about; this one waits until somebody answers it.
 */
export const ASK_TOOL = {
  name: 'tade_ask',
  description:
    'Ask something you cannot go on without — which option, whether an approach is right, what the person wants — as an item that waits until somebody answers it, instead of a question at the end of your reply that is easy to miss. Give the options and the one you would choose. Write the question alone in question, and everything else worth knowing in details, which is drawn folded under the answers. Never write where a file is: name the document by its name, and the item opens it. The orchestrator answers it if the answer is its to give, or puts it to the person; either way the answer comes to you as a message, so stop and wait for it. For a decision about the document your task produces, use tade_document_ready.',
  parameters: {
    type: 'object',
    properties: {
      question: { type: 'string', description: 'The question alone, in one or two sentences.' },
      details: {
        type: 'string',
        description:
          'What they may want to know before answering, in short plain paragraphs: folded under the answers until asked for. Leave out when the question and its document say it.',
      },
      options: {
        type: 'array',
        items: { type: 'string' },
        description:
          'The answers to choose from, a few words each; what each means goes in details. Leave out for an open question.',
      },
      recommended: {
        type: 'integer',
        description: 'Which option you would choose, counting from 0.',
      },
    },
    required: ['question'],
    additionalProperties: false,
  },
} as const

/**
 * How an agent waits instead of polling (`@tade/core`'s `waits.ts`): it says
 * what it waits for and ends its turn, and the window wakes it with what
 * happened — its CI, its review, another task finishing, a time — or at the
 * deadline. Looking again every minute reads the whole conversation over
 * each time; this costs nothing until something happens.
 */
export const WAIT_TOOL = {
  name: 'tade_wait',
  description:
    'Wait for something instead of checking on it again and again: the checks recorded on your work finishing, or CI on your pushed commit finishing on its forge, green or red (ci); something on the review you opened — a comment, a red check, it being merged or closed (review); another task finishing (task); or a time (time). Call it, then end your turn and do nothing more: Tade wakes you with what happened, or at the deadline, at most a day. Not for a person: for a decision use tade_ask.',
  parameters: {
    type: 'object',
    properties: {
      for: {
        type: 'string',
        enum: ['ci', 'review', 'task', 'time'],
        description: 'What you wait for.',
      },
      what: {
        type: 'string',
        description: 'What you wait for, in a line: "CI on my push of the parser fix".',
      },
      task: {
        type: 'string',
        description: 'For task: the task of your project you wait on, by its name.',
      },
      branch: {
        type: 'string',
        description:
          'For ci: the branch you pushed. Needed when you work in the project’s own checkout, which may be on another branch.',
      },
      minutes: {
        type: 'number',
        description:
          'For time: how long from now to be woken. For the rest, the deadline, after which you are woken anyway: an hour for ci, a day otherwise, and never more than 1440.',
      },
    },
    required: ['for', 'what'],
    additionalProperties: false,
  },
} as const

/**
 * How an agent finds what it, or another agent in its project, said and did before: what they
 * were told, said, thought, ran and asked, out of each one's own record — never what a command
 * printed. Answered by the window (`@tade/workbench`'s `said.ts`), limited to its own project.
 */
export const SEARCH_SAID_TOOL = {
  name: 'tade_search_said',
  description:
    "Find what agents in your project said and did before — what each was told, said, thought, ran and asked — by words in it, newest first: what was tried last time, what an agent decided about something, which command it ran. Never what a command printed. Reads the agents' own records, so it finds what is gone from your own conversation too.",
  parameters: {
    type: 'object',
    properties: {
      text: {
        type: 'string',
        description: 'The words to look for: every one of them is in what is found, any case.',
      },
      task: {
        type: 'string',
        description: 'Only this agent: its task, as project/name or the name alone.',
      },
      limit: { type: 'number', description: 'How many to find, 20 unless said, 50 at most.' },
    },
    required: ['text'],
    additionalProperties: false,
  },
} as const

/**
 * How a thread agent finds what the person said in their other threads (design §9.1): words in
 * this machine's threads, newest first, with each thread's title, channel and date. Lent to
 * thread agents only, and answered by the window (`@tade/workbench`'s `search-threads.ts`).
 */
export const SEARCH_THREADS_TOOL = {
  name: 'tade_search_threads',
  description:
    "Find what the person said, and what was answered, in their other threads in Tade — by words in it, newest first, with each thread's title, channel and date: what they decided before, what an earlier thread found, where something was talked about. Use it when the person refers to an earlier conversation or something they said before.",
  parameters: {
    type: 'object',
    properties: {
      text: {
        type: 'string',
        description: 'The words to look for: every one of them is in what is found, any case.',
      },
      limit: { type: 'number', description: 'How many to find, 20 unless said, 20 at most.' },
    },
    required: ['text'],
    additionalProperties: false,
  },
} as const

/**
 * How a task's agent answers somebody who asked it something in a thread (`@tade/core`'s
 * `who-answers.ts`): the words go where they were asked, and not only in its own conversation.
 * Answered by the window (`@tade/workbench`'s `thread-asks.ts`), which files its last words there
 * instead where a turn ends without it.
 */
export const THREAD_REPLY_TOOL = {
  name: 'tade_thread_reply',
  description:
    'Answer a question the person asked you in a thread in Tade: your words are filed in that thread, where they are reading. Such a message says which thread it is from and its question number. Answer what was asked, briefly and for somebody who has not read your work, then carry on with what you were doing. Only for a message that says it came from a thread.',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'Your answer, as the person reads it in the thread.' },
      question: {
        type: 'integer',
        description: 'The question number the message gave. Leave it out where only one waits.',
      },
    },
    required: ['text'],
    additionalProperties: false,
  },
} as const

/** The tool an agent reports with before it finishes. */
/**
 * What `tade_done` asks the window before it finishes anything: which of the
 * agent's own commits local main lacks. Never offered to an agent; the answer
 * is a sentence, or nothing where main has them all.
 */
export const OFF_MAIN = 'tade_off_main'

export const LEFTOVERS_TOOL = {
  name: 'tade_leftovers',
  description:
    'Report what you found wrong and did not fix — outside your task, or left on purpose — instead of only mentioning it: it goes on your one list for the orchestrator, which decides whether each gets fixed, and nothing starts on it until then. Give a file and line wherever you can: one you are unsure of with neither is left by rule. Use it when you find something you will not fix; when you finish, tade_done takes the same list as leftovers.',
  parameters: {
    type: 'object',
    properties: { items: LEFTOVER_ITEMS },
    required: ['items'],
    additionalProperties: false,
  },
} as const

/**
 * The tool an agent says the person answered it with, directly in its own
 * lane, where its harness cannot tell Tade so itself (`capabilities.typed`).
 * Without it the orchestrator — which put the question to them, or was about
 * to — goes on treating it as open, because it never heard the answer.
 */
export const PERSON_ANSWERED_TOOL = {
  name: 'tade_person_answered',
  description:
    'Tell Tade the person answered you directly, by typing in your own terminal rather than through Tade: a question you asked, an approval, a decision, or new instructions. Pass their words exactly as they typed them. The orchestrator is told, so it stops treating your question as open and does not ask them again. Call it once for each such message, as soon as you read it; never for a message Tade passed on, and never for words that are not theirs.',
  parameters: {
    type: 'object',
    properties: {
      words: {
        type: 'string',
        description: 'What the person typed to you, word for word.',
      },
      asked: {
        type: 'string',
        description:
          'What you had asked them that this answers, in one line. Leave it out when it answers nothing you asked.',
      },
    },
    required: ['words'],
    additionalProperties: false,
  },
} as const
