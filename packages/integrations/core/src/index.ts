// The Integration port (design §6.2), and the DocumentSource port beside it
// (§5.5). The suites every implementation must pass are one subpath
// (`@tade/integrations-core/conformance`, the documents suite beside it in
// `conformance-documents.ts`), so importing a port does not drag a test
// runner into production code, and neither suite ships.
export * from './documents.ts'
export * from './port.ts'
