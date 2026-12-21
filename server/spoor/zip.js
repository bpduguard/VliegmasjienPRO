// Minimal ZIP reader: list the entries of a .zip on disk and stream one entry's
// contents, inflating on the fly. Enough for GTFS feeds (stored or deflated
// entries, no ZIP64, no encryption) without loading a 100 MB file into memory and
// without a native or third-party dependency.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Readable } from 'node:stream';

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

export async function listZip(file) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const tailLen = Math.min(size, 65557); // EOCD (22) + max comment (65535)
    const tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) if (tail.readUInt32LE(i) === EOCD_SIG) { eocd = i; break; }
    if (eocd < 0) throw new Error('not a zip file');
    const count = tail.readUInt16LE(eocd + 10);
    const cenSize = tail.readUInt32LE(eocd + 12);
    const cenOff = tail.readUInt32LE(eocd + 16);
    if (cenOff === 0xffffffff || count === 0xffff) throw new Error('ZIP64 is not supported');
    const cen = Buffer.alloc(cenSize);
    await fh.read(cen, 0, cenSize, cenOff);
    const entries = new Map();
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (cen.readUInt32LE(p) !== CEN_SIG) throw new Error('corrupt zip directory');
      const method = cen.readUInt16LE(p + 10);
      const compSize = cen.readUInt32LE(p + 20);
      const size2 = cen.readUInt32LE(p + 24);
      const nameLen = cen.readUInt16LE(p + 28);
      const extraLen = cen.readUInt16LE(p + 30);
      const commentLen = cen.readUInt16LE(p + 32);
      const localOff = cen.readUInt32LE(p + 42);
      const name = cen.toString('utf8', p + 46, p + 46 + nameLen);
      entries.set(name, { name, method, compSize, size: size2, localOff });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  } finally {
    await fh.close();
  }
}

// A readable stream of one entry's uncompressed bytes.
export async function openZipEntry(file, entry) {
  const fh = await fs.promises.open(file, 'r');
  let start;
  try {
    const loc = Buffer.alloc(30);
    await fh.read(loc, 0, 30, entry.localOff);
    if (loc.readUInt32LE(0) !== LOC_SIG) throw new Error('corrupt zip entry');
    start = entry.localOff + 30 + loc.readUInt16LE(26) + loc.readUInt16LE(28);
  } finally {
    await fh.close();
  }
  if (entry.compSize === 0) return Readable.from([]);
  const raw = fs.createReadStream(file, { start, end: start + entry.compSize - 1 });
  if (entry.method === 0) return raw;
  if (entry.method !== 8) throw new Error(`unsupported zip compression method ${entry.method}`);
  const inflate = zlib.createInflateRaw();
  raw.on('error', (e) => inflate.destroy(e));
  return raw.pipe(inflate);
}

// Async iterator over the text lines of an entry (handles \r\n and a UTF-8 BOM).
export async function* zipLines(file, entry) {
  const stream = await openZipEntry(file, entry);
  stream.setEncoding('utf8');
  let rest = '';
  let first = true;
  for await (const chunk of stream) {
    let text = rest + chunk;
    if (first) { text = text.replace(/^\uFEFF/, ''); first = false; }
    const lines = text.split('\n');
    rest = lines.pop();
    for (const l of lines) yield l.endsWith('\r') ? l.slice(0, -1) : l;
  }
  if (rest) yield rest.endsWith('\r') ? rest.slice(0, -1) : rest;
}
