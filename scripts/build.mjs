import { cp, mkdir, rm, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = path.join(root, 'dist');
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(path.join(root, 'public'), out, { recursive: true });
await cp(path.join(root, 'src'), path.join(out, 'src'), { recursive: true });
await cp(path.join(root, 'index.html'), path.join(out, 'index.html'));
const files = (await readdir(out,{ recursive:true,withFileTypes:true }))
  .filter(entry => entry.isFile())
  .map(entry => path.relative(out,path.join(entry.parentPath,entry.name)).split(path.sep).join('/')).sort();
const coreFiles = files.filter(name => /\.(html|js|css|svg|woff2|bin)$/.test(name));
const template = await readFile(path.join(root,'scripts/service-worker.js'),'utf8');
const previewIndex = await readFile(path.join(root,'scripts/offline-stills-index.json'),'utf8');
const fingerprint = createHash('sha256').update(template).update(previewIndex);
for (const filename of coreFiles) fingerprint.update(await readFile(path.join(out,filename)));
const worker = template.replace('__RELEASE__',fingerprint.digest('hex').slice(0,14))
  .replace('__CORE_FILES__',JSON.stringify(coreFiles)).replace('__PREVIEW_INDEX__',previewIndex.trim());
await writeFile(path.join(out,'service-worker.js'),worker);
console.log('Built Lunar Chronos in dist/');
