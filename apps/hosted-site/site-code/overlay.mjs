import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, sep } from 'node:path';

const BLOCK = 512;

/**
 * A pax header's records, each `<length> <key>=<value>\n`, the length in
 * bytes and counting itself.
 *
 * @param {Buffer} body
 * @returns {Record<string, string>}
 */
function paxRecords(body) {
  /** @type {Record<string, string>} */
  const records = {};
  for (let at = 0; at < body.length; ) {
    const space = body.indexOf(' ', at);
    const length = Number(body.toString('utf8', at, space));
    if (space < 0 || !(length > 0)) throw new Error('The archive has a header that can’t be read.');
    const record = body.toString('utf8', space + 1, at + length - 1);
    const equals = record.indexOf('=');
    records[record.slice(0, equals)] = record.slice(equals + 1);
    at += length;
  }
  return records;
}

/**
 * The files and symlinks in a tar as `git archive` writes it (ustar, with pax
 * headers for long names), which is what GitHub serves.
 *
 * @param {Buffer} tar
 * @returns {Generator<{ path: string, body: Buffer, link?: string }>}
 */
function* entries(tar) {
  /** @type {Record<string, string>} */
  let pax = {};
  for (let at = 0; at + BLOCK <= tar.length && tar[at] !== 0; ) {
    const header = tar.subarray(at, at + BLOCK);
    const text = (/** @type {number} */ start, /** @type {number} */ length) =>
      header.toString('utf8', start, start + length).replace(/\0.*$/s, '');
    const size = Number(pax.size ?? Number.parseInt(text(124, 12), 8));
    const body = tar.subarray(at + BLOCK, at + BLOCK + size);
    if (body.length !== size) throw new Error('The archive is cut short.');
    at += BLOCK + Math.ceil(size / BLOCK) * BLOCK;

    const type = text(156, 1);
    if (type === 'g') continue;
    if (type === 'x') {
      pax = paxRecords(body);
      continue;
    }
    const prefix = text(345, 155);
    const path = pax.path ?? (prefix ? `${prefix}/${text(0, 100)}` : text(0, 100));
    if (type === '' || type === '0') yield { path, body };
    else if (type === '2') yield { path, body, link: pax.linkpath ?? text(157, 100) };
    else if (type !== '5') throw new Error(`${path} is neither a file nor a symlink.`);
    pax = {};
  }
}

const LAID = ['src', 'public'];

/**
 * Lays the archive's `src/` and `public/` over the site in `root`, and
 * nothing else of it. A file the site already has stays the site's, and so
 * does its content config, whatever extension the archive's has. Throws on
 * a path or symlink that leads out of those two folders.
 *
 * @param {Buffer} tar
 * @param {string} root
 * @returns {number} how many files it laid
 */
export function layOver(tar, root) {
  let laid = 0;
  const create = (/** @type {string} */ path, /** @type {(to: string) => void} */ write) => {
    const to = join(root, path);
    mkdirSync(dirname(to), { recursive: true });
    try {
      write(to);
      laid++;
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EEXIST') throw error;
    }
  };

  /** @type {{ path: string, link: string }[]} */
  const links = [];
  for (const { path: full, body, link } of entries(tar)) {
    const parts = full.split('/');
    if (parts.some((part) => part === '' || part === '.' || part === '..')) {
      throw new Error(`${full} is not a safe path.`);
    }
    // GitHub puts everything in one folder, `<name>-<commit>/`.
    const path = parts.slice(1).join('/');
    if (parts.length < 3 || !LAID.includes(parts[1])) continue;
    if (/^src\/content\.config\.\w+$/.test(path)) continue;
    if (link === undefined) create(path, (to) => writeFileSync(to, body, { flag: 'wx' }));
    else links.push({ path, link });
  }

  for (const { path, link } of links) {
    const target = posix.join(posix.dirname(path), link);
    if (posix.isAbsolute(link) || !LAID.some((dir) => target.startsWith(`${dir}/`))) {
      throw new Error(`${path} links to ${link}, outside src/ and public/.`);
    }
    create(path, (to) => symlinkSync(link, to));
  }
  // Again on disk: a link through another link can end somewhere its text doesn't say.
  const inside = LAID.map((dir) => join(realpathSync(root), dir) + sep);
  for (const { path, link } of links) {
    let real;
    try {
      real = realpathSync(join(root, path));
    } catch (cause) {
      throw new Error(`${path} links to ${link}, which leads nowhere.`, { cause });
    }
    if (!inside.some((dir) => real.startsWith(dir))) {
      throw new Error(`${path} links to ${link}, outside src/ and public/.`);
    }
  }
  return laid;
}
