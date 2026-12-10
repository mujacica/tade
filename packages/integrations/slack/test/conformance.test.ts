import { testIntegration } from '@tade/integrations-core/conformance'
import { slackFarEnd } from '../src/fake.ts'

// Slack against the fake Slack (`fake.ts`), never a real workspace, over Socket
// Mode. Over the Events API every delivery is verified by the server's one door
// (`checkDelivery`) before the integration reads it, and that door does not read
// Slack's interactivity yet (a press is a form, not JSON), so the suite's press
// case cannot pass there: `slack.test.ts` holds what the door path does today.
testIntegration('slack over Socket Mode', () => slackFarEnd({ ackMs: 200 }))
