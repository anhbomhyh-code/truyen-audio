// Đọc file zip mà không nạp cả file vào bộ nhớ: chỉ đọc mục lục ở cuối file,
// mỗi file bên trong lấy ra bằng Blob.slice (file nén thì giải nén bằng DecompressionStream).

const u16 = (v, o) => v.getUint16(o, true);
const u32 = (v, o) => v.getUint32(o, true);

async function view(blob, start, end) {
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

/** Trả về danh sách file trong zip: { name, size, blob(type) }. Ném Error nếu không phải zip. */
export async function readZip(file) {
  const tailStart = Math.max(0, file.size - 65557);
  const tail = await view(file, tailStart, file.size);
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (u32(tail, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip');
  const count = u16(tail, eocd + 10);
  const cdSize = u32(tail, eocd + 12);
  const cdOffset = u32(tail, eocd + 16);
  if (cdOffset === 0xffffffff || count === 0xffff) throw new Error('zip64');

  const cd = await view(file, cdOffset, cdOffset + cdSize);
  const text = new TextDecoder();
  const out = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.byteLength || u32(cd, p) !== 0x02014b50) throw new Error('bad zip');
    const method = u16(cd, p + 10);
    const packed = u32(cd, p + 20);
    const size = u32(cd, p + 24);
    const nameLen = u16(cd, p + 28);
    const local = u32(cd, p + 42);
    const name = text.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    p += 46 + nameLen + u16(cd, p + 30) + u16(cd, p + 32);
    if (name.endsWith('/')) continue;
    out.push({
      name,
      size,
      async blob(type = '') {
        const h = await view(file, local, local + 30);
        if (h.byteLength < 30 || u32(h, 0) !== 0x04034b50) throw new Error('bad zip');
        const start = local + 30 + u16(h, 26) + u16(h, 28);
        const raw = file.slice(start, start + packed, type);
        if (method === 0) return raw;
        if (method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('unsupported zip');
        const plain = await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
        return plain.slice(0, plain.size, type);
      },
    });
  }
  return out;
}
