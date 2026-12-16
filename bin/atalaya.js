#!/usr/bin/env node
// Entry point of the `atalaya` command. Runs the compiled CLI (dist/) when installed from npm,
// and the TypeScript source (Node 24 strips the types) when run from a checkout.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { unsupportedReason } from './guard.js';

const reason = unsupportedReason(process.platform, process.versions.node);
if (reason !== null) {
  console.error(reason);
  process.exit(1);
}

const root = path.resolve(import.meta.dirname, '..');
const compiled = path.join(root, 'dist', 'src', 'cli.js');
const target = existsSync(compiled) ? compiled : path.join(root, 'src', 'cli.ts');
const { main } = await import(pathToFileURL(target).href);
process.exitCode = await main(process.argv.slice(2));
