/* .docx → 阅读器用的「块」列表：只认段落、标题级别、表格与列表
 * 不依赖任何库：TikuZip 解出 word/document.xml，DOMParser 读 w:p / w:tbl。
 * 输出 [{lvl:0|1|2|3, text:'…'}]，lvl 0 = 正文，1/2/3 = 标题级别。
 */
(function (g) {
  'use strict';
  var NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

  function kids(node, local) {
    var out = [], n = node.firstChild;
    while (n) { if (n.nodeType === 1 && (!local || n.localName === local)) out.push(n); n = n.nextSibling; }
    return out;
  }

  function attr(node, local) {
    if (!node) return '';
    return node.getAttributeNS(NS, local) || node.getAttribute('w:' + local) || '';
  }

  /* 段落里的文字：w:t、w:tab、w:br、公式 m:t */
  function textOf(p) {
    var out = '';
    (function walk(node) {
      var n = node.firstChild;
      while (n) {
        if (n.nodeType === 1) {
          var ln = n.localName;
          if (ln === 't' || ln === 'instrText') out += n.textContent || '';
          else if (ln === 'tab') out += '\t';
          else if (ln === 'br' || ln === 'cr') out += '\n';
          else if (ln === 'delText') { /* 修订删除的文字不要 */ }
          else walk(n);
        }
        n = n.nextSibling;
      }
    })(p);
    return out.replace(/\u00a0/g, ' ');
  }

  /* 字号（半点）→ 标题级别：38=19pt 标题、30=15pt 章、25=12.5pt 节
   * 很多文档（包括本项目的 md2docx）不用 Heading 样式，只把字加粗放大，
   * 所以样式认不出来时按字号兜底。 */
  function levelOf(p) {
    var pPr = null, ks = kids(p, 'pPr');
    if (ks.length) pPr = ks[0];
    if (pPr) {
      var ps = kids(pPr, 'pStyle')[0];
      var val = attr(ps, 'val');
      var m = /^heading\s*(\d)$/i.exec(val) || /^标题\s*(\d)/.exec(val) || /^(\d)$/.exec(val);
      if (m) return Math.min(3, Math.max(1, parseInt(m[1], 10)));
      var ol = kids(pPr, 'outlineLvl')[0];
      if (ol) {
        var lv = parseInt(attr(ol, 'val'), 10);
        if (!isNaN(lv) && lv < 3) return lv + 1;
      }
    }
    var sizes = p.getElementsByTagNameNS(NS, 'sz');
    var max = 0, i;
    for (i = 0; i < sizes.length; i++) {
      var v = parseInt(attr(sizes[i], 'val'), 10);
      if (!isNaN(v) && v > max) max = v;
    }
    /* sz 是「半点」：38=19pt、30=15pt、25=12.5pt、24=12pt（正文） */
    if (max >= 36) return 1;
    if (max >= 27) return 2;
    if (max >= 25) return 3;
    return 0;
  }

  function tableText(tbl) {
    var rows = [];
    kids(tbl, 'tr').forEach(function (tr) {
      var cells = kids(tr, 'tc').map(function (tc) {
        return kids(tc, 'p').map(textOf).join(' ').replace(/\s+/g, ' ').trim();
      });
      rows.push('| ' + cells.join(' | ') + ' |');
    });
    return rows.join('\n');
  }

  function blocksOf(xmlText) {
    var doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    var body = doc.getElementsByTagNameNS(NS, 'body')[0];
    if (!body) throw new Error('这个 Word 文件里没有正文（word/document.xml 读不出 body）');
    var out = [];
    kids(body).forEach(function (node) {
      if (node.localName === 'p') {
        var t = textOf(node).trim();
        if (t) out.push({ lvl: levelOf(node), text: t });
        return;
      }
      if (node.localName === 'tbl') {
        var tt = tableText(node);
        if (tt) out.push({ lvl: 0, text: tt, table: true });
        return;
      }
      /* 内容控件 / 分节符：把里面的段落展开 */
      if (node.localName === 'sdt') {
        var inner = kids(node, 'sdtContent')[0];
        if (inner) kids(inner).forEach(function (n2) {
          if (n2.localName === 'p') {
            var t2 = textOf(n2).trim();
            if (t2) out.push({ lvl: levelOf(n2), text: t2 });
          } else if (n2.localName === 'tbl') {
            var tt2 = tableText(n2);
            if (tt2) out.push({ lvl: 0, text: tt2, table: true });
          }
        });
      }
    });
    return out;
  }

  /* blocks → {name, chapters:[{title, sections:[{title,text}]}]}
   * 层级自适应：只有一个一级标题 → 当文档名，二级当章、三级当节；
   * 有一堆一级标题 → 一级当章、二级当节。其它更深的级别并进正文。 */
  function toDoc(blocks, name) {
    var cnt = { 1: 0, 2: 0, 3: 0 };
    blocks.forEach(function (b) { if (b.lvl && cnt[b.lvl] != null) cnt[b.lvl]++; });
    var docTitle = '';
    var list = blocks.slice();
    if (cnt[1] === 1 && cnt[2] > 0) {
      for (var i = 0; i < list.length; i++) {
        if (list[i].lvl === 1) { docTitle = list[i].text; list.splice(i, 1); break; }
      }
    }
    var chLevel, secLevel;
    if (cnt[1] === 1 && cnt[2] > 0) { chLevel = 2; secLevel = cnt[3] ? 3 : 0; }
    else if (cnt[1] > 0) { chLevel = 1; secLevel = cnt[2] ? 2 : 0; }
    else if (cnt[2] > 0) { chLevel = 2; secLevel = cnt[3] ? 3 : 0; }
    else { chLevel = 0; secLevel = 0; }

    var chapters = [];
    var cur = { title: '正文', sections: [] };
    chapters.push(cur);
    var sec = null;
    function newSection(title) {
      sec = { title: title || '导语', text: '' };
      cur.sections.push(sec);
    }

    list.forEach(function (b) {
      if (chLevel && b.lvl && b.lvl === chLevel) {
        cur = { title: b.text, sections: [] };
        chapters.push(cur);
        sec = null;
        return;
      }
      if (secLevel && b.lvl && b.lvl === secLevel) { newSection(b.text); return; }
      if (b.lvl && b.lvl < (chLevel || 9) && !chLevel) { /* 没有层级信息：当正文 */ }
      if (!sec) newSection('导语');
      if (b.lvl && b.lvl > (secLevel || 3)) {   /* 更深的标题：单独起一段加粗行 */
        sec.text += (sec.text ? '\n' : '') + '【' + b.text + '】';
        return;
      }
      sec.text += (sec.text ? '\n' : '') + b.text;
    });

    chapters = chapters.filter(function (c) {
      c.sections = c.sections.filter(function (s2) { return s2.text.trim(); });
      return c.sections.length;
    });
    chapters.forEach(function (c) {
      if (!c.sections.length) return;
      /* 章里第一段如果是「导语」，且没有标题，就不要硬加标题 */
    });
    return { name: docTitle || name || '导入的文档', subject: '导入', chapters: chapters };
  }

  function read(u8) {
    return g.TikuZip.read(u8).then(function (zip) {
      var f = zip.files['word/document.xml'];
      if (!f) throw new Error('这个 zip 里没有 word/document.xml，可能不是 .docx');
      var xml = new TextDecoder('utf-8').decode(f);
      return blocksOf(xml);
    });
  }

  g.TikuDocx = { read: read, blocksOf: blocksOf, toDoc: toDoc };
})(window);
