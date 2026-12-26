# castredact

An editor for [asciinema](https://asciinema.org) terminal recordings that runs in your browser. It can also find passwords, tokens and email addresses in a recording and replace them.

**[Open the editor](https://ragnar-lothbrok.github.io/castredact/)**. It starts with a sample recording. Your own files stay in the browser; nothing is uploaded.

![The castredact editor with the sample recording](docs/editor.jpg)

## What it does

- Opens `.cast` files, version 2 and 3, and saves either version.
- Shows a preview and a timeline. You can cut a part out, keep only a part, change the speed of a part, shorten long pauses, and add, move, rename or remove markers. Every edit can be undone.
- Keeps the screen right after a cut. Text printed before a cut decides what the later screen looks like, so castredact puts a snapshot of the screen at the cut and checks it by playing both versions to the end.
- Finds likely secrets, even when they were typed one key at a time, split by colour codes or wrapped over two lines.
- Saves a web page with the player inside, as one HTML file that works offline.

## Please read this before you share a recording

castredact looks for known patterns, so it **can miss secrets**. It cannot know that `blue-horse-42` is your password unless you tell it or it is next to a word such as `password=`.

- Watch the recording yourself before you share it.
- Add your own words to the search: customer names, host names, user names.
- If a real key was shown in a recording, replace the key. Hiding it in the file does not help if someone has already seen it.

## Quick start

In the browser: open the page, choose **Open file** or drop a `.cast` file on it, edit, then **Export**.

| Key | Action |
| --- | --- |
| Space | Play or pause |
| Left, Right | Move half a second (with Shift: 5 seconds) |
| I, O | Start or end the selection here |
| Delete | Cut the selection |
| M | Add a marker |
| Ctrl/Cmd + Z, Shift + Ctrl/Cmd + Z | Undo, redo |

On the command line, with Node.js 20 or later. castredact is not on npm, but npm can install it from this repository:

```sh
npm install --global github:ragnar-lothbrok/castredact
```

```sh
# Replace secrets, and also the name "Acme Corp"
castredact scrub demo.cast -o clean.cast --word "Acme Corp"

# Only report. Exits with 1 if something is found, which is handy in CI
castredact scrub demo.cast --check

# Remove 10s to 25s, play 40s to 60s four times faster, and shorten pauses to 1.5s
castredact trim demo.cast -o short.cast --cut 10-25 --speed 40-60=4 --idle 1.5

# Convert to version 2, or make a web page
castredact trim demo.cast -o v2.cast --format 2
castredact html clean.cast -o demo.html
```

`castredact --help` lists every option. In reports, only the first four characters of a long value are shown.

## What the secret finder looks for

- Private keys, AWS access key IDs, JSON Web Tokens, and tokens of GitHub, GitLab, Slack, Stripe, Google, npm, PyPI, Hugging Face, Docker, DigitalOcean, SendGrid, Shopify and Telegram, plus keys that start with `sk-`
- Values after names such as `password=`, `api_key:` or `--token`, authorization headers, and passwords inside URLs
- Email addresses
- What was typed at a password prompt, if the recording includes typed input
- Environment variables in the header with names such as `API_TOKEN`
- Text sent to the clipboard by a program
- Your own words, in upper or lower case

It searches the screen as it was drawn, the plain output, typed input, window titles, links, markers and the header. Each hidden character is replaced by `*` (two for wide characters), so tables and boxes stay lined up. The exported file is then read back and scanned again.

### How it finds secrets that are in pieces

A recording stores small bits of output, not text. A token that you type arrives as forty events of one character, often with colour codes in between, and shells may redraw the whole word after each key. castredact plays the output through a small terminal model that remembers which recorded character put each letter on the screen. It searches the lines on that screen and then changes those exact characters in the file.

## Supported formats

| | Read | Write |
| --- | --- | --- |
| asciicast v3 | yes | yes, times in milliseconds |
| asciicast v2 | yes | yes, times in microseconds |
| asciicast v1 | no | no |
| Web page with player | no | yes |

Header fields and event types that castredact does not know are kept. Converting to v2 drops the terminal version, because v2 has no field for it. Comment lines in v3 files are not kept.

## Limits

- A secret is missed if it has no known shape and nothing nearby gives it away.
- Text that a program wraps inside a box or a split window is seen as separate lines, so a token broken over two such lines can be missed.
- Mistakes that were typed and then deleted are not matched as part of a secret. If a recording has typed input, **Remove typed input** is the safest choice.
- Replacing keeps the length of a secret visible.
- Some screens cannot be copied exactly by a snapshot. castredact notices this, keeps the removed output in the file and plays it in an instant. It tells you when it does. Scan for secrets afterwards, because that text is still there.
- Cuts are checked with xterm.js. Other players can draw unusual output differently.
- Markers and typed input inside a cut are removed with it.
- The whole file is held in memory. Recordings of a few megabytes are fine; very large ones will be slow.
- There is no GIF or video export.

## Use it as a library

The core has no user interface code and works in Node.js and in browsers.

```ts
import { cut, limitIdle, parseCast, redact, serializeCast } from 'castredact';

let cast = parseCast(text);
cast = (await cut(cast, 10, 25)).cast;
cast = limitIdle(cast, 2);
const result = redact(cast, { words: ['Acme Corp'] });
if (result.remaining.length === 0) save(serializeCast(result.cast, 3));
```

## Work on castredact

```sh
npm ci
npm test
npm run dev         # the editor, on a local address
npm run build:site  # the static page, in site/
```

The tests compare screens cell by cell with a terminal that has no display (`@xterm/headless`). All secrets in the tests and the sample are made up.

## Similar tools

If you like to work in the terminal, look at [castcut](https://github.com/spencer-scw/castcut) by spencer-scw. It is an editor in Rust with Vim-style keys, search, markers, speed changes and cuts, for version 2 and 3 files. There are also several command line tools for trimming recordings.

castredact runs in the browser, and its main purpose is to find and remove secrets. It is a separate project and shares no code with these tools.

## Licence

MIT. Exported web pages contain [asciinema-player](https://github.com/asciinema/asciinema-player) (Apache License 2.0), and the editor uses [xterm.js](https://github.com/xtermjs/xterm.js) (MIT). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). castredact is not part of the asciinema project.
