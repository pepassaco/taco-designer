// Bundles web/ into dist/. `node build.mjs --serve` also serves it on http://localhost:8080.
import esbuild from 'esbuild';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist');
for (const f of ['index.html', 'style.css', 'icon.svg', 'fonts']) fs.cpSync('web/' + f, 'dist/' + f, { recursive: true });
fs.copyFileSync('LICENSE', 'dist/LICENSE.txt');
await esbuild.build({
  entryPoints: { main: 'web/src/main.js', 'fit-worker': 'web/src/fit-worker.js' },
  bundle: true, minify: true, splitting: true, format: 'esm', target: ['es2021', 'safari15'],
  outdir: 'dist', chunkNames: 'lib/[name]-[hash]', legalComments: 'linked', logLevel: 'warning',
});
console.log('Built dist/');

if (process.argv.includes('--serve')) {
  const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
  http.createServer((q, r) => {
    const f = path.join('dist', path.normalize(decodeURIComponent(q.url.split('?')[0])).replace(/^([\\/]|\.\.)+/, '') || 'index.html');
    fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'Content-Type': type[path.extname(f)] || 'application/octet-stream' }); r.end(e ? 'Not found' : d); });
  }).listen(8080, () => console.log('http://localhost:8080'));
}
