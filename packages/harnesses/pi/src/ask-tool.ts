// pi's copy of how an agent asks something it cannot go on without:
// `tade_ask`, an Inbox item put to the orchestrator first.
//
// The one copy is `@tade/harnesses-core/agent-tools`, which every other
// harness's tool server imports. pi loads its supervision extension under its
// own module resolution, so `tade.ts` imports nothing of Tade's — only files
// beside it that import nothing either, like this one — and this copy is held
// to that one, word for word, by `test/extension-tools.test.ts`.

export const ASK_TOOL = {
  name: 'tade_ask',
  label: 'Ask',
  description:
    'Ask something you cannot go on without — which option, whether an approach is right, what the person wants — as an item that waits until somebody answers it, instead of a question at the end of your reply that is easy to miss. Give the options and the one you would choose. The orchestrator answers it if the answer is its to give, or puts it to the person; either way the answer comes to you as a message, so stop and wait for it. For a decision about the document your task produces, use tade_document_ready.',
  parameters: {
    type: 'object',
    properties: {
      question: { type: 'string', description: 'The question, in one or two sentences.' },
      options: {
        type: 'array',
        items: { type: 'string' },
        description:
          'The answers to choose from, a few words each. Leave out for an open question.',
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
