/* 极简 ZIP 读取器：只为「导入 .docx」用
 * 只读中央目录，支持 STORE(0) 与 DEFLATE(8)，解压走浏览器自带 DecompressionStream('deflate-raw')。
 * 不做加密、不做 zip64、不做分卷 —— docx 用不到，真遇到就直说读不了。
 */
(function (g) {
  'use strict';

  function u16(b, p) { return b[p] | (b[p + 1] << 8); }
  function u32(b, p) { return (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0; }

  function findEocd(b) {
    var stop = Math.max(0, b.length - 66000);
    for (var p = b.length - 22; p >= stop; p--) {
      if (b[p] === 0x50 && b[p + 1] === 0x4b && b[p + 2] === 0x05 && b[p + 3] === 0x06) return p;
    }
    return -1;
  }

  function inflateRaw(bytes) {
    if (typeof DecompressionStream !== 'function') {
      return Promise.reject(new Error('这个浏览器不支持解压（需要 Chrome 103+ / Edge 103+）'));
    }
    var ds = new DecompressionStream('deflate-raw');
    var stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Response(stream).arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
  }

  /* 返回 Promise<{files: {name: Uint8Array}, names: string[]}> */
  function read(buf) {
    var b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    var eo = findEocd(b);
    if (eo < 0) return Promise.reject(new Error('这不是一个 zip（找不到目录区）'));
    var count = u16(b, eo + 10);
    var cdOff = u32(b, eo + 16);
    var p = cdOff, entries = [], i;
    for (i = 0; i < count; i++) {
      if (u32(b, p) !== 0x02014b50) break;
      var method = u16(b, p + 10);
      var csize = u32(b, p + 20);
      var nameLen = u16(b, p + 28);
      var extraLen = u16(b, p + 30);
      var cmtLen = u16(b, p + 32);
      var lho = u32(b, p + 42);
      var name = new TextDecoder('utf-8').decode(b.subarray(p + 46, p + 46 + nameLen));
      entries.push({ name: name, method: method, csize: csize, lho: lho });
      p += 46 + nameLen + extraLen + cmtLen;
    }
    var files = {}, names = [];
    var chain = Promise.resolve();
    entries.forEach(function (e) {
      chain = chain.then(function () {
        if (u32(b, e.lho) !== 0x04034b50) return;
        var nl = u16(b, e.lho + 26), el = u16(b, e.lho + 28);
        var start = e.lho + 30 + nl + el;
        var raw = b.subarray(start, start + e.csize);
        names.push(e.name);
        if (e.method === 0) { files[e.name] = raw; return; }
        return inflateRaw(raw).then(function (out) { files[e.name] = out; });
      });
    });
    return chain.then(function () { return { files: files, names: names }; });
  }

  g.TikuZip = { read: read };
})(window);
