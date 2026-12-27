import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as core from '../src/core/index.js';
import { KINDS } from '../src/core/index.js';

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
    expect(KINDS.length).toBeGreaterThan(12);
    for (const { id } of KINDS) expect(page, id).toContain(`<code>${id}</code>`);
  });

  it('name everything the library exports', () => {
    const types = [...read('src/core/types.ts').matchAll(/export (?:type|interface) (\w+)/g)].map((m) => m[1]);
    const listed = [...read('src/core/index.ts').matchAll(/(?:type )?(\w+)(?=,| \})/g)].map((m) => m[1]);
    const names = new Set([...Object.keys(core), ...types, ...listed]);
    expect(names.size).toBeGreaterThan(30);
    const page = read('docs/api.html');
    for (const name of names) expect(page, name).toMatch(new RegExp(`<code>[^<]*\\b${name}\\b`));
  });

  it('show the same settings file as the README, and it is one that works', () => {
    const fromReadme = read('README.md').split('### The settings file')[1].match(/```json\n([\s\S]*?)```/)![1].trim();
    const fromPage = read('docs/cli.html').split('<h3 id="settings">')[1].match(/<pre><code>([\s\S]*?)<\/code><\/pre>/)![1].trim();
    expect(fromPage).toBe(fromReadme);
    expect(core.parseSettings(fromReadme)).toEqual({ words: ['Acme Corp', 'db-internal-7'], skip: ['email'], allow: ['public-demo-value'], random: false });
    for (const key of Object.keys(core.emptySettings())) expect(fromReadme, key).toContain(`"${key}"`);
  });

  it('give the same steps to run it locally as the README', () => {
    const readme = read('README.md').split('## Run it locally')[1].split('\n## ')[0];
    const page = read('docs/index.html').split('<h2 id="run">')[1].split('<h2')[0];
    const fromReadme = [...readme.matchAll(/```sh\n([\s\S]*?)```/g)].flatMap((m) => m[1].trim().split('\n').map((l) => l.trim()));
    const fromPage = [...page.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)].flatMap((m) => m[1].trim().split('\n'));
    expect(fromReadme.length).toBeGreaterThan(4);
    expect(fromPage).toEqual(fromReadme);
    const words = (s: string) => s.replace(/<[^>]+>|```sh|[`*\[\]]|\(https?:[^)]*\)/g, '').replace(/\s+/g, ' ').trim();
    expect(words(page).replace(/^Run it locally /, '')).toBe(words(readme).replace(/\b\d\. /g, ''));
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
        else if (url.startsWith('#')) expect(html, `${file}: ${url}`).toContain(`id="${url.slice(1)}"`);
        else expect(() => read(`docs/${url.split('#')[0]}`), `${file}: ${url}`).not.toThrow();
      }
    }
    expect(read('docs/style.css')).not.toMatch(/@import|url\(/);
  });
});
