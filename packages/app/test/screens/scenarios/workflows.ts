import { base, frame, type Scenario } from './fixtures.ts'

// A stored workflow being written: the templates and their steps, the form for
// the step you are on, and the resolved tree under it.

export const WORKFLOW_SCREENS: Scenario[] = [
  {
    name: 'workflow-editor',
    about:
      'Writing a stored workflow: the templates and their steps down the left, the form for the step you are on, and under it the resolved tree — a list and a form, never a canvas.',
    state: {
      ...base(),
      panel: {
        kind: 'workflow',
        template: 'github-bug',
        row: 1,
        index: 4,
        typing: null,
        scroll: 0,
        listScroll: 0,
        following: true,
        busy: false,
        said: null,
        problem: null,
        asking: null,
      },
    },
    frame: frame({
      panel: {
        workflow: {
          rows: [
            {
              id: 'template:github-bug',
              template: 'github-bug',
              step: -1,
              label: 'github-bug',
              note: 'A reported bug, reproduced then fixed',
            },
            { id: 'github-bug:0', template: 'github-bug', step: 0, label: 'reproduce', note: '' },
            { id: 'github-bug:1', template: 'github-bug', step: 1, label: 'fix', note: '' },
            { id: 'github-bug:2', template: 'github-bug', step: 2, label: 'read', note: '' },
            {
              id: 'template:release-notes',
              template: 'release-notes',
              step: -1,
              label: 'release-notes',
              note: '',
            },
          ],
          title: 'github-bug › fix',
          says: 'v4 draft',
          fields: [
            { id: 'name', label: 'Name', value: 'fix', kind: 'text' },
            { id: 'persona', label: 'Persona', value: 'implementer', kind: 'text' },
            { id: 'prompt', label: 'Told', value: 'Make the failing test pass.', kind: 'text' },
            {
              id: 'done',
              label: 'Finished when',
              value: 'committed',
              kind: 'choice',
              options: ['', 'said', 'idle', 'committed', 'merged', 'manual'],
            },
            {
              id: 'produces',
              label: 'Produces',
              value: '',
              kind: 'text',
              means: 'a document it writes in the task’s own folder, never in the repository',
            },
            { id: 'touches', label: 'Touches', value: 'src/export.ts', kind: 'text' },
            { id: 'reads', label: 'Reads', value: '', kind: 'text' },
            {
              id: 'leaves_checks',
              label: 'Leaves checks',
              value: 'green',
              kind: 'choice',
              options: ['green', 'red'],
            },
            { id: 'after:reproduce', label: 'After reproduce', value: 'true', kind: 'check' },
            {
              id: 'why:reproduce',
              label: '  why it waits',
              value: 'there is no fix until the failure is reproduced',
              kind: 'text',
            },
            { id: 'after:read', label: 'After read', value: 'false', kind: 'check' },
          ],
          places: [
            { at: 0, name: 'reproduce', depth: 0, parent: -1, why: [], circular: false },
            {
              at: 1,
              name: 'fix',
              depth: 1,
              parent: 0,
              why: [{ on: 'reproduce', why: 'there is no fix until the failure is reproduced' }],
              circular: false,
            },
            {
              at: 2,
              name: 'read',
              depth: 2,
              parent: 1,
              why: [{ on: 'fix', why: '' }],
              circular: false,
            },
          ],
          problems: [],
          warnings: [
            'read: nothing says what it produces, so nothing is handed to whoever reads it',
          ],
          published: [1, 2, 3],
          problem: null,
        },
      },
    }),
  },
]
