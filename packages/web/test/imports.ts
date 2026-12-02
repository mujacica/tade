// What a module of the page imports, read out of its text: there is no build
// step and so nothing else here that has parsed it.

/**
 * A static import or re-export, or an `import()`, and the name it is given.
 *
 * A statement and never the word alone: `way === 'from'` is a string, and what
 * follows its quote is not a file. Between the first word and `from` there are
 * only names, so nothing that is an expression is read as one.
 */
const IMPORT =
  /(?:^|;)[ \t]*(?:import|export)\b(?:[\w$\s,*]|\{[^}]*\}|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*?(?:(?<=[\s}*/])from|(?<=import))\s*(['"])([^'"\n]+)\1|(?<![\w$.'"`])import\s*\(\s*(['"])([^'"\n]+)\3/gm

/** Every specifier one module imports, in the order it is written. */
export function importsIn(text: string): string[] {
  return [...text.matchAll(IMPORT)].map((found) => found[2] ?? found[4] ?? '')
}
