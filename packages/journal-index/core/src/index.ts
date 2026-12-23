// The journal's index port, and the index of what was said beside it. The
// suites every implementation must pass are a subpath
// (`@tade/journal-index-core/conformance`, the said one its part
// `conformance-said.ts`), so importing a port does not drag a test runner into
// production code, and neither suite ships.
export * from './port.ts'
export * from './said.ts'
