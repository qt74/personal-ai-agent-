// tsc does not copy non-TS assets; the SQL schema ships next to the compiled db module.
import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const from = path.join(here, '..', 'src', 'db', 'schema.sql');
const toDir = path.join(here, '..', 'dist', 'db');
mkdirSync(toDir, { recursive: true });
copyFileSync(from, path.join(toDir, 'schema.sql'));
console.log('copied schema.sql -> dist/db/schema.sql');
