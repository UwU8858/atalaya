#!/usr/bin/env node
// Entry point of the `atalaya` command. Runs the TypeScript source (Node 24 strips the types) when run from a checkout,
// and the compiled CLI (dist/) when installed from npm (see entry.js).
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { entryFor } from './entry.js';
import { unsupportedReason } from './guard.js';

const reason = unsupportedReason(process.platform, process.versions.node);
if (reason !== null) {
  console.error(reason);
  process.exit(1);
}

const root = path.resolve(import.meta.dirname, '..');
const target = entryFor(root);
const { main } = await import(pathToFileURL(target).href);
process.exitCode = await main(process.argv.slice(2));
