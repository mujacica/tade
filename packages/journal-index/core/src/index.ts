// The journal's index port, and the index of what was said beside it. The
// suites every implementation must pass are subpaths
// (`@tade/journal-index-core/conformance`, `…/said-conformance`), so importing
// a port does not drag a test runner into production code.
export * from './port.ts'
export * from './said.ts'
