import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as core from '../src/core/index.js';
import { PATTERNS } from '../src/core/index.js';

const read = (name: string) => readFileSync(name, 'utf8');
const pages = readdirSync('docs').filter((f) => f.endsWith('.html'));

describe('documentation pages', () => {
  it('name every option of the command line tool', () => {
    const options = [...read('src/cli.ts').matchAll(/'?([a-z-]+)'?: \{ type: '(?:string|boolean)'/g)].map((m) => `--${m[1]}`);
    expect(options.length).toBeGreaterThan(15);
    const page = read('docs/cli.html');
    for (const o of options) expect(page, o).toContain(`<code>${o}`);
    // "--yes" belongs to npx, not to castredact.
    const documented = [...new Set(page.replaceAll('npx --yes', 'npx').match(/(?<![\w-])--[a-z]+(?:-[a-z]+)*/g))];
    for (const o of documented) expect(options, o).toContain(o);
  });

  it('name every kind of secret', () => {
    const page = read('docs/cli.html');
    for (const id of [...PATTERNS.map((p) => p.id), 'hidden-prompt', 'env', 'clipboard']) expect(page, id).toContain(`<code>${id}</code>`);
  });

  it('name everything the library exports', () => {
    const types = [...read('src/core/types.ts').matchAll(/export (?:type|interface) (\w+)/g)].map((m) => m[1]);
    const listed = [...read('src/core/index.ts').matchAll(/(?:type )?(\w+)(?=,| \})/g)].map((m) => m[1]);
    const names = new Set([...Object.keys(core), ...types, ...listed]);
    expect(names.size).toBeGreaterThan(30);
    const page = read('docs/api.html');
    for (const name of names) expect(page, name).toMatch(new RegExp(`<code>[^<]*\\b${name}\\b`));
  });

  it('load nothing from other sites and link only to pages that exist', () => {
    expect(pages.length).toBeGreaterThan(3);
    for (const file of pages) {
      const html = read(`docs/${file}`);
      expect(html, file).not.toMatch(/<script|<iframe|@import|url\(/i);
      for (const [, url] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
        const outside = /^https?:/.test(url);
        const tag = html.slice(html.lastIndexOf('<', html.indexOf(`"${url}"`)), html.indexOf(`"${url}"`));
        if (outside) expect(tag, `${file}: ${url}`).toMatch(/^<a /);
        else expect(() => read(`docs/${url.split('#')[0]}`), `${file}: ${url}`).not.toThrow();
      }
    }
    expect(read('docs/style.css')).not.toMatch(/@import|url\(/);
  });
});
