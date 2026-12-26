import { readFileSync } from 'node:fs';

/** A UTF-8 file's text, or null when there is no such file. Any other failure throws. */
export function readOptional(path) {
  try {
    return readFileSync(path, 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}
