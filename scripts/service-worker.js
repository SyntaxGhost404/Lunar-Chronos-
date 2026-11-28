/* Replaced by the build with a fingerprint and the files for this release. */
const VERSION = '__RELEASE__';
const CORE_FILES = __CORE_FILES__;
const PREVIEWS = __PREVIEW_INDEX__;
const SHELL = 'lunar-chronos.shell.' + VERSION;
const MEDIA = 'lunar-chronos.media.v1';
const BASE = new URL('./', self.location.href);
const urlFor = file => new URL(file,BASE).href;
const CORE = new Set(CORE_FILES.map(urlFor));

self.addEventListener('install',event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    // Keep a release together. An interrupted upgrade leaves the previous shell usable.
    await cache.addAll(CORE_FILES.map(name => new Request(urlFor(name),{ cache:'reload' })));
  })());
});
self.addEventListener('activate',event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('lunar-chronos.shell.') && key !== SHELL).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

function partialResponse(response, range, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match || (!match[1] && !match[2])) return null;
  let start = Number(match[1] || 0);
  let end = match[2] ? Number(match[2]) : size - 1;
  if (!match[1]) { start = Math.max(0,size-end); end = size-1; }
  end = Math.min(end,size-1);
  if (start >= size || end < start) return new Response(null,{ status:416,headers:{ 'Content-Range':'bytes */' + size } });
  return new Response(response.slice(start,end+1),{status:206,headers:{
    'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Length':String(end-start+1),'Content-Range':'bytes '+start+'-'+end+'/'+size
  }});
}

// These same-origin files are at most one small five-day clip or lunar still.
// Storing complete clips lets a later offline seek satisfy any byte range.
async function media(request,relative) {
  const cache = await caches.open(MEDIA);
  let response = await cache.match(request.url);
  if (!response) {
    try {
      response = await fetch(new Request(request.url,{ credentials:'same-origin' }));
      const type = response.headers.get('content-type') || '';
      const valid = relative.endsWith('.mp4') ? /video|octet-stream/.test(type) : /image/.test(type);
      if (!response.ok || response.redirected || !valid) throw new Error('Media unavailable');
      try {
        await cache.put(request.url,response.clone());
        const entries = await cache.keys();
        await Promise.all(entries.slice(0,Math.max(0,entries.length-80)).map(entry=>cache.delete(entry)));
      } catch { /* Storage quota does not prevent viewing the current file. */ }
    } catch {
      const slice = PREVIEWS[relative.split('/').pop()];
      if (!slice) return Response.error();
      const pack = await (await caches.open(SHELL)).match(urlFor('assets/moon/offline-stills.bin'));
      if (!pack) return Response.error();
      const blob = await pack.blob();
      return new Response(blob.slice(slice[0],slice[0]+slice[1],'image/webp'),{headers:{'Content-Type':'image/webp'}});
    }
  }
  const range = request.headers.get('Range');
  if (range && relative.endsWith('.mp4')) {
    const blob = await response.blob();
    return partialResponse(blob,range,blob.size) || new Response(blob,{headers:{ 'Content-Type':'video/mp4' }});
  }
  return response;
}

self.addEventListener('fetch',event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== BASE.origin || !url.pathname.startsWith(BASE.pathname) || url.search) return;
  const relative = url.pathname.slice(BASE.pathname.length);
  if (relative === '' || CORE.has(url.href)) {
    event.respondWith((async () => {
      const key = relative === '' ? urlFor('index.html') : url.href;
      return await (await caches.open(SHELL)).match(key) || fetch(request);
    })());
  } else if (relative.startsWith('assets/moon/') && /\.(webp|mp4)$/.test(relative)) {
    event.respondWith(media(request,relative));
  }
});
