# Contributing to castredact

Thanks for wanting to help. Bug reports, new secret patterns, fixes and documentation are all welcome. castredact is open source under the MIT licence, and what you contribute is published under the same licence.

## Report a problem

Open an issue on GitHub. For a recording that is read, cut or scrubbed wrongly, the most useful thing is a small `.cast` file that shows it.

**Never attach a real recording that contains a secret, and never paste a real token, password or key into an issue.** Write a few lines by hand, or change the secret to a made-up one of the same shape first.

If you find a way in which castredact leaks a secret that it reported as removed, say so in the title. That is the most serious kind of bug here.

## What you need

- Node.js 22.12 or later, with npm. The test runner needs it; the finished tool also runs on Node.js 20
- git

## Set up

```sh
git clone https://github.com/ragnar-lothbrok/castredact.git
cd castredact
npm ci
```

## Check your work

```sh
npm run typecheck   # TypeScript
npm test            # all tests
npm run build:site  # the page and the documentation still build
```

All three run in CI on every pull request. There is no linter. To run one test file, or the tests whose names match some words:

```sh
npx vitest run test/redact.test.ts
npx vitest run -t "wrapped"
```

To try the editor, run `npm run dev` and open the address it prints. To try the command line tool, run `npm run build` and then `node dist/cli.js`.

| Test file | What it covers |
| --- | --- |
| `test/format.test.ts` | Reading and writing version 2 and 3, and converting between them |
| `test/edit.test.ts` | Pauses, speed, markers, undo, and cuts compared cell by cell in a terminal without a display |
| `test/redact.test.ts` | The secret finder: each pattern, secrets in pieces, other places, and text that must not match |
| `test/cli.test.ts` | The command line tool, run as a program |
| `test/settings.test.ts` | The settings file, allowed values, random-looking text and text selected by hand |
| `test/svg.test.ts`, `test/gif.test.ts` | The animated pictures. GIF files are read back by a small decoder in the test |
| `test/editor.test.ts` | The editor page: opening, editing, keys, secrets, review, settings and export |
| `test/preview.test.ts` | The preview shows the right screen at each time |
| `test/docs.test.ts` | The documentation lists every option and every exported name, loads nothing from other sites, and the diagrams match the code |

The editor tests run the real page without a browser, and only the drawing of the terminal is replaced. They cannot see what it looks like. If you change the page, also try it by hand at a desktop and a phone width, and look at the browser console.

## Where things are

| Folder | What is in it |
| --- | --- |
| `src/core/` | The library. `format.ts` reads and writes, `edit.ts` and `cut.ts` change a recording, `settings.ts` reads the settings file, `svg.ts` and `gif.ts` draw the animated pictures from the screens that `frames.ts` collects, `scan.ts` finds and replaces secrets with the help of `grid.ts` (a small terminal model) and `patterns.ts` (the list of patterns) |
| `src/cli.ts` | The command line tool |
| `web/` | The editor page |
| `docs/` | The documentation pages: plain HTML and CSS, no build step |
| `test/` | The tests |

## Conventions

- **The core has no user interface code** and does not touch files or the network. It must work in Node.js and in a browser.
- **Edits return a new recording.** No function changes the `Cast` it is given. Undo depends on this.
- **TypeScript in strict mode**, two spaces, single quotes, semicolons. Follow the code around your change.
- **Comments say why**, not what.
- **Text for users is plain English**: short sentences, no jargon, no promises the tool cannot keep. Never say or suggest that a recording is safe. castredact can miss secrets, and the page, the README and the command line tool all say so.
- **No new dependencies** without a good reason. The page must keep working without any request to another site.
- **Keep the documentation in step.** A new command line option goes in the help text, the README and `docs/cli.html`. A new exported name goes in `docs/api.html`. A test fails if one is missing.
- **Commit messages** are one plain sentence that says what changed, starting with a capital letter and with no full stop, for example `Do not report the line after a password prompt`.

## Add or change a secret pattern

Patterns are in `src/core/patterns.ts`.

1. Add the pattern with an `id` and a `label`. Set `random` to true only for values that are random enough to hunt for in pieces.
2. Add a sample to the tests in `test/redact.test.ts`. **Build it from pieces**, as the other samples are, so that no complete token is in the repository and secret scanners stay quiet.
3. Add text that looks similar but must not match to the "leaves ordinary text alone" test.
4. Add the kind to the table in `docs/cli.html` and to the list in the README.

A pattern that matches too much is a real cost: people stop reading a list that is full of false matches.

## Sample data

Use made-up data only, everywhere: tests, examples, documentation, issues and screenshots.

- No real names, email addresses, host names or customer names. Use `example.com` and invented names.
- No real secrets, keys or tokens, not even expired ones.
- No `.env` files and no recordings of a real session. The sample recording is written by `scripts/make-sample.mjs`; change the script and run `npm run sample`.

## Propose a change

1. For anything large, open an issue first, so nobody does work that will not be merged.
2. Make a branch from `main`.
3. Make the change, with tests. A fix needs a test that fails without it.
4. Run the three checks above.
5. Open a pull request that says what changes for the user and how you tested it.

A reviewer looks at these things:

- The tests pass, and the new ones would fail without the change.
- No test was weakened to make it pass.
- A change to the secret finder does not report more ordinary text, and does not leave a secret that was found before.
- A change to cutting keeps the screen the same. The tests compare it.
- The documentation and the help text match the code.
- Only made-up data was added.
