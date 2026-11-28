import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const dev = process.argv.includes('--dev');
if (!dev) await import('./build.mjs');
const project = fileURLToPath(new URL('../',import.meta.url));

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const portFlag = process.argv.indexOf('--port');
const port = Number(process.env.PORT || (portFlag > -1 && process.argv[portFlag+1]) || 4173);
const types = {
  '.html':'text/html; charset=utf-8', '.css':'text/css', '.js':'text/javascript',
  '.svg':'image/svg+xml', '.webp':'image/webp', '.mp4':'video/mp4', '.woff2':'font/woff2',
  '.txt':'text/plain; charset=utf-8', '.json':'application/json', '.bin':'application/octet-stream'
};
createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url,'http://localhost').pathname);
    const relative = pathname === '/' ? '/index.html' : pathname;
    let directory = root;
    if (dev) {
      if (relative === '/index.html' || relative.startsWith('/src/')) directory = project;
      else if (relative.startsWith('/assets/') || relative.startsWith('/vendor/')) directory = path.join(project,'public/');
      else { response.writeHead(404).end(); return; }
    }
    const file = path.resolve(directory,'.' + relative);
    if (!file.startsWith(directory)) { response.writeHead(404).end(); return; }
    let body = await readFile(file);
    if (dev && relative === '/index.html') body = Buffer.from(body.toString().replace('<html lang="en">','<html lang="en" data-development>'));
    const headers = { 'Content-Type':types[path.extname(file)] || 'application/octet-stream','Accept-Ranges':'bytes', 'Cache-Control':'no-cache' };
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range || '');
    let status = 200, bytes = body;
    if (range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(0,body.length - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(body.length-1,Number(range[2])) : body.length-1;
      if (start > end || start >= body.length) { response.writeHead(416,{ 'Content-Range':'bytes */'+body.length }).end(); return; }
      status = 206; bytes = body.subarray(start,end+1); headers['Content-Range'] = 'bytes '+start+'-'+end+'/'+body.length;
    }
    headers['Content-Length'] = String(bytes.length);
    response.writeHead(status,headers);
    response.end(request.method === 'HEAD' ? undefined : bytes);
  } catch { response.writeHead(404).end('File unavailable'); }
}).listen(port,'127.0.0.1',() => console.log('Lunar Chronos is available at http://localhost:' + port));
