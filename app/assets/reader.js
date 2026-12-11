/* 文档阅读器：内置讲义 + 导入 Word / Markdown，按章、按知识点翻页阅读
 * 数据：app/data/docs/index.json + <id>.json（tools/md2doc.py 生成）
 * 导入：本地保存 localStorage['tiku_docs_v1']；内置的从 data/docs 拉
 */
(function (g) {
  'use strict';
  var C = g.TikuCore;
  var KEY_DOCS = 'tiku_docs_v1';
  var KEY_POS = 'tiku_docpos_v1';
  var KEY_PREF = 'tiku_reader_pref';

  var st = {
    mode: 'list',      /* list | read */
    docId: '',
    idx: null,         /* index.json */
    loading: false,
    err: '',
    pages: [],         /* [{ch, sec, text, part, parts}] */
    page: 0,
    toc: false,        /* 目录抽屉 */
    q: ''              /* 目录过滤词 */
  };

  /* ---------------- 本地存储 ---------------- */
  function readJSON(key, dflt) {
    try {
      var s = localStorage.getItem(key);
      return s ? JSON.parse(s) : dflt;
    } catch (e) { return dflt; }
  }
  function writeJSON(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch (e) { return false; }
  }
  function localDocs() { return readJSON(KEY_DOCS, []); }
  function saveLocalDocs(list) { return writeJSON(KEY_DOCS, list); }
  function positions() { return readJSON(KEY_POS, {}); }
  function pref() { return readJSON(KEY_PREF, { font: 17 }); }
  function setPref(p) { writeJSON(KEY_PREF, p); }

  function docById(id) {
    var list = localDocs();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function fetchDoc(id) {
    var loc = docById(id);
    if (loc) return Promise.resolve(loc);
    return fetch('data/docs/' + encodeURIComponent(id) + '.json').then(function (r) {
      if (!r.ok) throw new Error('讲义文件读不到（' + r.status + '）');
      return r.json();
    });
  }

  function loadIndex() {
    if (st.idx) return Promise.resolve(st.idx);
    st.loading = true;
    return fetch('data/docs/index.json').then(function (r) {
      if (!r.ok) throw new Error('内置讲义目录读不到（' + r.status + '）');
      return r.json();
    }).then(function (list) {
      st.idx = list; st.loading = false;
      return list;
    }).catch(function (e) {
      st.err = e.message || String(e); st.loading = false; st.idx = [];
      return [];
    });
  }

  /* ---------------- 分页 ---------------- */
  var PAGE_CHARS = 520;

  function splitText(text, limit) {
    var out = [], buf = '';
    var paras = String(text || '').split(/\n/);
    paras.forEach(function (ln) {
      if (buf && buf.length + ln.length + 1 > limit) { out.push(buf.replace(/\n+$/, '')); buf = ''; }
      buf += (buf ? '\n' : '') + ln;
      while (buf.length > limit * 1.6) {  /* 超长单段硬切 */
        out.push(buf.slice(0, limit));
        buf = buf.slice(limit);
      }
    });
    if (buf.trim()) out.push(buf);
    return out.length ? out : [''];
  }

  function paginate(doc) {
    var pages = [];
    (doc.chapters || []).forEach(function (ch, ci) {
      (ch.sections || []).forEach(function (sec, si) {
        var parts = splitText(sec.text, PAGE_CHARS);
        parts.forEach(function (t, pi) {
          pages.push({ ch: ci, sec: si, text: t, part: pi, parts: parts.length });
        });
      });
    });
    return pages;
  }

  function secStart(pages, ci, si) {
    for (var i = 0; i < pages.length; i++) if (pages[i].ch === ci && pages[i].sec === si) return i;
    return 0;
  }

  /* ---------------- 渲染：列表 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function listView() {
    var idx = st.idx || [];
    var mine = localDocs();
    var html = '<div class="rd-wrap">' +
      '<div class="rd-head"><h2>文档阅读</h2>' +
      '<span class="hint">内置讲义按章、按知识点翻页看；也能导入自己的 Word</span></div>';

    if (st.err) html += '<div class="notice err">' + esc(st.err) + '</div>';

    html += '<div class="rd-tools">' +
      '<button class="btn primary" data-rd="import">导入 Word / Markdown</button>' +
      '<input type="file" id="rdFile" accept=".docx,.md,.markdown,.txt,.json,.zip" hidden>' +
      '<span class="hint" id="rdImportHint"></span></div>';

    html += '<section class="builtin"><div class="builtin-head"><h2>内置讲义</h2>' +
      '<span class="hint">五科期末复习资料，与题库同源</span></div><div class="builtin-list">' +
      (idx.length ? idx.map(function (d) {
        return '<button class="builtin-item" data-rd="open" data-id="' + esc(d.id) + '">' +
          '<b>' + rich(d.name) + '</b>' +
          '<span>' + d.chapters + ' 章 · ' + d.sections + ' 个知识点 · 约 ' + Math.round(d.chars / 100) / 10 + ' 千字</span>' +
          '<i>点一下开始读</i></button>';
      }).join('') : '<div class="empty">' + (st.loading ? '正在读目录…' : '没有内置讲义') + '</div>') +
      '</div></section>';

    html += '<section class="builtin"><div class="builtin-head"><h2>我导入的文档</h2>' +
      '<span class="hint">存在本机浏览器里，不上传</span></div><div class="builtin-list">' +
      (mine.length ? mine.map(function (d) {
        return '<div class="builtin-item rd-mine">' +
          '<button class="rd-open" data-rd="open" data-id="' + esc(d.id) + '">' +
          '<b>' + esc(d.name) + '</b>' +
          '<span>' + (d.chapters || []).length + ' 章 · ' + (d.sections || 0) + ' 个知识点</span></button>' +
          '<div class="rd-mine-acts">' +
          '<button class="mini" data-rd="rename" data-id="' + esc(d.id) + '">改名</button>' +
          '<button class="mini danger" data-rd="del" data-id="' + esc(d.id) + '">删除</button>' +
          '</div></div>';
      }).join('') : '<div class="empty">还没有导入的文档</div>') +
      '</div></section></div>';
    return html;
  }

  /* ---------------- 渲染：阅读页 ---------------- */
  /* 中文之间换行不断行；英文之间补一个空格 —— 源文件是硬换行的，直接 <br> 会把句子切碎 */
  function joinLines(a, b) {
    if (!a) return b || '';
    if (!b) return a;
    var x = a.slice(-1), y = b.charAt(0);
    var cjk = /[\u3000-\u9fff\uff00-\uffef]/;
    return a + (cjk.test(x) || cjk.test(y) ? '' : ' ') + b;
  }

  function cells(line) {
    return line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(function (c) { return c.trim(); });
  }

  function tableHtml(rows) {
    /* 去掉 | --- | :---: | 这种分隔行 */
    var body = rows.filter(function (r) {
      var cs = cells(r);
      return !cs.every(function (c) { return /^:?-{2,}:?$/.test(c); });
    });
    var head = body.length ? body[0] : '';
    var rest = body.slice(1);
    var h = '<div class="rd-tw"><table class="rd-table">';
    if (head) h += '<thead><tr>' + cells(head).map(function (c) { return '<th>' + rich(c) + '</th>'; }).join('') + '</tr></thead>';
    h += '<tbody>' + rest.map(function (r) {
      return '<tr>' + cells(r).map(function (c) { return '<td>' + rich(c) + '</td>'; }).join('') + '</tr>';
    }).join('') + '</tbody></table></div>';
    return h;
  }

  /* 颜色标记：讲义里写【重点】【易错】… 就直接染成对应颜色 */
  var MARKS = { '重点': 'key', '易错': 'warn', '易混': 'mix', '记忆': 'mem', '拓展': 'ext', '考点': 'key',
    '注意': 'warn', '技巧': 'ext', '口诀': 'mem', '例题': 'ext', '解': 'mem', '答': 'mem',
    '提示': 'warn', '补充': 'ext', '结论': 'ext', '小结': 'ext', '辨析': 'mix' };

  /* 行内 markdown：`code`、**粗体**、*斜体*、==高亮==、【重点】，公式交给 C.mixHtml */
  function mdEsc(s) {
    var toks = [];
    function keep(html) { toks.push(html); return '\u0001' + (toks.length - 1) + '\u0001'; }
    var t = String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    t = t.replace(/`([^`]+)`/g, function (_, x) { return keep('<code>' + x + '</code>'); });
    t = t.replace(/\*\*([^*]+)\*\*/g, function (_, x) { return keep('<strong>' + x + '</strong>'); });
    t = t.replace(/(^|[^*])\*([^*\s][^*]{0,80}?)\*/g, function (_, p1, x) { return p1 + keep('<em>' + x + '</em>'); });
    t = t.replace(/==([^=]{1,120})==/g, function (_, x) { return keep('<mark>' + x + '</mark>'); });
    t = t.replace(/【([^】]{1,4})】/g, function (m, w) {
      var k = MARKS[w];
      return k ? keep('<span class="mk mk-' + k + '">' + w + '</span>') : m;
    });
    return t.replace(/\u0001(\d+)\u0001/g, function (_, i) { return toks[Number(i)] || ''; });
  }

  /* 段落文本 → HTML：公式段原样交给 mixHtml，其余走 markdown */
  function rich(text) {
    var s0 = String(text == null ? '' : text);
    var out = '', last = 0, m;
    var re = /\$\$[\s\S]+?\$\$|\$[^$]+?\$/g;
    while ((m = re.exec(s0))) {
      out += mdEsc(s0.slice(last, m.index)) + C.mixHtml(m[0]);
      last = m.index + m[0].length;
    }
    out += mdEsc(s0.slice(last));
    return out;
  }

  function markOf(raw) {
    var m = /^\s*【([^】]{1,4})】/.exec(raw);
    return m && MARKS[m[1]] ? MARKS[m[1]] : '';
  }

  function paraHtml(text) {
    var lines = String(text || '').split('\n');
    var blocks = [];   /* {kind:'p'|'li'|'oli'|'q'|'tbl'|'h'|'hr', text:[], level:n} */
    var cur = null;
    function push(kind, level) {
      cur = { kind: kind, text: [], level: level || 0 };
      blocks.push(cur);
      return cur;
    }
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      var t = ln.trim();
      if (!t) { cur = null; continue; }
      if (/^\|/.test(t)) {          /* 表格：连续 | 行合成一张表 */
        var rows = [];
        while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(lines[i].trim()); i++; }
        i--;
        blocks.push({ kind: 'tbl', rows: rows });
        cur = null;
        continue;
      }
      if (/^#{1,6}\s+/.test(t)) {   /* 页内标题（md 直接导入时会遇上） */
        var lv = t.match(/^#+/)[0].length;
        blocks.push({ kind: 'h', level: lv, text: [t.replace(/^#{1,6}\s+/, '')] });
        cur = null;
        continue;
      }
      if (/^([-*_]\s*){3,}$/.test(t)) { blocks.push({ kind: 'hr' }); cur = null; continue; }
      if (/^\s*[-*+]\s+/.test(ln)) { push('li').text.push(ln.replace(/^\s*[-*+]\s+/, '')); continue; }
      if (/^\s*\d+[.、)]\s+/.test(ln)) { push('oli').text.push(ln.replace(/^\s*\d+[.、)]\s+/, '')); continue; }
      if (/^\s*>\s?/.test(ln)) { push('q').text.push(ln.replace(/^\s*>\s?/, '')); continue; }
      if (cur && cur.kind !== 'tbl' && cur.kind !== 'h' && cur.kind !== 'hr') cur.text.push(t);
      else push('p').text.push(t);
    }
    return blocks.map(function (b) {
      if (b.kind === 'tbl') return tableHtml(b.rows);
      if (b.kind === 'hr') return '<hr class="rd-hr">';
      var raw = b.text.reduce(joinLines, '');
      if (b.kind === 'h') return '<h3 class="rd-h lv' + b.level + '">' + rich(raw) + '</h3>';
      var mk = markOf(raw);
      if (b.kind === 'li') return '<div class="rd-li' + (mk ? ' li-' + mk : '') + '">• ' + rich(raw) + '</div>';
      if (b.kind === 'oli') return '<div class="rd-li num' + (mk ? ' li-' + mk : '') + '">' + rich(raw) + '</div>';
      if (b.kind === 'q') return '<blockquote>' + rich(raw) + '</blockquote>';
      if (mk) return '<p class="rd-p p-' + mk + '">' + rich(raw) + '</p>';
      return '<p>' + rich(raw) + '</p>';
    }).join('');
  }

  function readView(doc) {
    var pages = st.pages;
    var pg = pages[st.page] || pages[0];
    if (!pg) return '<div class="empty">这份文档没有正文</div>';
    var ch = doc.chapters[pg.ch] || { title: '' };
    var sec = (ch.sections || [])[pg.sec] || { title: '' };
    var pct = pages.length > 1 ? Math.round((st.page + 1) / pages.length * 100) : 100;
    var fs = pref().font || 17;

    var html = '<div class="reader" data-font="' + fs + '">' +
      '<div class="rd-bar">' +
      '<button class="mini" data-rd="back">← 书架</button>' +
      '<div class="rd-title"><b>' + rich(doc.name) + '</b>' +
      '<span>' + rich(ch.title) + (sec.title ? ' · ' + rich(sec.title) : '') +
      (pg.parts > 1 ? ' · ' + (pg.part + 1) + '/' + pg.parts : '') + '</span></div>' +
      '<button class="mini" data-rd="toc">目录</button>' +
      '<button class="mini" data-rd="font" data-v="-1">A-</button>' +
      '<button class="mini" data-rd="font" data-v="1">A+</button>' +
      '</div>';

    if (st.toc) html += tocPanel(doc, pg);

    html += '<article class="rd-page" style="font-size:' + fs + 'px">' + paraHtml(pg.text) + '</article>';

    html += '<div class="rd-foot">' +
      '<button class="btn" data-rd="prev"' + (st.page <= 0 ? ' disabled' : '') + '>上一页</button>' +
      '<div class="rd-prog"><div class="bar"><i style="width:' + pct + '%"></i></div>' +
      '<span>' + (st.page + 1) + ' / ' + pages.length + ' 页 · ' + pct + '%</span></div>' +
      '<button class="btn primary" data-rd="next"' + (st.page >= pages.length - 1 ? ' disabled' : '') + '>下一页</button>' +
      '</div></div>';
    return html;
  }

  function tocPanel(doc, pg) {
    var q = st.q.trim();
    var rows = '';
    (doc.chapters || []).forEach(function (c, ci) {
      var secs = (c.sections || []).map(function (s, si) {
        var hit = !q || (c.title + s.title).indexOf(q) >= 0;
        if (!hit) return '';
        var on = (ci === pg.ch && si === pg.sec) ? ' on' : '';
        return '<button class="toc-sec' + on + '" data-rd="go" data-c="' + ci + '" data-s="' + si + '">' +
          rich(s.title || '（无标题）') + '</button>';
      }).join('');
      if (!secs) return;
      rows += '<div class="toc-ch"><div class="toc-ch-t">' + C.mixHtml(c.title) + '</div>' + secs + '</div>';
    });
    return '<aside class="rd-toc">' +
      '<div class="toc-head"><input id="rdQ" class="input" placeholder="搜章节 / 知识点" value="' + esc(st.q) + '">' +
      '<button class="mini" data-rd="toc">收起</button></div>' +
      '<div class="toc-body">' + (rows || '<div class="empty">没有匹配的章节</div>') + '</div></aside>';
  }

  function page() {
    if (st.mode === 'read') {
      var doc = st.doc;
      if (!doc) return listView();
      return readView(doc);
    }
    return listView();
  }

  /* ---------------- 行为 ---------------- */
  function open(id, goto) {
    var d = docById(id);
    var ready = d ? Promise.resolve(d) : fetchDoc(id);
    return ready.then(function (doc) {
      doc.sections = (doc.chapters || []).reduce(function (n, c) { return n + (c.sections || []).length; }, 0);
      st.doc = doc; st.docId = id;
      st.pages = paginate(doc);
      var pos = positions()[id];
      st.page = goto != null ? goto : (pos && pos.i < st.pages.length ? pos.i : 0);
      st.mode = 'read'; st.toc = false;
      render();
    }).catch(function (e) {
      toastErr('打开失败：' + (e.message || e));
    });
  }

  function savePos() {
    var p = positions();
    p[st.docId] = { i: st.page, at: Date.now() };
    writeJSON(KEY_POS, p);
  }

  function turn(delta) {
    var n = st.page + delta;
    if (n < 0 || n >= st.pages.length) return;
    st.page = n; savePos(); render(); scrollTop();
  }

  function scrollTop() {
    var app = document.getElementById('app');
    if (app) app.scrollTop = 0;
    var pg = document.querySelector('.rd-page');
    if (pg) pg.scrollTop = 0;
  }

  function toastErr(msg) {
    if (g.TK && typeof g.TK.toast === 'function') { g.TK.toast(msg, 'err'); return; }
    alert(msg);
  }
  function toastOk(msg) {
    if (g.TK && typeof g.TK.toast === 'function') { g.TK.toast(msg); return; }
  }

  var render = function () {};

  /* ---------------- 导入 ---------------- */
  function importFile(file) {
    var hint = document.getElementById('rdImportHint');
    var name = (file.name || '').replace(/\.(docx|md|markdown|txt|json|zip)$/i, '');
    if (hint) hint.textContent = '正在解析 ' + file.name + '…';
    var lower = (file.name || '').toLowerCase();
    var done = function (doc) {
      doc.id = 'u' + Date.now().toString(36) + Math.floor(Math.random() * 1000).toString(36);
      doc.builtin = false;
      doc.importedAt = new Date().toISOString().slice(0, 10);
      var list = localDocs();
      list.unshift(doc);
      if (!saveLocalDocs(list)) { toastErr('本机存储写不进去（可能是隐私模式或空间满了）'); return; }
      st.mode = 'list';
      render();
      open(doc.id);
    };
    var fail = function (e) {
      if (hint) hint.textContent = '';
      toastErr('导入失败：' + (e && e.message ? e.message : e));
    };

    if (/\.zip$/.test(lower)) {
      var frz = new FileReader();
      frz.onload = function () {
        try {
          bundleFromZip(new Uint8Array(frz.result), name).then(function (r) {
            if (!r.doc && !r.bank) throw new Error('压缩包里没找到 .md / .docx / 题库 .json');
            var parts = [];
            if (r.bank) {
              var b = (g.TK && g.TK.importBank) ? g.TK.importBank(r.bank, name) : null;
              if (b) parts.push('题库「' + b.name + '」' + b.questions.length + ' 题');
            }
            if (r.doc) { done(r.doc); parts.push('讲义 ' + (r.doc.name || name)); }
            else { st.mode = 'list'; render(); }
            if (hint) hint.textContent = '';
            toastOk('已导入：' + parts.join(' + '));
          }).catch(fail);
        } catch (e) { fail(e); }
      };
      frz.onerror = function () { fail(new Error('文件读不出来')); };
      frz.readAsArrayBuffer(file);
      return;
    }

    if (lower.slice(-5) === '.json' || lower.slice(-4) === '.txt' || /\.(md|markdown)$/.test(lower)) {
      var fr = new FileReader();
      fr.onload = function () {
        try {
          var text = String(fr.result || '');
          if (lower.slice(-5) === '.json') {
            var raw = JSON.parse(text);
            var doc = normalizeDoc(raw, name);
            done(doc);
            return;
          }
          var doc2 = mdToDoc(text, name);
          done(doc2);
        } catch (e) { fail(e); }
      };
      fr.onerror = function () { fail(new Error('文件读不出来')); };
      fr.readAsText(file, 'utf-8');
      return;
    }

    var fr2 = new FileReader();
    fr2.onload = function () {
      try {
        var u8 = new Uint8Array(fr2.result);
        g.TikuDocx.read(u8).then(function (blocks) {
          var doc = g.TikuDocx.toDoc(blocks, name);
          if (!doc.chapters.length) throw new Error('没解析出正文，可能是扫描件或整篇都在文本框里');
          done(doc);
        }).catch(fail);
      } catch (e) { fail(e); }
    };
    fr2.onerror = function () { fail(new Error('文件读不出来')); };
    fr2.readAsArrayBuffer(file);
  }

  /* 课程包：一个 zip 里放 .md/.docx 讲义 + 题库 .json，解出来一起导入 */
  function bundleFromZip(u8, baseName) {
    if (!g.TikuZip) return Promise.reject(new Error('解压模块没加载'));
    return g.TikuZip.read(u8).then(function (zip) {
      var names = (zip.names || []).filter(function (n) {
        return n && !/__MACOSX/.test(n) && !/\/$/.test(n) && !/^\._/.test(n.split('/').pop());
      });
      var docP = null, bankRaw = null;
      names.forEach(function (n) {
        var low = n.toLowerCase();
        var bytes = zip.files[n];
        if (!bytes || !bytes.length) return;
        if (/\.json$/.test(low)) {
          try {
            var obj = JSON.parse(new TextDecoder('utf-8').decode(bytes));
            if (obj && obj.questions && obj.questions.length) bankRaw = obj;
            else if (obj && obj.chapters) docP = Promise.resolve(normalizeDoc(obj, baseName));
          } catch (e) { /* 不是 JSON 就跳过 */ }
        } else if (/\.(md|markdown|txt)$/.test(low)) {
          docP = Promise.resolve(mdToDoc(new TextDecoder('utf-8').decode(bytes), baseName));
        } else if (/\.docx$/.test(low) && g.TikuDocx) {
          docP = g.TikuDocx.read(bytes).then(function (blocks) { return g.TikuDocx.toDoc(blocks, baseName); });
        }
      });
      return Promise.resolve(docP).then(function (doc) {
        if (doc && !(doc.chapters || []).length) doc = null;
        return { doc: doc, bank: bankRaw };
      });
    });
  }

  /* 简易 markdown → doc（只认 # ## ###、普通段落、表格与列表行） */
  function mdToDoc(text, name) {
    var chapters = [], ch = null, sec = null;
    String(text).split('\n').forEach(function (line) {
      var h1 = /^#\s+(.+)$/.exec(line);
      if (h1 && !chapters.length && !ch) { name = h1[1].trim(); return; }
      if (/^###\s+/.test(line)) {
        sec = { title: line.replace(/^###\s+/, '').trim(), text: '' };
        if (!ch) { ch = { title: '前言', sections: [] }; chapters.push(ch); }
        ch.sections.push(sec); return;
      }
      if (/^##\s+/.test(line)) {
        ch = { title: line.replace(/^##\s+/, '').trim(), sections: [] };
        chapters.push(ch); sec = null; return;
      }
      if (/^#\s+/.test(line)) return;
      if (!ch) { ch = { title: '前言', sections: [] }; chapters.push(ch); }
      if (!sec) { sec = { title: '导语', text: '' }; ch.sections.push(sec); }
      sec.text += (sec.text ? '\n' : '') + line;
    });
    chapters.forEach(function (c) {
      c.sections = c.sections.filter(function (s) { return s.text.trim(); });
    });
    return { name: name || '导入的文档', subject: '导入', chapters: chapters.filter(function (c) { return c.sections.length; }) };
  }

  function normalizeDoc(raw, name) {
    if (!raw || !raw.chapters) throw new Error('这个 JSON 不是讲义格式（缺 chapters）');
    return {
      name: raw.name || name || '导入的文档',
      subject: raw.subject || '导入',
      chapters: raw.chapters.map(function (c) {
        return {
          title: c.title || '未命名章',
          sections: (c.sections || []).map(function (s) {
            return { title: s.title || '未命名节', text: String(s.text || '') };
          })
        };
      })
    };
  }

  /* ---------------- 事件 ---------------- */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-rd]');
    if (!t) return;
    var act = t.getAttribute('data-rd');
    switch (act) {
      case 'import': {
        var f = document.getElementById('rdFile');
        if (f) f.click();
        break;
      }
      case 'open':
        open(t.getAttribute('data-id'));
        break;
      case 'back':
        st.mode = 'list'; st.toc = false; savePos(); render();
        break;
      case 'prev': turn(-1); break;
      case 'next': turn(1); break;
      case 'toc':
        st.toc = !st.toc; render();
        break;
      case 'font': {
        var p = pref();
        p.font = Math.min(26, Math.max(13, (p.font || 17) + parseInt(t.getAttribute('data-v'), 10)));
        setPref(p); render();
        break;
      }
      case 'go': {
        var ci = parseInt(t.getAttribute('data-c'), 10), si = parseInt(t.getAttribute('data-s'), 10);
        st.page = secStart(st.pages, ci, si); st.toc = false; savePos(); render(); scrollTop();
        break;
      }
      case 'rename': {
        var id = t.getAttribute('data-id');
        var list = localDocs(), d = null;
        list.forEach(function (x) { if (x.id === id) d = x; });
        if (!d) break;
        var nn = prompt('文档名称', d.name);
        if (nn == null) break;
        nn = String(nn).trim();
        if (!nn) break;
        d.name = nn;
        saveLocalDocs(list); render();
        break;
      }
      case 'del': {
        var id2 = t.getAttribute('data-id');
        var list2 = localDocs();
        var d2 = null;
        list2.forEach(function (x) { if (x.id === id2) d2 = x; });
        if (!d2) break;
        if (!confirm('删除《' + d2.name + '》？删了以后本机就没有这份文档了。')) break;
        saveLocalDocs(list2.filter(function (x) { return x.id !== id2; }));
        var p2 = positions(); delete p2[id2]; writeJSON(KEY_POS, p2);
        render();
        break;
      }
      default: break;
    }
  });

  document.addEventListener('change', function (e) {
    if (e.target && e.target.id === 'rdFile' && e.target.files && e.target.files[0]) {
      var f = e.target.files[0];
      e.target.value = '';
      importFile(f);
    }
  });

  document.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'rdQ') {
      st.q = e.target.value;
      var pos = e.target.selectionStart;
      render();
      var el = document.getElementById('rdQ');
      if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (err) {} }
    }
  });

  /* 键盘翻页 */
  document.addEventListener('keydown', function (e) {
    if (st.mode !== 'read') return;
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') { turn(1); e.preventDefault(); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { turn(-1); e.preventDefault(); }
  });

  g.TikuReader = {
    page: page,
    render: function (fn) { render = fn || function () {}; },
    mount: function () {
      /* 由 app.js 在 render 时调用：先拉目录，再画 */
      if (!st.idx) loadIndex().then(function () { render(); });
      return page();
    },
    open: open,
    importBundle: function (file) { importFile(file); },
    state: st
  };
})(window);
