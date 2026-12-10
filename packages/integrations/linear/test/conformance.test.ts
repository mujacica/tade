import { testIntegration } from '@tade/integrations-core/conformance'
import { checkDelivery } from '@tade/web'
import { linearFarEnd } from '../src/fake.ts'

// Linear against the fake Linear (`fake.ts`), never a real workspace: every
// delivery verified by the server's one door (`checkDelivery('linear', …)`)
// before the integration reads it, as on the server.
testIntegration('linear over its webhook', () =>
  linearFarEnd({ webhook: (delivery) => checkDelivery('linear', delivery) }),
)
