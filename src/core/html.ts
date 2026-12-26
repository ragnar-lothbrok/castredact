import { serializeCast } from './format.js';
import type { Cast } from './types.js';

export interface PlayerAssets {
  /** The contents of asciinema-player.min.js, its CSS and its licence file. */
  js: string;
  css: string;
  license: string;
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** One HTML file that plays the recording without loading anything from the network. */
export function toHtml(cast: Cast, assets: PlayerAssets): string {
  const title = escapeHtml(cast.header.title || 'Terminal recording');
  const data = JSON.stringify(serializeCast(cast)).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, '');
  const js = assets.js.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<!--
This file includes asciinema-player, copyright Marcin Kulik and contributors.
https://github.com/asciinema/asciinema-player
${assets.license.replace(/--+>?/g, '-').trim()}
-->
<style>
${assets.css.replace(/<\/(style)/gi, '<\\/$1')}
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #16181d; }
#player { width: min(100vw, 1100px); }
</style>
</head>
<body>
<div id="player"></div>
<script>
${js}
</script>
<script>
AsciinemaPlayer.create({ data: ${data} }, document.getElementById('player'), { fit: 'width' });
</script>
</body>
</html>
`;
}
