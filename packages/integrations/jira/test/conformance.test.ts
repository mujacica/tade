import { testIntegration } from '@tade/integrations-core/conformance'
import { checkDelivery } from '@tade/web'
import { jiraFarEnd } from '../src/fake.ts'

// Jira against the fake Jira (`fake.ts`), never a real site: every delivery
// verified by the server's one door (`checkDelivery('jira', …)`) before the
// integration reads it, as on the server.
testIntegration('jira over its webhook', async () =>
  jiraFarEnd((delivery) => checkDelivery('jira', delivery)),
)
