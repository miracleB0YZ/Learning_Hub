/**
 * Media types cards may use. A file's type is read from its contents; its
 * name is never trusted, so a web page called "photo.png" is refused.
 */
export type MediaKind = "image" | "audio" | "video";

export interface MediaType {
  ext: string;
  mime: string;
  kind: MediaKind;
}

const TYPES = {
  png: { ext: "png", mime: "image/png", kind: "image" },
  jpg: { ext: "jpg", mime: "image/jpeg", kind: "image" },
  gif: { ext: "gif", mime: "image/gif", kind: "image" },
  webp: { ext: "webp", mime: "image/webp", kind: "image" },
  mp3: { ext: "mp3", mime: "audio/mpeg", kind: "audio" },
  wav: { ext: "wav", mime: "audio/wav", kind: "audio" },
  ogg: { ext: "ogg", mime: "audio/ogg", kind: "audio" },
  flac: { ext: "flac", mime: "audio/flac", kind: "audio" },
  m4a: { ext: "m4a", mime: "audio/mp4", kind: "audio" },
  weba: { ext: "weba", mime: "audio/webm", kind: "audio" },
  mp4: { ext: "mp4", mime: "video/mp4", kind: "video" },
  webm: { ext: "webm", mime: "video/webm", kind: "video" },
} satisfies Record<string, MediaType>;

const KIND_BY_EXT = new Map<string, MediaKind>(Object.values(TYPES).map((t) => [t.ext, t.kind]));

const latin = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

function includes(data: Uint8Array, word: string): boolean {
  const w = [...word].map((c) => c.charCodeAt(0));
  for (let i = data.indexOf(w[0]); i >= 0 && i + w.length <= data.length; i = data.indexOf(w[0], i + 1)) {
    if (w.every((c, n) => data[i + n] === c)) return true;
  }
  return false;
}

/** The file's real type, or why it can't be used. */
export function detectMedia(data: Uint8Array): MediaType | { reason: string } {
  if (data.length < 12) return { reason: "the file is empty or cut off" };
  const start = latin(data, 0, 16);
  if (start.startsWith("\x89PNG\r\n\x1a\n")) return TYPES.png;
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return TYPES.jpg;
  if (/^GIF8[79]a/.test(start)) return TYPES.gif;
  if (start.startsWith("RIFF")) {
    if (start.slice(8, 12) === "WEBP") return TYPES.webp;
    if (start.slice(8, 12) === "WAVE") return TYPES.wav;
  }
  if (start.startsWith("ID3")) return TYPES.mp3;
  // MPEG audio frame: 11 sync bits, then a layer that isn't "reserved" (which would be AAC).
  if (data[0] === 0xff && (data[1] & 0xe0) === 0xe0 && (data[1] & 0x06) !== 0) return TYPES.mp3;
  if (start.startsWith("fLaC")) return TYPES.flac;
  if (start.startsWith("OggS")) return includes(data.subarray(0, 4096), "theora") ? { reason: "Ogg video isn't supported by browsers" } : TYPES.ogg;
  if (start.slice(4, 8) === "ftyp") {
    if (/^(?:heic|heix|mif1|msf1|avif|avis)/.test(start.slice(8, 12))) return { reason: "HEIC and AVIF pictures aren't supported" };
    if (/^(?:3gp|3g2|qt {2})/.test(start.slice(8, 12))) return { reason: "this video format doesn't play in every browser" };
    return includes(data, "vide") ? TYPES.mp4 : TYPES.m4a;
  }
  if (data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3) {
    if (!includes(data.subarray(0, 64), "webm")) return { reason: "Matroska (MKV) files aren't supported by browsers" };
    return includes(data.subarray(0, 8192), "V_") ? TYPES.webm : TYPES.weba;
  }
  if (/^\s*(?:<\?xml|<svg|<!DOCTYPE svg)/i.test(latin(data, 0, 200))) return { reason: "SVG pictures can contain scripts, so they aren't imported" };
  if (/^\s*</.test(start)) return { reason: "the file is a web page, not media" };
  return { reason: "the format isn't supported" };
}

// --- References in card text -------------------------------------------------

/** Cards point at stored media as media:<sha-256>.<ext>; the owner's folder is added on use. */
export const MEDIA_REF = /^media:([0-9a-f]{64}\.([a-z0-9]{2,4}))$/;

export function parseMediaRef(src: string | undefined): { file: string; kind: MediaKind } | null {
  const m = MEDIA_REF.exec(src ?? "");
  const kind = m && KIND_BY_EXT.get(m[2]);
  return kind ? { file: m[1], kind } : null;
}
