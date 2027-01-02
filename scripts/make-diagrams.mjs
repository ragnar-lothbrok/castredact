// Writes docs/diagrams: each diagram once as .drawio, to edit in draw.io, and once as .svg, for the README.
// Both come from the same description below, so they always show the same thing.
// "node scripts/make-diagrams.mjs --check" writes nothing and fails when the files are out of date.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const INK = '#1f2937';
const LOOK = {
  blue: ['#dbeafe', '#3b82f6'], green: ['#dcfce7', '#16a34a'], yellow: ['#fef3c7', '#d97706'],
  purple: ['#ede9fe', '#7c3aed'], grey: ['#f3f4f6', '#6b7280'], group: ['none', '#9ca3af'],
};
const SIDE = { l: (at) => [0, at], r: (at) => [1, at], t: (at) => [at, 0], b: (at) => [at, 1] };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

class Diagram {
  constructor(name, title, width, height) {
    Object.assign(this, { name, title, width, height, boxes: new Map(), links: [], labels: [] });
  }
  /** kind: a colour, "group", "table" with fields, or "diamond". */
  box(id, look, x, y, w, h, lines, more = {}) {
    this.boxes.set(id, { id, look, x, y, w, h, lines: [lines].flat(), ...more });
    return this;
  }
  table(id, look, x, y, w, fields) {
    return this.box(id, look, x, y, w, 36 + fields.length * 18, id, { fields });
  }
  /** Ends are "box.side" or "box.side.place", such as "page.l.0.3", or a point. */
  link(from, to, label, { via = [], dashed = false, at, arrow = true } = {}) {
    const end = (e) => {
      if (Array.isArray(e)) return { point: e };
      const [, id, side, place = '0.5'] = /^(.+?)\.([lrtb])(?:\.([\d.]+))?$/.exec(e);
      const b = this.boxes.get(id);
      const [fx, fy] = SIDE[side](Number(place));
      return { id, fx, fy, point: [b.x + b.w * fx, b.y + b.h * fy] };
    };
    const [a, b] = [end(from), end(to)];
    this.links.push({ a, b, via, dashed, arrow });
    if (label) {
      const points = [a.point, ...via, b.point];
      const middle = points.slice(1).map((p, i) => ({ p, q: points[i], length: Math.hypot(p[0] - points[i][0], p[1] - points[i][1]) })).sort((m, n) => n.length - m.length)[0];
      this.label(label, ...(at ?? [(middle.p[0] + middle.q[0]) / 2, (middle.p[1] + middle.q[1]) / 2 - 9]));
    }
    return this;
  }
  label(text, x, y, more = {}) {
    this.labels.push({ text, x, y, w: text.length * 5.7 + 8, ...more });
    return this;
  }

  drawio() {
    const cells = [];
    let n = 2;
    const cell = (attributes, geometry) => cells.push(`        <mxCell ${attributes} parent="1">\n          ${geometry}\n        </mxCell>`);
    const geometry = (x, y, w, h) => `<mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry"/>`;
    const html = (lines) => esc(lines.join('<br>'));
    for (const b of this.boxes.values()) {
      const [fill, line] = LOOK[b.look];
      const base = `html=1;whiteSpace=wrap;fillColor=${fill};strokeColor=${line};fontColor=${INK};fontSize=13;`;
      let style = `rounded=1;arcSize=8;${base}`;
      let text = html(b.lines.map((l, i) => (i ? l : `<b>${l}</b>`)));
      if (b.look === 'group') style = `rounded=1;arcSize=3;dashed=1;align=left;verticalAlign=top;spacingLeft=8;spacingTop=3;${base}`;
      if (b.shape === 'diamond') {
        style = `rhombus;${base}`;
        text = html(b.lines);
      }
      if (b.fields) {
        style = `rounded=0;align=left;verticalAlign=top;spacingLeft=6;spacingTop=3;${base}`;
        text = html([`<b>${b.lines[0]}</b>`, ...b.fields]);
      }
      cell(`id="${esc(b.id)}" value="${text}" style="${style}" vertex="1"`, geometry(b.x, b.y, b.w, b.h));
    }
    for (const l of this.links) {
      const ends = [
        l.a.id && `exitX=${l.a.fx};exitY=${l.a.fy};exitDx=0;exitDy=0;`,
        l.b.id && `entryX=${l.b.fx};entryY=${l.b.fy};entryDx=0;entryDy=0;`,
      ].filter(Boolean).join('');
      const join = `${l.a.id ? ` source="${esc(l.a.id)}"` : ''}${l.b.id ? ` target="${esc(l.b.id)}"` : ''}`;
      const point = ([x, y], as) => `<mxPoint x="${x}" y="${y}"${as ? ` as="${as}"` : ''}/>`;
      const via = l.via.length ? `<Array as="points">${l.via.map((p) => point(p)).join('')}</Array>` : '';
      cell(
        `id="link-${n++}" style="edgeStyle=none;rounded=0;html=1;endArrow=${l.arrow ? 'block' : 'none'};endFill=1;strokeColor=#4b5563;${l.dashed ? 'dashed=1;' : ''}${ends}" edge="1"${join}`,
        `<mxGeometry relative="1" as="geometry">${point(l.a.point, 'sourcePoint')}${point(l.b.point, 'targetPoint')}${via}</mxGeometry>`,
      );
    }
    for (const t of this.labels)
      cell(`id="label-${n++}" value="${html([t.text])}" style="text;html=1;align=center;verticalAlign=middle;fontSize=12;fontColor=${INK};${t.bold ? 'fontStyle=1;' : ''}${t.plain ? '' : 'labelBackgroundColor=#ffffff;'}" vertex="1"`, geometry(t.x - t.w / 2, t.y - 9, t.w, 18));
    return `<mxfile host="app.diagrams.net">
  <diagram id="${this.name}" name="${esc(this.title)}">
    <mxGraphModel dx="1000" dy="700" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${this.width}" pageHeight="${this.height}" background="#ffffff" math="0" shadow="0">
      <root>
        <mxCell id="0"/>
        <mxCell id="1" parent="0"/>
${cells.join('\n')}
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>
`;
  }

  svg() {
    const text = (s, x, y, more = '') => `<text x="${x}" y="${y}"${more}>${esc(s)}</text>`;
    const middle = ' text-anchor="middle"';
    const out = [];
    for (const b of this.boxes.values()) {
      const [fill, line] = LOOK[b.look];
      const [cx, cy] = [b.x + b.w / 2, b.y + b.h / 2];
      if (b.shape === 'diamond') out.push(`<path d="M${cx} ${b.y}L${b.x + b.w} ${cy}L${cx} ${b.y + b.h}L${b.x} ${cy}Z" fill="${fill}" stroke="${line}"/>`);
      else out.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${b.fields ? 0 : 6}" fill="${fill}" stroke="${line}"${b.look === 'group' ? ' stroke-dasharray="5 4"' : ''}/>`);
      if (b.look === 'group') out.push(text(b.lines[0], b.x + 10, b.y + 18, ' font-weight="bold"'));
      else if (b.fields) {
        out.push(text(b.lines[0], b.x + 8, b.y + 19, ' font-weight="bold"'), `<path d="M${b.x} ${b.y + 27}H${b.x + b.w}" stroke="${line}"/>`);
        b.fields.forEach((f, i) => out.push(text(f, b.x + 8, b.y + 43 + i * 18)));
      } else b.lines.forEach((l, i) => out.push(text(l, cx, cy + 4.5 + (i - (b.lines.length - 1) / 2) * 17, middle + (i || b.shape ? '' : ' font-weight="bold"'))));
    }
    for (const l of this.links)
      out.push(`<path d="M${[l.a.point, ...l.via, l.b.point].map((p) => p.join(' ')).join('L')}" fill="none" stroke="#4b5563"${l.dashed ? ' stroke-dasharray="5 4"' : ''}${l.arrow ? ' marker-end="url(#arrow)"' : ''}/>`);
    for (const t of this.labels) {
      if (!t.plain) out.push(`<rect x="${t.x - t.w / 2}" y="${t.y - 8}" width="${t.w}" height="16" fill="#ffffff"/>`);
      out.push(text(t.text, t.x, t.y + 4, `${middle} font-size="12"${t.bold ? ' font-weight="bold"' : ''}`));
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.width} ${this.height}" width="${this.width}" height="${this.height}" role="img" font-family="Helvetica, Arial, sans-serif" font-size="13" fill="${INK}">
<title>${esc(this.title)}</title>
<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 1L10 5L0 9Z" fill="#4b5563"/></marker></defs>
<rect width="100%" height="100%" fill="#ffffff"/>
${out.join('\n')}
</svg>
`;
  }
}

// The parts ---------------------------------------------------------------

const architecture = new Diagram('architecture', 'The parts of castredact', 1000, 570)
  .box('outside', 'group', 20, 15, 960, 95, 'Outside your computer')
  .box('pages', 'grey', 255, 45, 300, 50, ['GitHub Pages', 'static files only'])
  .box('actions', 'grey', 680, 45, 270, 50, ['GitHub Actions', 'test, build, publish'])
  .link('actions.l', 'pages.r', 'site folder')
  .box('computer', 'group', 20, 155, 960, 400, 'Your computer: the recording never leaves it')
  .box('recording', 'yellow', 45, 225, 180, 60, ['Recording', '.cast file'])
  .box('settings', 'yellow', 45, 440, 180, 60, ['Settings file', 'castredact.json'])
  .box('tab', 'group', 300, 195, 400, 185, 'Browser tab')
  .box('page', 'blue', 320, 228, 170, 60, ['Editor page', 'web/'])
  .box('preview', 'blue', 320, 325, 170, 42, ['Preview (xterm.js)'])
  .box('core1', 'purple', 540, 228, 140, 60, ['Core library', 'src/core/'])
  .box('terminal', 'group', 300, 410, 400, 120, 'Terminal')
  .box('cli', 'blue', 320, 445, 170, 60, ['Command line tool', 'src/cli.ts'])
  .box('core2', 'purple', 540, 445, 140, 60, ['Core library', 'the same code'])
  .box('results', 'green', 775, 265, 180, 200, ['Results', '.cast', 'web page (.html)', 'picture (.svg)', 'picture (.gif), editor only'])
  .link('pages.b', 'page.t', 'page and scripts, download only', { at: [405, 135] })
  .link('recording.r.0.3', 'page.l.0.25')
  .link('recording.r.0.8', 'cli.l.0.25', undefined, { via: [[275, 273], [275, 460]] })
  .link('settings.r.0.2', 'page.l.0.75', undefined, { via: [[255, 452], [255, 273]] })
  .link('settings.r.0.7', 'cli.l.0.62')
  .link('page.b', 'preview.t').link('page.r', 'core1.l').link('cli.r', 'core2.l')
  .link('tab.r', 'results.l.0.1125', 'you save', { at: [738, 276] })
  .link('terminal.r.0.3', 'results.l.0.905');

// Removing secrets ---------------------------------------------------------

const PEOPLE = { you: 130, page: 480, core: 850 };
const secrets = new Diagram('removing-secrets', 'Removing secrets in the editor', 980, 700)
  .box('you', 'yellow', 50, 15, 160, 40, ['You']).box('page', 'blue', 400, 15, 160, 40, ['Editor page']).box('core', 'purple', 770, 15, 160, 40, ['Core library']);
{
  const steps = [
    ['you', 'page', 'Open a .cast file'],
    ['page', 'core', 'parseCast(text), then scan(cast, options)'],
    ['core', 'page', 'The recording and a list of findings', true],
    ['page', 'you', 'The possible secrets', true],
    ['you', 'page', 'Replace the ticked ones, or review them one by one'],
    ['page', 'core', 'redact(cast, options)'],
    ['core', 'core', 'Find, replace, scan again'],
    ['core', 'page', 'New recording, removed, remaining', true],
    ['page', 'you', 'What the second scan says', true],
    ['you', 'page', 'Export'],
    ['page', 'core', 'serializeCast(cast, version), then parseCast of that text'],
    ['page', 'core', 'verify(written, removed, options)'],
    ['core', 'page', 'What is still in the file', true],
    ['page', 'you', 'What the last scan found, if anything', true],
    ['page', 'you', 'The saved file', false],
  ];
  const bottom = 95 + steps.length * 40;
  for (const id of Object.keys(PEOPLE)) secrets.link(`${id}.b`, [PEOPLE[id], bottom], undefined, { dashed: true, arrow: false });
  steps.forEach(([from, to, text, dashed], i) => {
    const y = 95 + i * 40;
    if (from === to) secrets.box('work', 'green', PEOPLE[to] - 95, y - 16, 190, 30, [text], { plain: true });
    else secrets.link([PEOPLE[from], y], [PEOPLE[to], y], text, { dashed });
  });
}

// Cutting --------------------------------------------------------------------

const cutting = new Diagram('cutting', 'What happens at a cut', 860, 780)
  .box('start', 'blue', 130, 15, 260, 44, ['cut(cast, from, to, mode)'])
  .box('q1', 'yellow', 110, 90, 300, 84, ['Does the cut run to the', 'end of the recording?'], { shape: 'diamond' })
  .box('q2', 'yellow', 110, 205, 300, 84, ['Did the removed part', 'print anything?'], { shape: 'diamond' })
  .box('q3', 'yellow', 110, 320, 300, 84, ['Is the mode replay?'], { shape: 'diamond' })
  .box('snap', 'blue', 110, 435, 300, 62, ['Take a picture of the screen', 'at the end of the cut, and put it', 'in place of the removed output'])
  .box('play', 'blue', 110, 528, 300, 62, ['Play both versions to the end', 'and compare the screens', 'about 100 times along the way'])
  .box('q4', 'yellow', 110, 621, 300, 84, ['Were all screens equal?'], { shape: 'diamond' })
  .box('trim', 'green', 530, 107, 300, 50, ['trim', 'nothing has to be kept'])
  .box('none', 'green', 530, 222, 300, 50, ['none', 'the gap is closed'])
  .box('replay', 'grey', 530, 325, 300, 74, ['replay', 'the removed output stays in the', 'file and plays in an instant'])
  .box('inexact', 'grey', 530, 560, 300, 62, ['snapshot, not exact', 'only when you ask for this mode'])
  .box('good', 'green', 530, 705, 300, 50, ['snapshot, exact', 'the removed output is gone'])
  .link('start.b', 'q1.t')
  .link('q1.r', 'trim.l', 'yes').link('q1.b', 'q2.t', 'no', { at: [278, 189] })
  .link('q2.r', 'none.l', 'no').link('q2.b', 'q3.t', 'yes', { at: [280, 304] })
  .link('q3.r', 'replay.l', 'yes').link('q3.b', 'snap.t', 'no', { at: [278, 419] })
  .link('snap.b', 'play.t').link('play.b', 'q4.t')
  .link('q4.b', 'good.l', 'yes', { via: [[260, 730]], at: [390, 721] })
  .link('q4.r.0.5', 'inexact.l', undefined, { via: [[480, 663], [480, 591]] })
  .link('q4.r.0.5', 'replay.l.0.8', 'no', { via: [[480, 663], [480, 384.2]], at: [445, 654] })
  .label('mode auto', 480, 480).label('mode snapshot', 480, 625);

// Data model ---------------------------------------------------------------

const model = new Diagram('data-model', 'The structures castredact works with', 1180, 650)
  .table('History', 'grey', 20, 20, 220, ['past', 'future', 'current', 'limit', 'push(value, label)', 'undo()', 'redo()'])
  .table('Cast', 'blue', 20, 260, 220, ['version: 2 or 3', 'header: CastHeader', 'events: CastEvent[]', 'warnings: string[]'])
  .table('CastEvent', 'blue', 20, 450, 220, ['time: number', 'code: string', 'data: unknown'])
  .table('CutResult', 'green', 340, 20, 220, ['cast: Cast', 'method: string', 'exact: boolean'])
  .table('CastHeader', 'blue', 340, 210, 220, ['cols: number', 'rows: number', 'termType?: string', 'termVersion?: string', 'theme?: Theme', 'timestamp?: number', 'idleTimeLimit?: number', 'command?: string', 'title?: string', 'env?: Record', 'tags?: string[]', 'extra: Record'])
  .table('Theme', 'blue', 340, 520, 220, ['fg: string', 'bg: string', 'palette: string'])
  .table('RedactResult', 'green', 650, 20, 220, ['cast: Cast', 'removed: Finding[]', 'kept: Finding[]', 'remaining: Finding[]'])
  .table('Finding', 'yellow', 650, 210, 220, ['id: string', 'kind: string', 'label: string', 'value: string', 'random: boolean', 'places: Place[]', 'firstTime?: number', 'characters: number', 'marks: Map'])
  .table('Pattern', 'yellow', 940, 210, 220, ['id: string', 'label: string', 'regex: RegExp', 'random: boolean', 'accept?(value, text, index)'])
  .table('Settings', 'purple', 940, 420, 220, ['words: string[]', 'skip: string[]', 'allow: string[]', 'random: boolean'])
  .link('History.b', 'Cast.t', 'one per undo step')
  .link('Cast.b', 'CastEvent.t', 'many')
  .link('Cast.r.0.7', 'CastHeader.l.0.4984', 'one', { at: [315, 326] })
  .link('CastHeader.b', 'Theme.t', '0 or 1')
  .link('CutResult.l', 'Cast.r.0.15', undefined, { via: [[270, 65], [270, 276.2]] })
  .link('RedactResult.l.0.8', 'Cast.r.0.35', undefined, { via: [[605, 106.4], [605, 160], [290, 160], [290, 297.8]] })
  .link('RedactResult.b', 'Finding.t', 'many')
  .link('Finding.b', 'Cast.r.0.9', 'marks: which characters of the recording to hide', { via: [[760, 630], [280, 630], [280, 357.2]], dashed: true, at: [660, 630] })
  .link('Finding.r.0.25', 'Pattern.l.0.393', 'kind', { dashed: true })
  .link('Settings.t', 'Pattern.b', 'skip: pattern ids', { dashed: true });

// Writing --------------------------------------------------------------------

const folder = fileURLToPath(new URL('../docs/diagrams/', import.meta.url));
const check = process.argv.includes('--check');
mkdirSync(folder, { recursive: true });
for (const d of [architecture, secrets, cutting, model])
  for (const [end, text] of [['drawio', d.drawio()], ['svg', d.svg()]]) {
    const path = `${folder}${d.name}.${end}`;
    if (!check) writeFileSync(path, text);
    else if (readFileSync(path, 'utf8') !== text) {
      console.error(`docs/diagrams/${d.name}.${end} is out of date. Run: npm run diagrams`);
      process.exitCode = 1;
    }
  }
