// Where the package lives, whether the code runs from src/ (a checkout) or from dist/src/ (an npm install).
import { existsSync } from 'node:fs';
import path from 'node:path';

/** The closest folder above `from` that has a package.json. */
export function packageRoot(from: string = import.meta.dirname): string {
  let folder = from;
  for (let depth = 0; depth < 6; depth++) {
    if (existsSync(path.join(folder, 'package.json'))) return folder;
    folder = path.dirname(folder);
  }
  return path.resolve(from, '..', '..');
}
