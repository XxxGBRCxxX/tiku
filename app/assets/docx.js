/* 生成最小可用的 .docx（OOXML）
 * 只用到段落 + 文字 + 加粗 + 字号，够题目导出用；图片不进 Word，媒体单独放压缩包。
 */
(function (g) {
  'use strict';

  const NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* 一个 run；opts: {bold,size,color,italic} */
  function run(text, opts) {
    opts = opts || {};
    const rPr = [];
    if (opts.bold) rPr.push('<w:b/>');
    if (opts.italic) rPr.push('<w:i/>');
    if (opts.size) rPr.push('<w:sz w:val="' + opts.size + '"/><w:szCs w:val="' + opts.size + '"/>');
    if (opts.color) rPr.push('<w:color w:val="' + opts.color + '"/>');
    // 上下标：化学的 K_sp、x^2 用真上下标，比转成 Unicode 小字更清楚
    if (opts.sup) rPr.push('<w:vertAlign w:val="superscript"/>');
    else if (opts.sub) rPr.push('<w:vertAlign w:val="subscript"/>');
    // 等宽字体：LaTeX 源码用，避免 $ 和反斜杠被当成普通正文
    if (opts.font) {
      rPr.push('<w:rFonts w:ascii="' + opts.font + '" w:hAnsi="' + opts.font +
        '" w:cs="' + opts.font + '"/>');
    }
    const pr = rPr.length ? '<w:rPr>' + rPr.join('') + '</w:rPr>' : '';
    // 保留换行与制表位：\n -> <w:br/>，\t -> <w:tab/>（两列选项靠它对齐）
    const parts = String(text == null ? '' : text).split('\n');
    const seg = (str, before) => {
      const pieces = str.split('\t');
      return pieces.map((s, i) => (i ? '<w:tab/>' : (before && i === 0 ? before : '')) +
        '<w:t xml:space="preserve">' + esc(s) + '</w:t>').join('');
    };
    const body = parts.map((p, i) => (i ? '<w:br/>' : '') + seg(p, '')).join('');
    return '<w:r>' + pr + body + '</w:r>';
  }

  /* p: {runs:[...]} 或 {text, ...opts} */
  function para(p) {
    if (typeof p === 'string') p = { text: p };
    const pPr = [];
    const sp = [];
    if (p.spaceBefore) sp.push('w:before="' + p.spaceBefore + '"');
    if (p.line) sp.push('w:line="' + p.line + '" w:lineRule="auto"');
    if (sp.length) pPr.push('<w:spacing ' + sp.join(' ') + '/>');
    if (p.align) pPr.push('<w:jc w:val="' + p.align + '"/>');
    if (p.indent) pPr.push('<w:ind w:left="' + p.indent + '"/>');
    if (p.tabs && p.tabs.length) {
      pPr.push('<w:tabs>' + p.tabs.map(function (pos) {
        return '<w:tab w:val="left" w:pos="' + pos + '"/>';
      }).join('') + '</w:tabs>');
    }
    const pr = pPr.length ? '<w:pPr>' + pPr.join('') + '</w:pPr>' : '';
    const runs = p.runs && p.runs.length ? p.runs.join('') : run(p.text, p);
    return '<w:p>' + pr + runs + '</w:p>';
  }

  function documentXml(paras) {
    const body = paras.join('');
    const sect = '<w:sectPr>' +
      '<w:pgSz w:w="11906" w:h="16838"/>' +
      '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="851" w:footer="992" w:gutter="0"/>' +
      '</w:sectPr>';
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="' + NS + '"' +
      ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"' +
      ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"' +
      ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"' +
      ' xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      '<w:body>' + body + sect + '</w:body></w:document>';
  }

  const CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Default Extension="png" ContentType="image/png"/>' +
    '<Default Extension="jpg" ContentType="image/jpeg"/>' +
    '<Default Extension="jpeg" ContentType="image/jpeg"/>' +
    '<Default Extension="gif" ContentType="image/gif"/>' +
    '<Default Extension="webp" ContentType="image/webp"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';

  const RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  /**
   * model: 见 lib/model.js 的 buildDoc()
   * 返回 Uint8Array（.docx 字节）
   */
  const EMU_PER_PX = 9525;
  const MAX_CX = 5486400;      // 6 英寸（A4 正文宽）

  /** 一张图独立成段，左缩进与题干对齐 */
  function drawImage(rId, cx, cy, id) {
    return '<w:p><w:pPr><w:spacing w:before="80" w:after="80"/><w:ind w:left="240"/></w:pPr>' +
      '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">' +
      '<wp:extent cx="' + cx + '" cy="' + cy + '"/>' +
      '<wp:docPr id="' + id + '" name="Picture ' + id + '"/>' +
      '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      '<pic:pic><pic:nvPicPr><pic:cNvPr id="' + id + '" name="img' + id + '"/><pic:cNvPicPr/></pic:nvPicPr>' +
      '<pic:blipFill><a:blip r:embed="' + rId + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
      '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm>' +
      '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>' +
      '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
  }

  function docRels(rels) {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      (rels || []).map((r) =>
        '<Relationship Id="' + r.id + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image"' +
        ' Target="' + r.target + '"/>').join('') +
      '</Relationships>';
  }

  /**
   * assets: [{url, data:Uint8Array, w, h, ext}] —— 已经从页面抓下来的图片字节
   */
  function build(model, assets) {
    const paras = [];
    const media = [];
    const rels = [];
    const imgMap = {};
    let picId = 0;

    (assets || []).forEach((a) => {
      if (!a || !a.url || !a.data) return;
      if (imgMap[a.url]) return;
      let ext = String(a.ext || 'png').toLowerCase();
      if (ext === 'jpeg') ext = 'jpg';
      if (!/^(png|jpg|gif|webp)$/.test(ext)) ext = 'png';
      picId++;
      const name = 'image' + picId + '.' + ext;
      const rId = 'rIdImg' + picId;
      media.push({ name: 'word/media/' + name, data: a.data });
      rels.push({ id: rId, target: 'media/' + name });

      const w = a.w > 0 ? a.w : 480;
      const h = a.h > 0 ? a.h : 320;
      let cx = Math.round(w * EMU_PER_PX);
      let cy = Math.round(h * EMU_PER_PX);
      if (cx > MAX_CX) { const k = MAX_CX / cx; cx = MAX_CX; cy = Math.round(cy * k); }
      imgMap[a.url] = { rId, cx, cy };
    });

    // 卷头：标题居中、信息行居中
    paras.push(para({ text: model.title || '题目导出', bold: true, size: 36, align: 'center', spaceBefore: 120 }));
    if (model.meta && model.meta.length) {
      model.meta.forEach((m) => paras.push(para({ text: m, size: 18, color: '666666', align: 'center', line: 280 })));
    }

    model.blocks.forEach((b) => {
      if (b.kind === 'section') {
        // 分节标题：比题号大一号、上面留白
        paras.push(para({ text: b.text, bold: true, size: 28, spaceBefore: 360, line: 300 }));
        return;
      }
      if (b.kind === 'note') {
        paras.push(para({ text: b.text, size: 18, color: '888888', spaceBefore: 120 }));
        return;
      }
      // question：题号与题干同一行（跟纸质卷子一致），题号加粗、题干正常
      const head = String(b.head || '').trim();
      const stem = String(b.stem || '').trim();
      if (stem) {
        paras.push(para({ text: head + '  ' + stem, bold: false, size: 22, spaceBefore: 260, line: 320 }));
      } else {
        paras.push(para({ text: head, bold: true, size: 22, spaceBefore: 260, line: 300 }));
      }
      // 题图紧跟在题干后面（跟纸质卷子一致）
      (b.images || []).forEach((im) => {
        const hit = imgMap[im.url];
        if (hit) paras.push(drawImage(hit.rId, hit.cx, hit.cy, 9000 + (++picId)));
      });
      // 两列选项：用制表位把 B/D 顶到右半边（A4 正文宽 9026 twips，一半约 4500）
      // LaTeX 源：公式图片旁边同时留一份可复制的源码
      if (b.latex && b.latex.length) {
        paras.push(para({
          text: 'LaTeX：' + b.latex.map((x) => '$' + x + '$').join('　'),
          size: 18, color: '57606A', font: 'Consolas', spaceBefore: 40
        }));
      }

      (b.rows || []).forEach((r) => paras.push(para({
        text: r.join('\t'),
        indent: 480,
        line: 300,
        tabs: r.length > 1 ? [4500] : null
      })));
      // 答案紧跟题目，缩进与题干对齐、单独留一点白
      (b.answers || []).forEach((a) => paras.push(
        para({ text: a.text, bold: !!a.bold, size: 20, color: a.color || '000000', indent: 240, spaceBefore: 80, line: 300 })
      ));
    });

    const enc = new TextEncoder();
    return g.CXZ_ZIP.make([
      { name: '[Content_Types].xml', data: enc.encode(CONTENT_TYPES) },
      { name: '_rels/.rels', data: enc.encode(RELS) },
      { name: 'word/document.xml', data: enc.encode(documentXml(paras)) },
      { name: 'word/_rels/document.xml.rels', data: enc.encode(docRels(rels)) }
    ].concat(media));
  }

  g.CXZ_DOCX = { build };
})(typeof self !== 'undefined' ? self : window);
