// The Integration port (design §6.2), and the DocumentSource port beside it
// (§5.5). The suites every implementation must pass are subpaths
// (`@tade/integrations-core/conformance`, `…/documents-conformance`), so
// importing a port does not drag a test runner into production code.
export * from './documents.ts'
export * from './port.ts'
