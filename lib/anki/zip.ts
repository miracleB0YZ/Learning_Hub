/**
 * A small ZIP reader for untrusted packages.
 *
 * It reads the directory first and unpacks single files into memory on
 * request, so nothing is ever written to a path taken from the archive. Sizes
 * are counted while unpacking: a file that grows past its declared size or a
 * limit is stopped right there, which is what defeats a ZIP bomb.
 */
import { Decompress } from "fzstd";
import { AnkiError, LIMITS } from "./limits.ts";

export interface ZipEntry {
  name: string;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  offset: number;
}

export interface ZipArchive {
  entries: Map<string, ZipEntry>;
  /** Identifies the contents: the directory holds every file's name, size and checksum. */
  directory: Uint8Array;
}

const bad = (detail: string) => new AnkiError("corrupt", `This file is damaged or isn't a real Anki package (${detail}). Export the deck from Anki again.`);
const unsafe = (detail: string) => new AnkiError("unsafe", `This package was refused because it isn't safe to open: ${detail}.`);

async function bytes(blob: Blob, from: number, to: number): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await blob.slice(from, to).arrayBuffer());
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** Anki only ever writes flat names, so any folder, drive or parent path is refused. */
function checkName(name: string) {
  if (!name || /[\\/:\0]/.test(name) || name === "." || name === "..") throw unsafe("it contains a file with a path in its name");
}

export async function openZip(blob: Blob): Promise<ZipArchive> {
  if (blob.size === 0) throw new AnkiError("empty", "This file is empty.");
  if (blob.size > LIMITS.packageBytes) throw new AnkiError("too-large", `This package is larger than ${LIMITS.packageBytes / 1024 / 1024} MB. In Anki, export the deck in smaller parts (for example one subdeck at a time).`);
  const head = await bytes(blob, 0, 4);
  if (head.length < 4 || view(head).getUint32(0, true) !== 0x04034b50) throw new AnkiError("not-zip", "This isn't an Anki package. Its contents don't match the .apkg format, whatever the file is called.");

  // The end record is in the last 22 bytes plus an optional comment.
  const tailStart = Math.max(0, blob.size - 22 - 0xffff);
  const tail = await bytes(blob, tailStart, blob.size);
  const tv = view(tail);
  let end = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tv.getUint32(i, true) === 0x06054b50 && i + 22 + tv.getUint16(i + 20, true) === tail.length) {
      end = i;
      break;
    }
  }
  if (end < 0) throw bad("its end is missing");
  let count = tv.getUint16(end + 10, true);
  let dirSize = tv.getUint32(end + 12, true);
  let dirOffset = tv.getUint32(end + 16, true);
  if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) {
    // ZIP64: a locator right before the end record points at the larger fields.
    if (end < 20 || tv.getUint32(end - 20, true) !== 0x07064b50) throw bad("its directory is missing");
    const at = Number(tv.getBigUint64(end - 12, true));
    const z = await bytes(blob, at, at + 56);
    if (z.length < 56 || view(z).getUint32(0, true) !== 0x06064b50) throw bad("its directory is missing");
    count = Number(view(z).getBigUint64(32, true));
    dirSize = Number(view(z).getBigUint64(40, true));
    dirOffset = Number(view(z).getBigUint64(48, true));
  }
  if (count > LIMITS.entries) throw unsafe(`it holds ${count.toLocaleString("en")} files, more than the limit of ${LIMITS.entries.toLocaleString("en")}`);
  if (dirOffset + dirSize > blob.size) throw bad("its directory is cut off");

  const directory = await bytes(blob, dirOffset, dirOffset + dirSize);
  const dv = view(directory);
  const entries = new Map<string, ZipEntry>();
  const utf8 = new TextDecoder();
  let total = 0;
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > directory.length || dv.getUint32(p, true) !== 0x02014b50) throw bad("its directory is unreadable");
    const flags = dv.getUint16(p + 8, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
    const next = p + 46 + nameLen + extraLen + commentLen;
    if (next > directory.length) throw bad("its directory is unreadable");
    const name = utf8.decode(directory.subarray(p + 46, p + 46 + nameLen));
    const e: ZipEntry = {
      name,
      method: dv.getUint16(p + 10, true),
      crc: dv.getUint32(p + 16, true),
      compressedSize: dv.getUint32(p + 20, true),
      size: dv.getUint32(p + 24, true),
      offset: dv.getUint32(p + 42, true),
    };
    // ZIP64 sizes sit in an extra field, only for the values that overflowed.
    for (let x = p + 46 + nameLen; x + 4 <= p + 46 + nameLen + extraLen; x += 4 + dv.getUint16(x + 2, true)) {
      if (dv.getUint16(x, true) !== 1) continue;
      let at = x + 4;
      for (const k of ["size", "compressedSize", "offset"] as const) {
        if (e[k] === 0xffffffff && at + 8 <= next) {
          e[k] = Number(dv.getBigUint64(at, true));
          at += 8;
        }
      }
    }
    p = next;
    checkName(name);
    if (flags & 1) throw new AnkiError("encrypted", "This package is password-protected. Export the deck from Anki again without encryption.");
    if (e.method !== 0 && e.method !== 8) throw bad("it uses an unknown compression");
    if (entries.has(name)) throw unsafe("two files inside have the same name");
    if (e.offset + 30 + e.compressedSize > blob.size) throw bad("a file inside is cut off");
    total += e.size;
    if (total > LIMITS.totalBytes) throw unsafe(`it would unpack to more than ${LIMITS.totalBytes / 1024 / 1024} MB`);
    entries.set(name, e);
  }
  return { entries, directory };
}

let crcTable: Uint32Array | null = null;
function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function join(chunks: Uint8Array[], size: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const tooBig = (name: string, limit: number) => new AnkiError("entry-too-large", `“${name}” is larger than ${Math.round(limit / 1024 / 1024)} MB when unpacked.`);

/** Unpacks one file, never producing more than `limit` bytes. */
export async function readEntry(blob: Blob, entry: ZipEntry, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  if (entry.size > limit) throw tooBig(entry.name, limit);
  const local = await bytes(blob, entry.offset, entry.offset + 30);
  if (local.length < 30 || view(local).getUint32(0, true) !== 0x04034b50) throw bad("a file inside is unreadable");
  const start = entry.offset + 30 + view(local).getUint16(26, true) + view(local).getUint16(28, true);
  const packed = blob.slice(start, start + entry.compressedSize);
  if (packed.size !== entry.compressedSize) throw bad("a file inside is cut off");

  let data: Uint8Array<ArrayBuffer>;
  if (entry.method === 0) {
    if (entry.size !== entry.compressedSize) throw bad("a file inside has the wrong size");
    data = new Uint8Array(await packed.arrayBuffer());
  } else {
    const reader = packed.stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > entry.size) throw unsafe("a file inside unpacks to more than it declares");
        chunks.push(value);
      }
    } catch (e) {
      await reader.cancel().catch(() => {});
      throw e instanceof AnkiError ? e : bad("a file inside can't be unpacked");
    }
    data = join(chunks, size);
  }
  if (data.length !== entry.size || crc32(data) !== entry.crc) throw bad("a file inside doesn't match its checksum");
  return data;
}

/** Unpacks the Zstandard layer newer Anki versions add, with the same hard limit. */
export function unzstd(data: Uint8Array, name: string, limit: number): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const stream = new Decompress((chunk) => {
    size += chunk.length;
    if (size > limit) throw tooBig(name, limit);
    chunks.push(chunk.slice());
  });
  try {
    // Small steps keep the memory held between two limit checks small.
    const STEP = 1 << 16;
    for (let i = 0; i < data.length; i += STEP) stream.push(data.subarray(i, i + STEP), i + STEP >= data.length);
  } catch (e) {
    throw e instanceof AnkiError ? e : bad("a file inside can't be unpacked");
  }
  return join(chunks, size);
}
