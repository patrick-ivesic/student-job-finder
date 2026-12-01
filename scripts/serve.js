// Zero-dependency local dev server: serves site/ and maps /jobs.json → data/jobs.json
import http from 'http';
import fs from 'fs';
import path from 'path';

const PORT = process.env.PORT || 5173;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const file = p === '/jobs.json' ? path.resolve('data/jobs.json')
    : p.startsWith('/logos/') ? path.join(path.resolve('data'), path.normalize(p))
    : path.join(path.resolve('site'), path.normalize(p));
  const inside = (dir) => file.startsWith(path.resolve(dir) + path.sep);
  if (!inside('site') && !inside(path.join('data', 'logos')) && file !== path.resolve('data/jobs.json')) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(buf);
  });
}).listen(PORT, () => console.log(`Dev server ready: http://localhost:${PORT}`));
