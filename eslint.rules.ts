// Project rules ESLint can watch. Loaded by eslint.config.js.
import type { Linter } from 'eslint';

type Restriction = { name: string; importNames?: string[]; message: string };

/** Child processes: always execFile or spawn with an argument list, never a shell. */
const FORBIDDEN_IMPORTS: Restriction[] = [
  {
    name: 'node:child_process',
    importNames: ['exec', 'execSync'],
    message: 'Use execFile or spawn with an argument list and no shell.',
  },
  {
    name: 'child_process',
    message: "Import 'node:child_process' and use execFile or spawn without a shell.",
  },
];

/** Constructs the application code must never contain. Tests may name them. */
const FORBIDDEN_SYNTAX = [
  {
    selector: "Property[key.name='shell']:not([value.value=false])",
    message: 'No shell: use execFile or spawn with an argument list.',
  },
  {
    selector: "Literal[value='0.0.0.0'], Literal[value='::']",
    message: 'The server listens on 127.0.0.1 only, written literally.',
  },
  {
    selector: 'Literal[value=/dangerously-skip-permissions|bypassPermissions/]',
    message: 'Atalaya never skips permissions or changes permission modes.',
  },
];

export const atalayaRules: Linter.Config[] = [
  {
    name: 'atalaya/child-processes',
    files: ['**/*.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', { paths: FORBIDDEN_IMPORTS }] },
  },
  {
    name: 'atalaya/application-code',
    files: ['src/**/*.ts'],
    rules: { 'no-restricted-syntax': ['error', ...FORBIDDEN_SYNTAX] },
  },
];
