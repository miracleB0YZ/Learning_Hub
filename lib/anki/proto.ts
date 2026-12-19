/** Just enough of the Protocol Buffers wire format to read Anki's package files. */
export type Fields = Map<number, (number | Uint8Array)[]>;

export function readProto(data: Uint8Array): Fields {
  const out: Fields = new Map();
  let p = 0;
  const varint = () => {
    let value = 0, scale = 1;
    for (let i = 0; i < 10; i++) {
      if (p >= data.length) throw new Error("Truncated message");
      const b = data[p++];
      value += (b & 0x7f) * scale;
      if (!(b & 0x80)) return value;
      scale *= 128;
    }
    throw new Error("Invalid number");
  };
  while (p < data.length) {
    const key = varint();
    const field = Math.floor(key / 8), wire = key % 8;
    let value: number | Uint8Array;
    if (wire === 0) value = varint();
    else if (wire === 1 || wire === 5 || wire === 2) {
      const size = wire === 1 ? 8 : wire === 5 ? 4 : varint();
      if (p + size > data.length) throw new Error("Truncated message");
      value = data.subarray(p, p + size);
      p += size;
    } else throw new Error("Unknown field type");
    const list = out.get(field);
    if (list) list.push(value);
    else out.set(field, [value]);
  }
  return out;
}

export const num = (f: Fields, id: number): number => {
  const v = f.get(id)?.at(-1);
  return typeof v === "number" ? v : 0;
};
export const str = (f: Fields, id: number): string => {
  const v = f.get(id)?.at(-1);
  return v instanceof Uint8Array ? new TextDecoder().decode(v) : "";
};
