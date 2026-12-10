// The Integration port (design §6.2). The suite every implementation must pass
// is a subpath (`@tade/integrations-core/conformance`), so importing the port
// does not drag a test runner into production code.
export * from './port.ts'
