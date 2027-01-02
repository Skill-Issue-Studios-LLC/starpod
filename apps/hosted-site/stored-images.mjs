// Keeps a copy of the show's images with its site. The build downloads the
// artwork and photos Studio lists in starpod.json, and pages ask Vercel's
// image service for those copies, so the live site never has it load an
// address from elsewhere. An image that can't be copied is shown from its own
// address; none of them can fail the build.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

/** The widest any page asks Vercel for. */
const MAX_WIDTH = 1280;
const MAX_BYTES = 15 * 1024 * 1024;
/** Vercel's own limit is 8192 pixels a side. */
const MAX_PIXELS = 8192 * 8192;
const TIMEOUT_MS = 15_000;
/** Downloads stop here, and the next build goes on from what this one kept. */
const BUDGET_MS = 3 * 60_000;
const AT_ONCE = 12;
/** A host that leaves this many requests in a row to time out isn't asked again this build. */
const SILENT_AT_MOST = 3;
/** How long a copy is used without asking whether the image has changed. */
const FRESH_MS = 24 * 60 * 60_000;

const hash = (data) => createHash('sha256').update(data).digest('hex').slice(0, 32);

/** Whether the bytes are a picture Vercel can resize, whatever the server called them. An SVG isn't. */
function isPicture(bytes) {
  const ascii = (from, to) => bytes.toString('latin1', from, to);
  return (
    ascii(0, 3) === '\xff\xd8\xff' ||
    ascii(0, 8) === '\x89PNG\r\n\x1a\n' ||
    ascii(0, 4) === 'GIF8' ||
    (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') ||
    (ascii(4, 8) === 'ftyp' && ascii(8, 12).startsWith('avi'))
  );
}

/**
 * Copies `urls`, in order, into `dir`, and says which file each became. What
 * is in `cacheDir` from the last build is used again: for a day as it is,
 * then if its server says it hasn't changed, or doesn't answer. A file is
 * named after what is in it, so a changed image gets a new address.
 *
 * `fetchImage(url, { timeout, maxBytes, headers })` answers with a Response.
 */
export async function storeImages({ urls, dir, cacheDir, fetchImage, warn, budgetMs = BUDGET_MS, now = Date.now() }) {
  const index = join(cacheDir, 'index.json');
  const known = await readFile(index, 'utf8')
    .then((text) => new Map(Object.entries(JSON.parse(text))))
    .catch(() => new Map());
  const kept = new Map();
  await mkdir(cacheDir, { recursive: true });
  await mkdir(dir, { recursive: true });
  const deadline = Date.now() + budgetMs;
  // Timeouts in a row, by host.
  const silent = new Map();
  // Two addresses can be the same picture, and so the same file: it is written
  // once, and put in place whole, so no one reads it part written.
  const saved = new Map();
  const copied = new Map();
  const once = (done, file, write) => done.get(file) ?? done.set(file, write()).get(file);
  const save = async (file, bytes) => {
    const path = join(cacheDir, file);
    if (existsSync(path)) return;
    await writeFile(`${path}.part`, bytes);
    await rename(`${path}.part`, path);
  };

  /** The image's cache entry, from its server if need be. */
  async function current(url) {
    const entry = known.get(url);
    const last = entry && existsSync(join(cacheDir, entry.file)) ? entry : undefined;
    if (last && now - last.checkedAt < FRESH_MS) return last;
    const { host } = new URL(url);
    try {
      if (silent.get(host) >= SILENT_AT_MOST) throw new Error(`${host} is not answering`);
      const left = deadline - Date.now();
      if (left <= 0) throw new Error('the build has spent its time for images');
      const response = await fetchImage(url, {
        timeout: Math.min(TIMEOUT_MS, left),
        maxBytes: MAX_BYTES,
        headers: {
          ...(last?.etag && { 'if-none-match': last.etag }),
          ...(last?.lastModified && { 'if-modified-since': last.lastModified })
        }
      }).catch((error) => {
        silent.set(host, error?.name === 'TimeoutError' ? (silent.get(host) ?? 0) + 1 : 0);
        throw error;
      });
      silent.set(host, 0);
      if (last && response.status === 304) return { ...last, checkedAt: now };
      if (!response.ok) throw new Error(`it answered ${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (!isPicture(bytes)) throw new Error('it is not a JPEG, PNG, GIF, WebP or AVIF');
      const copy = await sharp(bytes, { limitInputPixels: MAX_PIXELS })
        .rotate()
        .resize({ width: MAX_WIDTH, withoutEnlargement: true })
        .webp({ quality: 90 })
        .toBuffer();
      const file = `${hash(copy)}.webp`;
      await once(saved, file, () => save(file, copy));
      return {
        file,
        etag: response.headers.get('etag') ?? undefined,
        lastModified: response.headers.get('last-modified') ?? undefined,
        checkedAt: now
      };
    } catch (error) {
      warn(`${url} ${last ? 'keeps its last copy' : 'is shown from its own address'}: ${error?.message ?? error}`);
      return last;
    }
  }

  const waiting = [...new Set(urls)];
  const work = async () => {
    for (let url = waiting.shift(); url !== undefined; url = waiting.shift()) {
      const entry = await current(url);
      if (!entry) continue;
      await once(copied, entry.file, async () => writeFile(join(dir, entry.file), await readFile(join(cacheDir, entry.file))));
      kept.set(url, entry);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));

  // Only what this build used stays for the next one.
  const files = new Set([...kept.values()].map(({ file }) => file));
  for (const file of await readdir(cacheDir)) {
    if (/\.(webp|part)$/.test(file) && !files.has(file)) await rm(join(cacheDir, file), { force: true });
  }
  await writeFile(index, JSON.stringify(Object.fromEntries(kept)));
  return new Map([...kept].map(([url, { file }]) => [url, file]));
}

const ID = 'virtual:stored-images';

/** Stores the images and has pages use the copies, through stored-image-service.mjs. */
export function storedImages({ urls, fetchImage }) {
  return {
    name: 'stored-images',
    hooks: {
      'astro:config:setup': async ({ command, config, updateConfig, logger }) => {
        if (command !== 'build') return;
        // Beside Astro's own hashed files, which Vercel serves as never changing.
        const { assets } = config.build;
        let files = new Map();
        try {
          files = await storeImages({
            urls,
            dir: fileURLToPath(new URL(`${assets}/`, config.publicDir)),
            // The one folder in the project that Vercel keeps from build to build.
            cacheDir: fileURLToPath(new URL('.vercel/cache/stored-images/', config.root)),
            fetchImage,
            warn: (message) => logger.warn(message)
          });
        } catch (error) {
          logger.warn(`No images were stored: ${error?.message ?? error}`);
        }
        logger.info(`Stored ${files.size} of ${new Set(urls).size} images with the site.`);
        const paths = Object.fromEntries([...files].map(([url, file]) => [url, `/${assets}/${file}`]));
        // A browser won't load an http image into an https page from a host with
        // no https, so one with no copy gets the first listed, the artwork.
        const artwork = paths[urls[0]];
        for (const url of new Set(urls)) {
          if (!/^http:/i.test(url) || paths[url]) continue;
          logger.warn(`${url} is an http address with no copy: ${artwork ? 'pages show the artwork instead' : 'it may not load'}.`);
          if (artwork) paths[url] = artwork;
        }
        updateConfig({
          image: { service: { entrypoint: fileURLToPath(new URL('./stored-image-service.mjs', import.meta.url)) } },
          vite: {
            plugins: [
              {
                name: 'stored-images',
                resolveId: (id) => (id === ID ? `\0${ID}` : undefined),
                load: (id) => (id === `\0${ID}` ? `export default ${JSON.stringify(paths)}` : undefined)
              }
            ]
          }
        });
      }
    }
  };
}
