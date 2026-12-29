# castredact

castredact finds passwords, tokens and other secrets in [asciinema](https://asciinema.org) terminal recordings and replaces them. It is also an editor: you can cut parts out, change the speed and shorten pauses. It runs in your browser, and there is a command line tool for scripts and CI.

It is for anyone who records a terminal session and wants to share it, in documentation, a bug report or a talk, without giving away something that was on screen by accident.

**[Open the editor](https://ragnar-lothbrok.github.io/castredact/)**. It starts with a sample recording. Your own files stay in the browser; nothing is uploaded.

![The castredact editor with the sample recording](docs/editor.jpg)

More to read: [overview](https://ragnar-lothbrok.github.io/castredact/docs/), [command line](https://ragnar-lothbrok.github.io/castredact/docs/cli.html), [file formats](https://ragnar-lothbrok.github.io/castredact/docs/format.html) and [library](https://ragnar-lothbrok.github.io/castredact/docs/api.html). The same pages are in [`docs/`](docs/).

## What it does

- Opens `.cast` files, version 2 and 3, and saves either version.
- Shows a preview and a timeline. You can cut a part out, keep only a part, change the speed of a part, shorten long pauses, and add, move, rename or remove markers. Every edit can be undone.
- Keeps the screen right after a cut. Text printed before a cut decides what the later screen looks like, so castredact puts a snapshot of the screen at the cut and checks it by playing both versions to the end.
- Finds likely secrets, even when they were typed one key at a time, split by colour codes or wrapped over two lines.
- Lets you hide text by hand: select it in the preview and it is replaced everywhere it appears.
- Lets you go through the findings one by one, with the screen before and after, and mark the ones that are not secrets.
- Keeps your words, the kinds to skip and the values that are not secrets in one settings file, which the editor and the command line tool both read.
- Saves a web page with the player inside, as one HTML file that works offline.
- Saves an animated SVG picture, for a README or a chat that cannot show a player.

## Please read this before you share a recording

castredact looks for known patterns, so it **can miss secrets**. It cannot know that `blue-horse-42` is your password unless you tell it or it is next to a word such as `password=`.

- Watch the recording yourself before you share it.
- Add your own words to the search: customer names, host names, user names.
- If a real key was shown in a recording, replace the key. Hiding it in the file does not help if someone has already seen it.

## Architecture and design

castredact has no server and no database. The editor is a set of static files, and everything it does with a recording happens inside the browser tab. The command line tool does the same work on your own computer.

### Architecture diagram

```mermaid
flowchart TB
  subgraph you["Your computer"]
    file["Recording file (.cast)"]
    settings["Settings file (castredact.json)"]
    subgraph tab["Browser tab: the editor"]
      page["Editor page"]
      preview["Preview (xterm.js)"]
      coreweb["Core library"]
      page --> preview
      page --> coreweb
    end
    subgraph shell["Terminal"]
      cli["Command line tool"]
      corecli["Core library"]
      cli --> corecli
    end
    result["Results: .cast, web page (.html), animated picture (.svg)"]
    file -->|"opened by you"| page
    settings -->|"opened by you"| page
    page -->|"saved by you"| result
    file --> cli
    settings --> cli
    cli --> result
  end
  subgraph outside["Outside the project"]
    pages["GitHub Pages: static files only"]
    actions["GitHub Actions: test, build, publish"]
  end
  pages -->|"page, scripts and styles, download only"| page
  actions -->|"publishes the site folder"| pages
```

No arrow leaves the browser tab or the terminal towards the network. GitHub Pages only hands out the files of the editor; the recording, the settings and the results stay on your computer. The page also carries a content security policy that only allows connections to the place the page itself came from.

| Part | What it does | Where the code is |
| --- | --- | --- |
| Core library | Reads and writes recordings, edits them, finds and replaces secrets, reads the settings file, and writes the web page and the animated picture. It has no user interface code | `src/core/` |
| Editor page | Preview, timeline, list of findings, review dialog and export dialog. It keeps the open recording and the undo steps in memory | `web/` |
| Preview | Draws the recording at a point in time with xterm.js | `web/preview.ts` |
| Command line tool | The commands `scrub`, `trim`, `html` and `svg`. Reads a file or standard input and writes a file or standard output | `src/cli.ts` |
| Documentation pages | Plain HTML and CSS, copied next to the editor when the site is built | `docs/`, `scripts/copy-docs.mjs` |
| Sample recording | A made-up recording that the editor opens at the start | `examples/`, `scripts/make-sample.mjs` |
| Site build | Vite builds `web/` into the `site/` folder and adds the content security policy | `vite.config.ts` |
| GitHub Actions | Runs the type check, the tests and the site build, tries the command line tool, and publishes `site/` to GitHub Pages | `.github/workflows/ci.yml` |

Inside the core, `format.ts` reads and writes, `edit.ts` and `cut.ts` change a recording, `screen.ts` is a terminal without a display (xterm.js headless), `scan.ts` finds and replaces secrets with the help of `parser.ts`, `grid.ts` and `patterns.ts`, `settings.ts` reads the settings file, and `html.ts` and `svg.ts` write the two other export types.

### Main flows

Removing secrets in the editor:

```mermaid
sequenceDiagram
  actor Person
  participant Editor as Editor page
  participant Core as Core library
  Person->>Editor: Open a .cast file
  Editor->>Core: parseCast(text)
  Core-->>Editor: Cast
  Editor->>Core: scan(cast, options)
  Core-->>Editor: Findings
  Editor-->>Person: List of possible secrets
  Person->>Editor: Replace the ticked ones
  Editor->>Core: redact(cast, options)
  Note over Core: scan, replace with same-width characters, scan again
  Core-->>Editor: New cast, removed, remaining
  Editor-->>Person: Result of the second scan
  Person->>Editor: Export
  Editor->>Core: serializeCast, then parseCast of that text
  Editor->>Core: verify(written, removed, options)
  Core-->>Editor: What is still there
  Editor-->>Person: Warning, or the file to save
```

Cutting a part out without changing the later screen:

```mermaid
sequenceDiagram
  participant Caller as Editor or command line
  participant Cut as cut()
  participant A as Screen of the original
  participant B as Screen of the edited copy
  Caller->>Cut: cut(cast, from, to, mode)
  Cut->>A: Play everything up to the end of the cut
  A-->>Cut: Snapshot of the screen
  Note over Cut: Put one event with the snapshot where the cut was
  Cut->>B: Play the edited events up to the cut
  loop Rest of the recording, in steps
    Cut->>A: Play the next events
    Cut->>B: Play the same events
    Cut->>Cut: Compare the two fingerprints
  end
  alt Screens are equal all the way
    Cut-->>Caller: method snapshot, exact true
  else They differ and the mode is auto
    Note over Cut: Keep the removed output and play it in an instant
    Cut-->>Caller: method replay, exact true
  else They differ and the mode is snapshot
    Cut-->>Caller: method snapshot, exact false
  end
```

Two simpler cases need no snapshot: a cut that runs to the end of the recording (method `trim`), and a cut whose removed part printed nothing (method `none`).

### Data model

There is no database. These are the structures the code works with.

```mermaid
classDiagram
  class Cast {
    CastVersion version
    CastHeader header
    CastEvent[] events
    string[] warnings
  }
  class CastHeader {
    number cols
    number rows
    string termType
    string termVersion
    Theme theme
    number timestamp
    number idleTimeLimit
    string command
    string title
    Record env
    string[] tags
    Record extra
  }
  class Theme {
    string fg
    string bg
    string palette
  }
  class CastEvent {
    number time
    string code
    unknown data
  }
  class History {
    past
    future
    current
    limit
    push(value, label)
    undo()
    redo()
  }
  class Finding {
    string id
    string kind
    string label
    string value
    boolean random
    Place[] places
    number firstTime
    number characters
    Map marks
  }
  class Pattern {
    string id
    string label
    RegExp regex
    boolean random
    accept(value, text, index)
  }
  class Settings {
    string[] words
    string[] skip
    string[] allow
    boolean random
  }
  class RedactResult {
    Cast cast
    Finding[] removed
    Finding[] kept
    Finding[] remaining
  }
  class CutResult {
    Cast cast
    string method
    boolean exact
  }
  Cast "1" *-- "1" CastHeader
  Cast "1" *-- "many" CastEvent
  CastHeader "1" o-- "0..1" Theme
  History "1" o-- "many" Cast : undo and redo steps
  Finding "many" ..> "1" Cast : marks point into
  Finding "many" ..> "1" Pattern : kind is the pattern id
  Settings ..> Pattern : skip names pattern ids
  RedactResult "1" o-- "1" Cast
  RedactResult "1" o-- "many" Finding
  CutResult "1" o-- "1" Cast
```

- **Cast** is one recording in one shape, whichever version the file used. Event times are seconds from the start. Header fields that castredact does not know are kept in `extra` and written back unchanged. An edit never changes a `Cast`; it returns a new one.
- **CastEvent** codes are `o` output, `i` input, `m` marker, `r` resize and `x` exit. Other codes are kept as they are.
- **Finding** is one possible secret. `marks` holds, for each text in the recording, the character positions to hide. Besides the patterns, a finding can have the kind `word`, `hidden-prompt`, `env` or `clipboard`.
- **Settings** is the content of `castredact.json`.

Where state is kept:

| State | Where | How long |
| --- | --- | --- |
| The open recording and up to 200 undo steps | Memory of the browser tab | Until the tab is closed or another file is opened |
| Findings and the list of what was already replaced | Memory of the browser tab | Until the tab is closed or another file is opened |
| Values marked as not a secret and the choices under "What to look for" | Memory of the browser tab | Until the tab is closed |
| Words, kinds to skip, allowed values, the random-text switch | The file `castredact.json`, only when you save it or write it yourself | As long as you keep the file |
| Anything in the command line tool | Memory of one run | Until the command ends |

The editor does not use localStorage, cookies or the address of the page to keep anything.

Files read and written:

| File | Read | Written | Notes |
| --- | --- | --- | --- |
| asciicast version 2 (`.cast`) | Yes | Yes | One JSON header line, then one JSON line per event with the time since the start |
| asciicast version 3 (`.cast`) | Yes | Yes | The same, with the time since the previous event, and comment lines that start with `#` |
| `castredact.json` | Yes | Yes, from the editor | A JSON object with `words`, `skip`, `allow` and `random` |
| Web page (`.html`) | No | Yes | The recording and asciinema-player in one file |
| Animated picture (`.svg`) | No | Yes | One picture per change of the screen, moved by a CSS animation |

### Design decisions

- **No server.** A recording can hold secrets, so it should not be sent anywhere. Static files are also free to host and easy to check.
- **One core for the editor and the command line.** Both give the same result, and the core can be tested without a browser.
- **Edits return a new recording.** Undo and redo are then a list of earlier values, and a failed edit cannot leave a recording half changed.
- **One shape in memory for both versions.** Every edit is written once, and converting is reading one version and writing the other.
- **Secrets are searched on a rebuilt screen, not in the raw text.** A typed token is stored as many small events with colour codes between them, so a search of the raw text would miss it.
- **Hidden characters keep their width.** Tables and boxes stay lined up, and no event has to be moved or removed.
- **The result is scanned again, and once more at export.** Undo can bring a secret back, and hiding one match can uncover another.
- **A cut is checked by playing both versions.** Output before a cut decides what the later screen looks like. If a snapshot does not give the same screens, the removed output is kept and played in an instant instead.
- **Nothing is remembered between visits.** The page promises that the recording stays with you, so settings live in a file that you save yourself.
- **Unknown entries in the settings file are an error.** A typing mistake cannot switch a check off without anyone noticing.

## Requirements

- The editor needs a current browser: Chrome, Edge, Firefox or Safari. There is nothing to install and no account.
- The command line tool and the library need Node.js 20 or later.

There is nothing to configure: no settings file, no environment variables and no server. The page makes no requests to other sites, and it has a security policy that tells the browser to block them.

## Quick start

To use castredact you only need the page linked at the top. To run it on your own computer, see [Run it locally](#run-it-locally).

In the browser: open the page, choose **Open file** or drop a `.cast` file on it, edit, then **Export**.

| Key | Action |
| --- | --- |
| Space | Play or pause |
| Left, Right | Move half a second (with Shift: 5 seconds) |
| I, O | Start or end the selection here |
| Delete | Cut the selection |
| M | Add a marker |
| Ctrl/Cmd + Z, Shift + Ctrl/Cmd + Z | Undo, redo |

### On the command line

You need Node.js 20 or later. castredact is not on npm, so `npx` fetches it from this repository. The first run takes a little longer, because it is built on your computer.

To try it, get the sample recording:

```sh
curl -L -o demo.cast https://raw.githubusercontent.com/ragnar-lothbrok/castredact/main/examples/deploy-demo.cast
```

```sh
# Replace secrets, and also the name "Acme Corp"
npx --yes github:ragnar-lothbrok/castredact scrub demo.cast -o clean.cast --word "Acme Corp"

# Only report. Exits with 1 if something is found, which is handy in CI
npx --yes github:ragnar-lothbrok/castredact scrub demo.cast --check

# Remove 10s to 25s, play 30s to 45s four times faster, and shorten pauses to 1.5s
npx --yes github:ragnar-lothbrok/castredact trim demo.cast -o short.cast --cut 10-25 --speed 30-45=4 --idle 1.5

# Convert to version 2, or make a web page
npx --yes github:ragnar-lothbrok/castredact trim demo.cast -o v2.cast --format 2
npx --yes github:ragnar-lothbrok/castredact html clean.cast -o demo.html

# Make an animated picture
npx --yes github:ragnar-lothbrok/castredact svg clean.cast -o demo.svg
```

`npm install --global` does not work with the address of this repository, because npm then leaves out the compiler that builds castredact. If you use it often, clone the repository, run `npm ci`, and call `node dist/cli.js` instead of the `npx` part.

| Command | Option | What it does |
| --- | --- | --- |
| all | `-o`, `--output <file>` | Where to write the result. Without it, the result goes to standard output |
| all | `-f`, `--format <2\|3>` | asciicast version to write. The default is the version of the input. It has no effect with `html` or `--check` |
| all | `-h`, `--help` and `--version` | Show the help or the version |
| `trim` | `--start <time>`, `--end <time>` | Remove everything before or after this time |
| `trim` | `--cut <from-to>` | Remove a part. Can be repeated |
| `trim` | `--speed <from-to=n>` | Play a part `n` times faster. Can be repeated |
| `trim` | `--idle <seconds>` | Shorten longer pauses to this |
| `trim` | `--mode <mode>` | What to do with the output inside a cut. `snapshot` replaces it with a picture of the screen, `replay` keeps it and plays it in an instant, and `auto` (the default) uses a snapshot unless the screen would look different |
| `scrub` | `-w`, `--word <text>` | Also remove this word or phrase. Can be repeated |
| `scrub` | `--skip <kind>` | Leave out a kind of secret, such as `email`. Can be repeated |
| `scrub` | `--kinds` | List the kinds that `--skip` accepts. Needs no file |
| `scrub` | `--mask <char>` | Character to write instead: `*` (the default), `•`, `█` or `░` |
| `scrub` | `--drop-input` | Remove everything that was typed (input events) |
| `scrub` | `--check` | Only report, and write nothing |
| `scrub` | `--allow <text>` | A value that is not a secret. It is not reported and not replaced. Can be repeated |
| `scrub` | `--random` | Also flag long random-looking text that matches no known format. Finds more, and more that is harmless |
| `scrub` | `--settings <file>` | Read words, kinds to skip and allowed values from this file. Without it, `castredact.json` in the current folder is used when there is one |
| `scrub` | `--no-settings` | Do not read `castredact.json` |
| `svg` | `--fps <number>` | Most pictures per second, from 0.5 to 30. The default is 10. Lower gives a smaller file |

All times are in seconds of the original recording, also when you combine several options. Use `-` as the file name to read from standard input.

| Exit code | Meaning |
| --- | --- |
| 0 | Done, or `--check` found nothing |
| 1 | `--check` found something, or a second scan of the scrubbed result still did. In the second case the file is written, so check it before you use it |
| 2 | The options or the recording could not be used |

In reports, only the first four characters of a long value are shown.

### The settings file

Put a file named `castredact.json` in the folder where you run castredact, and `scrub` uses it. The editor opens and saves the same file with **Open settings** and **Save settings**. Every entry can be left out.

```json
{
  "words": ["Acme Corp", "db-internal-7"],
  "skip": ["email"],
  "allow": ["public-demo-value"],
  "random": false
}
```

- `words`: extra words or phrases to replace.
- `skip`: kinds of secret to leave alone. `castredact --kinds` lists them.
- `allow`: values that were checked and are not secrets. A value is only left alone when it matches a finding exactly.
- `random`: `true` to also flag long random-looking text.

Options on the command line are added to the file. An entry that castredact does not know stops it with exit code 2, so a typing mistake cannot switch a check off without anyone noticing. Do not put real secrets in `words`: to hide one secret in one recording, use **Hide selected text** in the editor or `--word` on the command line.

### Animated picture

`castredact svg` and the **Animated picture** choice in the Export dialog write one SVG file that plays by itself and loops. It needs no script, so it works in a README. Changes that come faster than the rate are joined into one picture, and a long recording gets a lower rate so the file stays small. The cursor is not drawn, there is no pause button, and the text uses the reader's own monospace font, so it can look a little different from the terminal.

## Run it locally

You need [Node.js](https://nodejs.org) 20 or later (it comes with npm) and git. There is no database, no account and nothing to configure.

1. Get the code.

   ```sh
   git clone https://github.com/ragnar-lothbrok/castredact.git
   cd castredact
   ```

2. Install what it needs. This also builds the command line tool into `dist/`.

   ```sh
   npm ci
   ```

3. Start the editor.

   ```sh
   npm run dev
   ```

   It prints a line such as `Local: http://localhost:5173/`. Open that address. If the port is in use, another one is chosen, so use the address that is printed. You should see the editor with the sample recording `deploy-demo.cast` loaded and "Found 4 possible secrets." in the Secrets panel. There is no sign-in.

4. Try the command line tool, in a second terminal in the same folder.

   ```sh
   node dist/cli.js scrub examples/deploy-demo.cast --check
   ```

   It prints `Found 4:` and a list of what it found in the sample.

5. Run the tests.

   ```sh
   npm test
   ```

   The last lines say how many tests passed. None should fail.

To stop the editor, press Ctrl+C in the terminal where `npm run dev` is running. Nothing else keeps running.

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
- There is no GIF or video export. The animated SVG picture is the nearest thing.
- Long random-looking text is only flagged when you ask for it, and it still misses keys that are short or have no capital letters or digits.

## Use it as a library

The core has no user interface code and works in Node.js and in browsers.

```sh
npm install github:ragnar-lothbrok/castredact
```

```js
// example.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { cut, limitIdle, parseCast, redact, serializeCast } from 'castredact';

let cast = parseCast(readFileSync('demo.cast', 'utf8'));
cast = (await cut(cast, 10, 25)).cast;
cast = limitIdle(cast, 2);
const result = redact(cast, { words: ['Acme Corp'] });
if (result.remaining.length === 0) writeFileSync('clean.cast', serializeCast(result.cast, 3));
```

## Work on castredact

Set it up as in [Run it locally](#run-it-locally). These are all the commands:

```sh
npm test            # all tests
npm run typecheck   # TypeScript, without writing files
npm run dev         # the editor, on a local address
npm run build       # the library and command line tool, in dist/
npm run build:site  # the static page and the documentation, in site/
npm run sample      # write the sample recording again
```

| Folder | What is in it |
| --- | --- |
| `src/core/` | The library: formats, edits, cuts and the secret finder. No user interface code |
| `src/cli.ts` | The command line tool |
| `web/` | The editor page |
| `test/` | Tests for the core and the command line tool |
| `docs/` | The documentation pages, plain HTML |
| `examples/` | A made-up sample recording, written by `scripts/make-sample.mjs` |

The tests compare screens cell by cell with a terminal that has no display (`@xterm/headless`). All secrets in the tests and the sample are made up, and so is everything else in the sample: the shop, the host names and the keys.

Changes are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) says how to set up, what the tests cover and what a change needs.

## Decisions made for the owner to confirm

These were chosen on the cautious side and are easy to change.

| Decision | What was chosen | Why | Where to change it |
| --- | --- | --- | --- |
| Is long random-looking text flagged by default? | No. It is on with `--random`, `"random": true` or a tick in the editor | It also matches build ids and other harmless values, and a `--check` in CI that fails for those gets switched off | `OPTIONAL_KINDS` in `src/core/patterns.ts` |
| Animated SVG or GIF first? | SVG. GIF is not built | SVG needs no new library, stays sharp and is small. GIF needs an image encoder and fonts drawn to pixels | `src/core/svg.ts` |
| Name and format of the settings file | `castredact.json`, plain JSON with `words`, `skip`, `allow` and `random` | JSON needs no new library and the browser can read and write it | `src/core/settings.ts` |
| Is `castredact.json` used without being asked for? | Yes, when it is in the current folder. A line on standard error says so, and `--no-settings` turns it off | A team gets the same result in CI and on every computer without extra options | `src/cli.ts` |
| Where does the editor remember values marked "not a secret"? | Only in the open page, until you save the settings file yourself | The editor stores nothing in the browser today, and that promise is kept | `web/main.ts` |
| Does text hidden by hand go into the word list? | No | Otherwise a real secret would be written into a settings file that gets shared | `hideSelection` in `web/main.ts` |
| Default rate of the animated picture | 10 pictures a second, 1,200 pictures at most, 2 seconds on the last one before it starts again | Smooth enough for typing, and the sample stays under 100 kB | `src/core/svg.ts` |

## Similar tools

If you like to work in the terminal, look at [castcut](https://github.com/spencer-scw/castcut) by spencer-scw. It is an editor in Rust with Vim-style keys, search, markers, speed changes and cuts, for version 2 and 3 files. There are also several command line tools for trimming recordings.

castredact runs in the browser, and its main purpose is to find and remove secrets. It is a separate project and shares no code with these tools.

## Licence

MIT. Exported web pages contain [asciinema-player](https://github.com/asciinema/asciinema-player) (Apache License 2.0), and the editor uses [xterm.js](https://github.com/xtermjs/xterm.js) (MIT). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). castredact is not part of the asciinema project.
