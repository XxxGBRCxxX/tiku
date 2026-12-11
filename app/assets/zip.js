/* 极简 ZIP 写入器（STORE 无压缩）
 * 媒体本身已压缩，文本量很小，用 STORE 换「零依赖 + 一定打得开」。
 * 文件名走 UTF-8（通用标志位 bit 11），中文名不会乱码。
 */
(function (g) {
  'use strict';

  const TABLE = (function () {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(u8) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < u8.length; i++) c = TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  const u16 = (n) => [n & 255, (n >> 8) & 255];
  const u32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];

  function concat(list) {
    let total = 0;
    list.forEach((a) => { total += a.length; });
    const out = new Uint8Array(total);
    let p = 0;
    list.forEach((a) => { out.set(a, p); p += a.length; });
    return out;
  }

  /**
   * files: [{ name: string, data: Uint8Array }]
   * 返回 Uint8Array（完整 zip 字节）
   */
  function make(files) {
    const enc = new TextEncoder();
    const chunks = [];
    const central = [];
    let offset = 0;

    files.forEach((f) => {
      const nameU8 = enc.encode(f.name);
      const data = f.data || new Uint8Array(0);
      const crc = crc32(data);

      const local = new Uint8Array([
        ...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0),
        ...u16(0), ...u16(0),
        ...u32(crc), ...u32(data.length), ...u32(data.length),
        ...u16(nameU8.length), ...u16(0)
      ]);

      chunks.push(local, nameU8, data);
      central.push({ nameU8, crc, size: data.length, offset });
      offset += local.length + nameU8.length + data.length;
    });

    const cdStart = offset;
    central.forEach((c) => {
      const head = new Uint8Array([
        ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800),
        ...u16(0), ...u16(0), ...u16(0),
        ...u32(c.crc), ...u32(c.size), ...u32(c.size),
        ...u16(c.nameU8.length), ...u16(0), ...u16(0),
        ...u16(0), ...u16(0), ...u32(0), ...u32(c.offset)
      ]);
      chunks.push(head, c.nameU8);
      offset += head.length + c.nameU8.length;
    });

    const eocd = new Uint8Array([
      ...u32(0x06054b50), ...u16(0), ...u16(0),
      ...u16(files.length), ...u16(files.length),
      ...u32(offset - cdStart), ...u32(cdStart), ...u16(0)
    ]);
    chunks.push(eocd);

    return concat(chunks);
  }

  g.CXZ_ZIP = { make, crc32 };
})(typeof self !== 'undefined' ? self : window);
