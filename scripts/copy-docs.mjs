// Copies docs/ into site/docs, so the documentation is published next to the editor.
import { cpSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const from = fileURLToPath(new URL('../docs', import.meta.url));
const to = fileURLToPath(new URL('../site/docs', import.meta.url));
cpSync(from, to, { recursive: true });
