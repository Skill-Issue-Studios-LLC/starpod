// Serves a built Starpod site (dist/client) on a local port for the captures,
// including the image route that Vercel answers in production.
// Usage: node capture/serve.mjs [root] [port]
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(process.argv[2] || fileURLToPath(new URL('../../../dist/client', import.meta.url)));
const port = Number(process.argv[3] ?? 4341);

const TYPES = {
  '.avif': 'image/avif',
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2'
};

// Remote images at their full size: close-ups need every pixel.
const remote = new Map();
const fetched = (url) => {
  if (!remote.has(url)) {
    remote.set(
      url,
      fetch(url).then(async (r) => {
        if (!r.ok) throw new Error(`${url} answered ${r.status}`);
        return { type: r.headers.get('content-type') ?? 'image/jpeg', body: Buffer.from(await r.arrayBuffer()) };
      })
    );
  }
  return remote.get(url);
};

createServer(async (request, response) => {
  let source;
  let path;
  try {
    const url = new URL(request.url, 'http://localhost');
    path = decodeURIComponent(url.pathname);
    if (path === '/_vercel/image') {
      source = url.searchParams.get('url') ?? '';
      if (!/^https?:/.test(source)) path = decodeURIComponent(new URL(source, 'http://localhost').pathname);
    }
  } catch {
    return response.writeHead(400).end();
  }
  if (path === '/_vercel/image') {
    try {
      const { type, body } = await fetched(source);
      response.writeHead(200, { 'content-type': type, 'cache-control': 'max-age=3600' }).end(body);
    } catch {
      remote.delete(source);
      response.writeHead(502).end();
    }
    return;
  }
  let file = join(root, path);
  if (file !== root && !file.startsWith(root + sep)) return response.writeHead(403).end();
  try {
    if (statSync(file).isDirectory()) file = join(file, 'index.html');
    const { size } = statSync(file);
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-length': size });
    createReadStream(file).pipe(response);
  } catch {
    response.writeHead(404).end();
  }
}).listen(port, () => console.log(`${root} on http://localhost:${port}`));
