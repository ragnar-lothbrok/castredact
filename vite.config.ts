import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// The page has no reason to talk to any server, so the browser is told to block it.
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'";

export default defineConfig({
  root: 'web',
  base: './',
  build: { outDir: '../site', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 900 },
  resolve: {
    alias: {
      '@xterm/headless': fileURLToPath(new URL('./node_modules/@xterm/headless/lib-headless/xterm-headless.mjs', import.meta.url)),
    },
  },
  server: { fs: { allow: ['..'] } },
  plugins: [
    {
      name: 'content-security-policy',
      apply: 'build',
      transformIndexHtml: (html) => html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${csp}">`),
    },
  ],
});
