// Which file `atalaya` runs. A checkout has src/ and runs the TypeScript (Node strips the types), so `npm start` is always
// today's code, even when an older dist/ is lying around from `npm run build`. The npm package ships only dist/.
import { existsSync } from 'node:fs';
import path from 'node:path';

/** @param {string} root the folder of the package  @param {(file: string) => boolean} [exists] */
export function entryFor(root, exists = existsSync) {
  const source = path.join(root, 'src', 'cli.ts');
  return exists(source) ? source : path.join(root, 'dist', 'src', 'cli.js');
}
