/* 刷题宝典 · 练习、模拟考、编辑器
 * 依赖 app.js 暴露的 window.TK 与 bank-core.js 的判分逻辑。
 */
(function () {
  'use strict';

  var C = window.TikuCore;
  var TK = window.TK;
  var esc = TK.esc;
  /* 公式混排：$…$ 交给 TikuCore 渲染，非公式部分照旧转义 */
  var M = function (t) { return C.mixHtml(t); };

  /* 当前作答会话；离开练习页不清空，只有交卷/退出才结束 */
  var S = null;
  var timer = null;
  /* 「出分后再翻到下一题」的延时器：切题/退出/交卷时要清掉 */
  var pendingNext = null;
  var AUTO_NEXT_MS = 1100;
  function cancelPendingNext() { if (pendingNext) { clearTimeout(pendingNext); pendingNext = null; } }

  /* ---------------- 暂时退出 / 接着做 ----------------
   * 存在 localStorage 的 tiku_sess_v1 里，按题库 id 一份：题号、已答、已判、剩余时间。
   * 交卷或「放弃本次」才删；刷新页面、关掉浏览器都还在。 */
  var SESS_KEY = 'tiku_sess_v1';
  function sessAll() {
    try { return JSON.parse(localStorage.getItem(SESS_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function sessPut(bankId, v) {
    var all = sessAll();
    if (v) all[bankId] = v; else delete all[bankId];
    try { localStorage.setItem(SESS_KEY, JSON.stringify(all)); } catch (e) { /* 无痕模式写不进去就算了 */ }
  }
  function saveSession() {
    if (!S || S.submitted) return;
    sessPut(S.bankId, {
      ids: S.questions.map(function (q) { return q.id; }),
      idx: S.idx, answers: S.answers, judged: S.judged,
      mode: S.mode, feedback: S.feedback,
      startedAt: S.startedAt, remainMs: S.deadline ? Math.max(0, S.deadline - Date.now()) : 0,
      usedMs: elapsedMs(),
      seed: S.seed, chapters: S.chapters, tags: S.tags, diffs: S.diffs,
      at: Date.now()
    });
  }
  /* 实际用时：只算真正在作答页上的时间（暂时退出时已累计进 activeMs） */
  function elapsedMs() {
    if (!S) return 0;
    return (Number(S.activeMs) || 0) + (S.activeSince ? Math.max(0, Date.now() - S.activeSince) : 0);
  }
  function ageText(ms) {
    var d = Math.max(0, Date.now() - (ms || 0));
    if (d < 60000) return '刚刚';
    if (d < 3600000) return Math.round(d / 60000) + ' 分钟前';
    if (d < 86400000) return Math.round(d / 3600000) + ' 小时前';
    return Math.round(d / 86400000) + ' 天前';
  }
  TK.savedSession = function (bankId) {
    var v = sessAll()[bankId];
    if (!v || !v.ids || !v.ids.length) return null;
    return v;
  };
  TK.dropSession = function (bankId) { sessPut(bankId, null); };
  TK.resumeSession = function (bankId) {
    var v = TK.savedSession(bankId);
    if (!v || !bank(bankId)) return false;
    TK.startSession({
      bankId: bankId, ids: v.ids, mode: v.mode, feedback: v.feedback, order: 'seq',
      seed: v.seed, chapters: v.chapters, tags: v.tags, diffs: v.diffs, resume: v
    });
    return true;
  };

  function bank(id) { return TK.bankById(id); }
  function typeLabel(t) { return (C.TYPES[t] || { label: t }).label; }

  /* ---------------- 开始前的配置页 ---------------- */

  TK.startConfig = function (mode, bankId) {
    var b = bank(bankId);
    if (!b) return;
    var p = TK.state().prefs;
    var idx = b.index || C.buildIndex(b.questions);
    var chs = idx.chapters || [];
    var tgs = idx.tags || [];
    var chipList = function (list, attr, prefix) {
      if (!list.length) return '<p class="hint">这个题库还没标' + prefix + '，可以在「编辑题库」里补。</p>';
      return '<div class="chips" data-pick="' + attr + '">' + list.map(function (x) {
        return '<button class="chip-pick" data-v="' + esc(x.name) + '">' + esc(x.name) +
          '<i>' + x.n + '</i></button>';
      }).join('') + '</div>';
    };

    var saved = TK.savedSession(bankId);
    var resumeBox = '';
    if (saved && saved.mode === mode) {
      var doneSaved = Object.keys(saved.answers || {}).filter(function (k) {
        var a = saved.answers[k];
        return a && ((a.keys && a.keys.length) || a.judge || (a.text || []).some(function (x) { return String(x || '').trim(); }));
      }).length;
      resumeBox = '<div class="field resume-box"><label>上次没做完</label>' +
        '<p class="hint">第 ' + Math.min(saved.ids.length, (Number(saved.idx) || 0) + 1) + ' / ' + saved.ids.length + ' 题 · 已答 ' +
        doneSaved + ' 题 · ' + ageText(saved.at) + (saved.remainMs ? ' · 还剩 ' + C.fmtDuration(saved.remainMs) : '') + '</p>' +
        '<div class="row"><button class="btn pri" data-act="resume" data-id="' + esc(bankId) + '">继续上次</button>' +
        '<button class="btn ghost" data-act="resumeDrop" data-id="' + esc(bankId) + '">清掉这份进度</button></div></div>';
    }
    TK.modal(mode === 'recite' ? '背诵模式' : (mode === 'exam' ? '模拟考试' : '开始练习'),
      '<p class="hint">' + esc(b.name) + ' · 共 ' + b.questions.length + ' 题</p>' + resumeBox +
      '<div class="field"><label>章节 · 可多选（不选 = 全都要）</label>' +
      (chs.length ? chipList(chs, 'ch', '章节') : '') +
      (chs.length ? '<div class="row"><button class="btn sm ghost" data-act="pickAll" data-scope="ch">全选</button>' +
        '<button class="btn sm ghost" data-act="pickNone" data-scope="ch">清空</button></div>' : '') +
      '</div>' +
      '<div class="field"><label>知识点 · 可多选（不选 = 全都要）</label>' +
      (tgs.length ? chipList(tgs, 'tg', '知识点') : '') +
      (tgs.length ? '<div class="row"><button class="btn sm ghost" data-act="pickAll" data-scope="tg">全选</button>' +
        '<button class="btn sm ghost" data-act="pickNone" data-scope="tg">清空</button></div>' : '') +
      '</div>' +
      (function () {
        var dfs = idx.diffs || [];
        if (!dfs.length) return '';
        return '<div class="field"><label>难度 · 可多选（不选 = 全都要）</label>' +
          '<div class="chips" data-pick="df">' + dfs.map(function (d) {
            return '<button class="chip-pick d-' + d.key + '" data-v="' + d.key + '">' + esc(d.label) +
              '<i>' + d.n + '</i></button>';
          }).join('') + '</div>' +
          '<div class="row"><button class="btn sm ghost" data-act="pickAll" data-scope="df">全选</button>' +
          '<button class="btn sm ghost" data-act="pickNone" data-scope="df">清空</button></div></div>';
      })() +
      '<div class="field"><label>按题型选题（0 = 不选这类）</label>' +
      '<div class="cnt-list">' + C.TYPE_ORDER.map(function (k) {
        var n = b.counts[k] || 0;
        return '<div class="cnt' + (n ? '' : ' none') + '" data-type="' + k + '">' +
          '<span class="chip t-' + k + '">' + C.TYPES[k].label + '</span>' +
          '<div class="stepper">' +
          '<button class="stp" data-step="-1" data-t="' + k + '" type="button" aria-label="少一道">' + (TK.ICON ? TK.ICON.minus : '\u2212') + '</button>' +
          '<input type="number" inputmode="numeric" min="0" max="' + n + '" step="1" class="num" id="cfg-' + k + '" value="' +
            Math.max(0, Math.min(p.counts[k] || 0, n)) + '">' +
          '<button class="stp" data-step="1" data-t="' + k + '" type="button" aria-label="多一道">' + (TK.ICON ? TK.ICON.plus : '\uff0b') + '</button>' +
          '</div>' +
          '<button class="stp dice" data-rnd="' + k + '" type="button" aria-label="这一类随机一个数">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="9" cy="9" r="1.3" fill="currentColor"/><circle cx="15" cy="15" r="1.3" fill="currentColor"/><circle cx="15" cy="9" r="1.3" fill="currentColor"/><circle cx="9" cy="15" r="1.3" fill="currentColor"/></svg></button>' +
          '<span class="cap">/ ' + n + '</span></div>';
      }).join('') + '</div>' +
      '<div class="row"><button class="btn sm ghost" data-act="cntOne">各一题</button>' +
      '<button class="btn sm ghost" data-act="cntFull">按题量填满</button>' +
      '<button class="btn sm ghost" data-act="cntRand">四类随机</button>' +
      '<button class="btn sm ghost" data-act="cntZero">清空</button></div>' +
      '<p class="hint">每行右边那颗骰子是「这一类在 0 ~ 上限之间随机取一个数」；四类随机就是四类各自摇一次。</p>' +
      '<p class="hint" id="cfgPool">符合条件：' + b.questions.length + ' 题</p></div>' +
      '<div class="field"><label>顺序</label><div class="segbar" id="cfgOrder">' +
      '<button class="seg' + (p.order !== 'seq' ? ' on' : '') + '" data-opt="order" data-v="random">随机</button>' +
      '<button class="seg' + (p.order === 'seq' ? ' on' : '') + '" data-opt="order" data-v="seq">按原顺序</button></div></div>' +
      (mode === 'recite' ? '' :
        '<div class="field"><label>判分方式</label><div class="segbar" id="cfgFb">' +
        '<button class="seg' + (p.feedback === 'per' ? ' on' : '') + '" data-opt="feedback" data-v="per">做一题看一题</button>' +
        '<button class="seg' + (p.feedback === 'end' ? ' on' : '') + '" data-opt="feedback" data-v="end">交卷后统一</button></div></div>') +
      '<div class="field"><label>限时（分钟，0 = 不限）</label>' +
      '<input type="number" min="0" max="600" class="num" id="cfgLimit" value="' + (p.limitMin || 0) + '"></div>' +
      '<div class="field"><label>随机种子（填同一串 → 同一套题）</label>' +
      '<div class="row"><input class="input" id="cfgSeed" placeholder="留空 = 每次都不一样" value="' + esc(p.seed || '') + '">' +
      '<button class="btn sm" id="seedNew">生成</button><button class="btn sm" id="seedCopy">复制</button>' +
      '<button class="btn sm" id="seedPaste">粘贴</button></div>' +
      '<p class="hint">把种子连同成绩一起发给同学，他粘进去就能做到同一套题。</p></div>',
      '<button class="btn ghost" data-act="closeModal">取消</button>' +
      '<button class="btn pri" id="cfgGo">开始</button>');

    var opt = { order: p.order || 'random', feedback: mode === 'recite' ? 'per' : (p.feedback || 'per') };
    window.__cfgNoCount = mode === 'recite';

    function picked(scope) {
      return Array.prototype.slice.call(document.querySelectorAll('[data-pick="' + scope + '"] .chip-pick.on'))
        .map(function (x) { return x.getAttribute('data-v'); });
    }
    function poolList() {
      return C.filterQuestions(b.questions, { chapters: picked('ch'), tags: picked('tg'), diffs: picked('df') });
    }
    function readCounts() {
      var c = {};
      C.TYPE_ORDER.forEach(function (k) {
        var el = document.getElementById('cfg-' + k);
        c[k] = el ? Math.max(0, Math.floor(Number(el.value) || 0)) : 0;
      });
      return c;
    }
    /* 题量永远不得超过池子里现存的题：输入大了就压回去，并说明压到几 */
    function poolNow(silent) {
      var list = poolList();
      var avail = C.countTypes(list);
      var over = [];
      C.TYPE_ORDER.forEach(function (k) {
        var input = document.getElementById('cfg-' + k);
        if (!input) return;
        var max = avail[k] || 0;
        input.setAttribute('max', max);
        input.title = '这一类现在有 ' + max + ' 题（题库里一共 ' + (b.counts[k] || 0) + ' 题）';
        var row = input.closest('.cnt');
        if (row) row.classList.toggle('none', !max);
        var cap = row && row.querySelector('.cap');
        if (cap) cap.textContent = '/ ' + max;
        var v = Math.floor(Number(input.value) || 0);
        if (v > max) { input.value = max; over.push(C.TYPES[k].label + '最多 ' + max); }
        if (v < 0) input.value = 0;
      });
      var got = C.clampCounts(readCounts(), list);
      var el = document.getElementById('cfgPool');
      if (el) {
        el.textContent = '符合条件：' + list.length + ' / ' + b.questions.length + ' 题' +
          (got.total ? ' · 已选合计 ' + got.total + ' 题' : ' · 还没选题量');
      }
      var go = document.getElementById('cfgGo');
      if (go) {
        var block = !got.total && !window.__cfgNoCount;
        go.disabled = block;
        go.classList.toggle('is-off', block);
        if (block) go.setAttribute('disabled', 'disabled'); else go.removeAttribute('disabled');
      }
      if (over.length && !silent) TK.toast(over.join('，'), 'warn');
      return list;
    }
    document.querySelectorAll('#modalWrap [data-pick] .chip-pick').forEach(function (btn) {
      btn.onclick = function () { btn.classList.toggle('on'); poolNow(); };
    });
    document.querySelectorAll('#modalWrap [data-act="pickAll"], #modalWrap [data-act="pickNone"]').forEach(function (btn) {
      btn.onclick = function () {
        var scope = btn.getAttribute('data-scope');
        var all = btn.getAttribute('data-act') === 'pickAll';
        document.querySelectorAll('[data-pick="' + scope + '"] .chip-pick').forEach(function (x) {
          x.classList.toggle('on', all);
        });
        poolNow();
      };
    });
    document.querySelectorAll('#modalWrap .stp').forEach(function (btn) {
      btn.onclick = function () {
        var k = btn.getAttribute('data-t');
        var input = document.getElementById('cfg-' + k);
        if (!input) return;
        var max = Math.floor(Number(input.getAttribute('max')) || 0);
        var v = Math.floor(Number(input.value) || 0) + Number(btn.getAttribute('data-step'));
        input.value = Math.max(0, Math.min(max, v));
        poolNow(true);
      };
    });
    document.querySelectorAll('#modalWrap .stp.dice').forEach(function (btn) {
      btn.onclick = function () {
        var k = btn.getAttribute('data-rnd');
        var input = document.getElementById('cfg-' + k);
        if (!input) return;
        var max = Math.floor(Number(input.getAttribute('max')) || 0);
        input.value = max ? Math.floor(Math.random() * (max + 1)) : 0;
        poolNow(true);
      };
    });
    C.TYPE_ORDER.forEach(function (k) {
      var input = document.getElementById('cfg-' + k);
      if (!input) return;
      input.oninput = function () {
        var max = Math.floor(Number(input.getAttribute('max')) || 0);
        var v = Math.floor(Number(input.value) || 0);
        if (v > max) { input.value = max; TK.toast(C.TYPES[k].label + '最多 ' + max + ' 题（题库里就这么多）', 'warn'); }
        if (v < 0) input.value = 0;
        poolNow(true);
      };
      input.onchange = function () { poolNow(true); };
    });
    document.querySelectorAll('#modalWrap [data-act^="cnt"]').forEach(function (btn) {
      btn.onclick = function () {
        var list = poolNow(true);
        var avail = C.countTypes(list);
        var mode = btn.getAttribute('data-act');
        C.TYPE_ORDER.forEach(function (k) {
          var input = document.getElementById('cfg-' + k);
          if (!input) return;
          var max = avail[k] || 0;
          if (mode === 'cntZero') input.value = 0;
          else if (mode === 'cntOne') input.value = max ? 1 : 0;
          else if (mode === 'cntRand') input.value = max ? Math.floor(Math.random() * (max + 1)) : 0;
          else input.value = max;
        });
        poolNow(true);
      };
    });
    document.querySelectorAll('#modalWrap [data-opt]').forEach(function (btn) {
      btn.onclick = function () {
        var k = btn.getAttribute('data-opt');
        opt[k] = btn.getAttribute('data-v');
        btn.parentElement.querySelectorAll('.seg').forEach(function (x) { x.classList.remove('on'); });
        btn.classList.add('on');
      };
    });
    var seedEl = document.getElementById('cfgSeed');
    document.getElementById('seedNew').onclick = function () { seedEl.value = C.randomSeed(); };
    document.getElementById('seedCopy').onclick = function () { TK.copyText(seedEl.value || '(空)'); };
    document.getElementById('seedPaste').onclick = function () {
      if (navigator.clipboard && navigator.clipboard.readText) {
        navigator.clipboard.readText().then(function (t) { seedEl.value = String(t || '').trim().slice(0, 40); })
          .catch(function () { TK.toast('读不到剪贴板，手动粘贴一下', 'warn'); });
      } else TK.toast('这个浏览器不让读剪贴板，手动粘贴一下', 'warn');
    };
    poolNow();

    document.getElementById('cfgGo').onclick = function () {
      var poolForGo = poolList();
      var counts = C.clampCounts(readCounts(), poolForGo).counts;
      var limit = Math.max(0, Number(document.getElementById('cfgLimit').value) || 0);
      var seed = String(seedEl.value || '').trim().slice(0, 40);
      var cfg = { counts: counts, order: opt.order, seed: seed, chapters: picked('ch'), tags: picked('tg'), diffs: picked('df') };
      var pickedList = C.pickQuestions(b.questions, cfg);
      if (!pickedList.length) { TK.toast('这个配置一道题都没选中', 'err'); return; }
      TK.closeModal();
      TK.startSession({
        bankId: b.id, ids: pickedList.map(function (q) { return q.id; }),
        mode: mode, feedback: opt.feedback, limitMin: limit, order: opt.order,
        seed: seed, chapters: cfg.chapters, tags: cfg.tags, diffs: cfg.diffs
      });
    };
  };

  /* ---------------- 会话 ---------------- */

  TK.startSession = function (cfg) {
    var b = bank(cfg.bankId);
    if (!b) { TK.toast('题库不存在', 'err'); return; }
    cancelPendingNext();
    stopTimer();
    var map = {};
    b.questions.forEach(function (q) { map[q.id] = q; });
    var qs = (cfg.ids && cfg.ids.length ? cfg.ids.map(function (id) { return map[id]; }) : b.questions)
      .filter(Boolean);
    if (!qs.length) { TK.toast('没有可练的题', 'err'); return; }
    S = {
      bankId: b.id, bankName: b.name, mode: cfg.mode || 'practice',
      feedback: cfg.mode === 'recite' ? 'per' : (cfg.feedback || 'per'),
      questions: qs, idx: 0, answers: {}, judged: {},
      startedAt: Date.now(),
      activeMs: 0, activeSince: Date.now(),
      seed: String(cfg.seed || ''),
      chapters: cfg.chapters || [],
      diffs: cfg.diffs || [],
      tags: cfg.tags || [],
      limitMs: (cfg.limitMin || 0) * 60000,
      deadline: cfg.limitMin ? Date.now() + cfg.limitMin * 60000 : 0,
      submitted: false, result: null
    };
    if (cfg.resume) {
      var r = cfg.resume;
      /* 只认还在这个题库里的题：题库被删过、题目被删过就丢掉那条记录 */
      S.answers = r.answers || {};
      S.judged = r.judged || {};
      S.idx = Math.max(0, Math.min(Number(r.idx) || 0, qs.length - 1));
      S.startedAt = Number(r.startedAt) || S.startedAt;
      S.activeMs = Math.max(0, Number(r.usedMs) || 0);
      S.activeSince = Date.now();
      if (S.limitMs > 0) {
        var left = Number(r.remainMs);
        S.deadline = Date.now() + (left > 0 ? left : 0);
      }
    }
    startTimer();
    saveSession();
    TK.nav('practice');
  };

  function startTimer() {
    stopTimer();
    if (!S || S.submitted) return;
    var paint = function () {
      if (!S) return;
      var el1 = document.getElementById('elapsedText');
      if (el1) el1.textContent = '用时 ' + C.fmtClock(elapsedMs());
      if (!S.deadline) return;
      var left = S.deadline - Date.now();
      var el = document.getElementById('timerText');
      if (el) el.textContent = left > 0 ? '剩 ' + C.fmtDuration(left) : '时间到';
      if (left <= 0) { stopTimer(); cancelPendingNext(); TK.toast('时间到，自动交卷', 'warn'); submitAll(true); }
    };
    paint();
    timer = setInterval(function () {
      if (!S || S.submitted) return stopTimer();
      paint();
    }, 500);
  }
  function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }

  function cur() { return S ? S.questions[S.idx] : null; }
  function curAns(q) {
    if (!S) return null;
    if (!S.answers[q.id]) S.answers[q.id] = { keys: [], text: [], judge: '' };
    return S.answers[q.id];
  }
  function blankCount(q) {
    if (q.type !== 'blank') return 0;
    var groups = C.answerOf(q);
    return Math.max(1, groups.length || (Array.isArray(q.answer) ? q.answer.length : 1) || 1);
  }
  function answered(q) {
    var a = S.answers[q.id];
    if (!a) return false;
    if (q.type === 'single' || q.type === 'multiple') return !!(a.keys && a.keys.length);
    if (q.type === 'judge') return !!a.judge;
    if (q.type === 'blank') return (a.text || []).some(function (x) { return String(x || '').trim(); });
    return !!String(a.text && a.text[0] || '').trim();
  }
  function fallbackScore(qs) {
    var withScore = qs.filter(function (q) { return Number(q.score) > 0; });
    if (withScore.length) return 0;
    return 2;
  }
  function gradeNow(q) {
    var a = curAns(q);
    var g = C.grade(q, a);
    g.max = C.maxScore(q, fallbackScore(S.questions));
    if (g.verdict === 'right') g.score = g.max;
    else if (g.verdict === 'half') g.score = Math.min(g.max, g.score || g.max * 0.5);
    else if (g.verdict !== 'manual') g.score = 0;
    return g;
  }

  /* ---------------- 视图：作答 ---------------- */

  TK.VIEWS.practice = function () {
    if (!S) return '<div class="empty"><p>没有正在进行的练习。</p><button class="btn pri" data-act="home">回到题库</button></div>';
    if (S.submitted) return resultView();
    var q = cur();
    if (!q) return '<div class="empty"><p>题目为空。</p></div>';
    var a = curAns(q);
    var judged = S.feedback === 'per' && S.judged[q.id];
    var g = judged ? S.judged[q.id] : null;
    var showAns = judged || S.mode === 'recite';
    var total = S.questions.length;
    var doneN = S.questions.filter(answered).length;

    var body = '';
    if (q.type === 'single' || q.type === 'multiple') {
      body = '<div class="opts">' + q.options.map(function (o) {
        var on = a.keys.indexOf(o.key) >= 0;
        var cls = 'opt' + (on ? ' on' : '');
        if (showAns) {
          var right = C.answerOf(q).indexOf(o.key) >= 0;
          if (right) cls += ' right';
          else if (on) cls += ' wrong';
        }
        return '<button class="' + cls + '" data-act="pick" data-key="' + esc(o.key) + '"' + (judged ? ' disabled' : '') + '>' +
          '<b>' + esc(o.key) + '</b><span>' + M(o.text) + '</span></button>';
      }).join('') + '</div>';
    } else if (q.type === 'judge') {
      body = '<div class="judge">' + ['对', '错'].map(function (v, i) {
        var val = i === 0 ? 'T' : 'F';
        var on = a.judge === val;
        var cls = 'opt big' + (on ? ' on' : '');
        if (showAns) {
          var right = (C.answerOf(q)[0] || 'T') === val;
          if (right) cls += ' right'; else if (on) cls += ' wrong';
        }
        return '<button class="' + cls + '" data-act="judge" data-v="' + val + '"' + (judged ? ' disabled' : '') + '>' +
          '<b>' + v + '</b></button>';
      }).join('') + '</div>';
    } else if (q.type === 'blank') {
      var n = blankCount(q);
      body = '<div class="blanks">';
      for (var i = 0; i < n; i++) {
        body += '<label class="blank"><span>' + (n > 1 ? '第 ' + (i + 1) + ' 空' : '答案') + '</span>' +
          '<input type="text" data-blank="' + i + '" value="' + esc(a.text[i] || '') + '"' +
          (judged ? ' disabled' : '') + ' placeholder="填答案"></label>';
      }
      body += '</div>';
    } else {
      body = '<textarea class="area" data-act="shortText" rows="5" placeholder="写出你的答案（主观题交卷后自评）"' + (judged ? ' disabled' : '') + '>' +
        esc((a.text && a.text[0]) || '') + '</textarea>';
    }

    var fb = '';
    if (showAns) {
      var ansText = answerText(q);
      fb = '<div class="feedback ' + (g ? (g.ok ? 'ok' : (g.verdict === 'half' ? 'half' : 'bad')) : 'info') + '">' +
        '<div class="fb-head">' + (g ? (g.ok ? '<i class="i-ico ok">' + (TK.ICON ? TK.ICON.check : '✓') + '</i>答对了'
          : (g.verdict === 'half' ? '<i class="i-ico mid">' + (TK.ICON ? TK.ICON.tri : '△') + '</i>部分正确'
          : '<i class="i-ico bad">' + (TK.ICON ? TK.ICON.cross : '✗') + '</i>答错了')) : '答案') +
        (g ? ' <span class="pts">' + round2(g.score) + ' / ' + round2(g.max) + ' 分</span>' : '') + '</div>' +
        '<div class="fb-line"><b>正确答案：</b>' + esc(ansText) + '</div>' +
        (q.analysis ? '<div class="fb-line"><b>解析：</b>' + M(q.analysis) + '</div>' : '') +
        '</div>';
    }

    var canPrev = S.idx > 0;
    var last = S.idx === total - 1;
    var isFav = !!(TK.state().fav[S.bankId] || {})[q.id];
    return '' +
      '<div class="quiz-top">' +
      '<button class="btn ghost sm" data-act="quit">退出</button>' +
      '<div class="quiz-title">' + esc(S.bankName) + '</div>' +
      '<div class="quiz-right">' +
      '<span class="elapsed" id="elapsedText" title="本次练习已用时间">用时 ' + C.fmtClock(elapsedMs()) + '</span>' +
      (S.deadline ? '<span class="timer" id="timerText">' + leftText() + '</span>' : '') +
      '<button class="star' + (isFav ? ' on' : '') + '" data-act="qFav" title="收藏本题" aria-label="收藏本题">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4.6l2.3 4.9 5.2.7-3.8 3.7.9 5.3L12 17.6 7.4 20.2l.9-5.3L4.5 10.2l5.2-.7z" fill="currentColor"/></svg></button></div>' +
      '</div>' +
      '<div class="progress"><i style="width:' + Math.round((doneN / total) * 100) + '%"></i></div>' +
      '<div class="quiz-meta"><span>第 ' + (S.idx + 1) + ' / ' + total + ' 题</span>' +
      '<span class="chip t-' + q.type + '">' + typeLabel(q.type) + '</span>' +
      (q.type === 'multiple' && C.partialOf(q) ? '<span class="chip">少选得 ' + C.partialOf(q) + ' 分/项</span>' : '') +
      '<span class="muted">已答 ' + doneN + '</span>' +
      '<span class="meta-tools">' +
      '<button class="linkbtn" data-act="copyQ" title="复制题目（题干和选项）">复制题目</button>' +
      '<button class="linkbtn" data-act="shareQ" title="分享这道题（含答案与解析）">分享</button>' +
      '</span></div>' +
      '<article class="qcard">' +
      '<div class="qstem qcopy" data-act="copyQ" title="点击复制题目">' + M(q.stem) + '</div>' +
      body + fb +
      '</article>' +
      '<div class="quiz-foot">' +
      '<button class="btn" data-act="prev"' + (canPrev ? '' : ' disabled') + '>上一题</button>' +
      (S.feedback === 'per' && !judged && S.mode !== 'recite'
        ? '<button class="btn pri" data-act="check">提交本题</button>' : '') +
      (last ? '<button class="btn pri" data-act="submit">交卷</button>'
        : '<button class="btn pri" data-act="next">下一题</button>') +
      '</div>' +
      '<div class="navigator">' + S.questions.map(function (qq, i) {
        var cls = 'dot' + (i === S.idx ? ' cur' : '') + (answered(qq) ? ' done' : '');
        if (S.feedback === 'per' && S.judged[qq.id]) cls += S.judged[qq.id].ok ? ' ok' : ' bad';
        return '<button class="' + cls + '" data-act="jump" data-i="' + i + '">' + (i + 1) + '</button>';
      }).join('') + '</div>';
  };

  function leftText() {
    if (!S || !S.deadline) return '';
    var left = S.deadline - Date.now();
    return left > 0 ? '剩 ' + C.fmtDuration(left) : '时间到';
  }
  function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
  function answerText(q) {
    var ans = C.answerOf(q);
    if (q.type === 'judge') return ans[0] === 'T' ? '对' : '错';
    if (q.type === 'blank') {
      return ans.map(function (g, i) {
        return (ans.length > 1 ? '（' + (i + 1) + '）' : '') + g.join(' / ');
      }).join('；');
    }
    if (q.type === 'short') return ans.join('；');
    return ans.join('');
  }

  /* ---------------- 交卷 / 结果 ---------------- */

  function submitAll(auto) {
    if (!S || S.submitted) return;
    cancelPendingNext();
    var used = elapsedMs();
    stopTimer();
    TK.dropSession(S.bankId);
    var totalMax = 0;
    var got = 0;
    var right = 0, wrong = 0, half = 0, empty = 0;
    var details = S.questions.map(function (q) {
      var g = gradeNow(q);
      totalMax += g.max;
      got += g.score;
      if (g.verdict === 'right') right++;
      else if (g.verdict === 'half') half++;
      else if (g.verdict === 'empty') empty++;
      else if (g.verdict === 'manual') half++;
      else wrong++;
      return { q: q, g: g };
    });
    S.submitted = true;
    S.activeMs = used; S.activeSince = 0;
    S.result = {
      total: S.questions.length,
      score: Math.round(got * 100) / 100,
      max: Math.round(totalMax * 100) / 100,
      right: right, wrong: wrong, half: half, empty: empty,
      usedMs: used,
      details: details,
      auto: !!auto
    };
    /* 落记录 */
    var st = TK.state();
    st.records.push({
      at: new Date().toISOString(), bankId: S.bankId, bankName: S.bankName,
      mode: S.mode, total: S.result.total, score: S.result.score, max: S.result.max,
      right: right, wrong: wrong, half: half, empty: empty, usedMs: S.result.usedMs,
      seed: S.seed || '', chapters: S.chapters || [], tags: S.tags || [], diffs: S.diffs || []
    });
    if (st.records.length > 500) st.records = st.records.slice(-500);
    /* 错题本 */
    var w = st.wrong[S.bankId] = st.wrong[S.bankId] || {};
    details.forEach(function (d) {
      if (d.g.verdict === 'right') delete w[d.q.id];
      else if (d.g.verdict === 'empty') { /* 没作答不进错题本 */ }
      else w[d.q.id] = { at: new Date().toISOString(), count: ((w[d.q.id] || {}).count || 0) + 1 };
    });
    TK.save(true);
    TK.render();
  }

  function resultView() {
    var r = S.result;
    var rate = r.max ? Math.round(r.score / r.max * 1000) / 10 : 0;
    var ev = C.evalStats(r);
    var list = r.details.map(function (d, i) {
      var q = d.q;
      var mine = '';
      var a = S.answers[q.id] || {};
      if (q.type === 'single' || q.type === 'multiple') mine = (a.keys || []).join('');
      else if (q.type === 'judge') mine = a.judge === 'T' ? '对' : a.judge === 'F' ? '错' : '';
      else mine = (a.text || []).filter(Boolean).join(' / ');
      return '<li class="res-row ' + (d.g.verdict === 'right' ? 'ok' : d.g.verdict === 'half' ? 'half' : 'bad') + '">' +
        '<div class="res-top"><span class="no">' + (i + 1) + '</span>' +
        '<span class="chip t-' + q.type + '">' + typeLabel(q.type) + '</span>' +
        '<button class="btn sm ghost res-tool" data-act="copyQ" data-qid="' + esc(q.id) + '" title="复制这道题">复制</button>' +
        '<button class="btn sm ghost res-tool" data-act="shareQ" data-qid="' + esc(q.id) + '" title="分享这道题">分享</button>' +
        '<span class="pts">' + round2(d.g.score) + '/' + round2(d.g.max) + '</span></div>' +
        '<div class="res-stem res-copy" data-act="copyQ" data-qid="' + esc(q.id) + '" title="点击复制题目">' + M(q.stem) + '</div>' +
        '<div class="res-ans"><span class="mine">你的：' + esc(mine || '未作答') + '</span>' +
        '<span class="right">正确：' + esc(answerText(q)) + '</span></div>' +
        (q.analysis ? '<div class="res-ana">' + M(q.analysis) + '</div>' : '') +
        '</li>';
    }).join('');
    return '' +
      '<div class="result-hero">' +
      '<div class="score">' + r.score + '<small> / ' + r.max + '</small></div>' +
      '<div class="rate">得分率 ' + rate + '%' +
      '<span class="grade-badge" style="--gc:' + ev.color + '">评级 ' + ev.grade + ' · ' + ev.name + '</span></div>' +
      '<div class="res-meta"><span>共 ' + r.total + ' 题</span><span>对 ' + r.right + '</span>' +
      '<span>半对 ' + r.half + '</span><span>错 ' + r.wrong + '</span><span>用时 ' + C.fmtClock(r.usedMs) + '</span></div>' +
      (r.auto ? '<p class="hint">时间到自动交卷。</p>' : '') +
      (S.seed ? '<p class="seed-line">种子 <code>' + esc(S.seed) + '</code>' +
        '<button class="btn sm ghost" data-act="copySeed">复制</button>' +
        '<button class="btn sm ghost" data-act="sameSeed">同种子再来一套</button></p>' : '') +
      '</div>' +
      '<div class="row wrap">' +
      '<button class="btn pri" data-act="again">再练一次</button>' +
      '<button class="btn" data-act="evalImg">生成评价图</button>' +
      '<button class="btn" data-act="wrongAfter">只看错题</button>' +
      '<button class="btn ghost" data-act="home">回题库</button>' +
      '</div>' +
      '<ul class="res-list">' + list + '</ul>';
  }

  /* ---------------- 评价图（canvas 竖图，可保存分享） ---------------- */

  var EVAL_W = 760, EVAL_H = 1200;
  var TYPE_COLOR = { single: '#60a5fa', multiple: '#a78bfa', judge: '#34d399', blank: '#fbbf24' };
  var EVAL_FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
  var EVAL_MONO = 'ui-monospace, "Cascadia Mono", Consolas, "SFMono-Regular", monospace';

  function p2(n) { return String(n).padStart(2, '0'); }
  function evalHexA(hex, a) {
    var h = String(hex || '#3b82f6').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    if (isNaN(n)) return 'rgba(59,130,246,' + a + ')';
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }
  function evalRound(ctx, x, y, w, h, r) {
    var rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
  function evalCard(ctx, x, y, w, h, r) {
    evalRound(ctx, x, y, w, h, r);
    ctx.fillStyle = 'rgba(255,255,255,0.055)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.stroke();
  }
  function evalFit(ctx, text, maxW) {
    var t = String(text == null ? '' : text);
    if (ctx.measureText(t).width <= maxW) return t;
    while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    return t + '…';
  }
  function evalWrapText(ctx, text, x, y, maxW, lineH, maxLines) {
    var s = String(text || '');
    var line = '';
    var lines = [];
    var cut = false;
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (ctx.measureText(line + ch).width > maxW && line) {
        lines.push(line);
        line = ch;
        if (lines.length >= maxLines) { cut = true; break; }
      } else line += ch;
    }
    if (!cut && line) lines.push(line);
    if (cut) lines[lines.length - 1] = evalFit(ctx, lines[lines.length - 1] + '…', maxW);
    for (var k = 0; k < lines.length; k++) ctx.fillText(lines[k], x, y + k * lineH);
    return y + lines.length * lineH;
  }

  function drawEval(cv, r, bankName, scale) {
    var ev = C.evalStats(r);
    var sc = scale || 1;
    cv.width = Math.round(EVAL_W * sc); cv.height = Math.round(EVAL_H * sc);
    var ctx = cv.getContext('2d');
    ctx.setTransform(sc, 0, 0, sc, 0, 0);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    /* 背景与光晕 */
    var bg = ctx.createLinearGradient(0, 0, EVAL_W, EVAL_H);
    bg.addColorStop(0, '#0c1426');
    bg.addColorStop(0.55, '#111d34');
    bg.addColorStop(1, '#0a1120');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, EVAL_W, EVAL_H);
    var glow1 = ctx.createRadialGradient(110, 90, 0, 110, 90, 460);
    glow1.addColorStop(0, evalHexA(ev.color, 0.30)); glow1.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow1; ctx.fillRect(0, 0, EVAL_W, EVAL_H);
    var glow2 = ctx.createRadialGradient(EVAL_W - 80, EVAL_H - 60, 0, EVAL_W - 80, EVAL_H - 60, 420);
    glow2.addColorStop(0, 'rgba(56,189,248,0.16)'); glow2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow2; ctx.fillRect(0, 0, EVAL_W, EVAL_H);

    /* 顶栏 */
    var now = new Date();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc'; ctx.font = '700 26px ' + EVAL_FONT;
    ctx.fillText('刷题宝典 · 练习报告', 40, 68);
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(226,232,240,0.55)'; ctx.font = '400 14px ' + EVAL_MONO;
    ctx.fillText(now.getFullYear() + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate()) + ' ' +
      p2(now.getHours()) + ':' + p2(now.getMinutes()), EVAL_W - 40, 66);

    /* 评级卡 */
    var gx = 40, gy = 100, gw = 680, gh = 226;
    evalCard(ctx, gx, gy, gw, gh, 28);
    var lx = gx + 112, ly = gy + 113, lr = 78;
    ctx.beginPath(); ctx.arc(lx, ly, lr, 0, Math.PI * 2);
    ctx.fillStyle = evalHexA(ev.color, 0.16); ctx.fill();
    ctx.lineWidth = 4; ctx.strokeStyle = evalHexA(ev.color, 0.85); ctx.stroke();
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = ev.color; ctx.font = '700 96px ' + EVAL_FONT;
    ctx.fillText(ev.grade, lx, ly + 6);
    ctx.restore();

    var tx = gx + 226;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc'; ctx.font = '700 30px ' + EVAL_FONT;
    ctx.fillText(ev.name, tx, gy + 62);
    ctx.fillStyle = 'rgba(226,232,240,0.72)'; ctx.font = '600 17px ' + EVAL_FONT;
    ctx.fillText('得分 ' + round2(ev.score) + ' / ' + round2(ev.max) + '   ·   得分率 ' + ev.rate + '%', tx, gy + 100);
    ctx.fillStyle = 'rgba(226,232,240,0.52)'; ctx.font = '400 14.5px ' + EVAL_FONT;
    evalWrapText(ctx, ev.tip, tx, gy + 134, gw - 226 - 30, 22, 2);

    /* 四格统计条 */
    var sx = 40, sy = 346, sw = 680, sh = 66;
    evalCard(ctx, sx, sy, sw, sh, 18);
    var pills = [
      ['题数', String(ev.total), '#f8fafc'],
      ['答对', String(ev.right), '#86efac'],
      ['错题', String(ev.wrong), ev.wrong > 0 ? '#fda4af' : '#f8fafc'],
      ['用时', C.fmtClock(r.usedMs), '#f8fafc']
    ];
    pills.forEach(function (p, i) {
      var cx = sx + sw * (i + 0.5) / 4;
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(226,232,240,0.50)'; ctx.font = '400 12.5px ' + EVAL_FONT;
      ctx.fillText(p[0], cx, sy + 25);
      ctx.fillStyle = p[2]; ctx.font = '700 20px ' + EVAL_MONO;
      ctx.fillText(p[1], cx, sy + 52);
      if (i > 0) {
        ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(sx + sw * i / 4, sy + 16); ctx.lineTo(sx + sw * i / 4, sy + sh - 16); ctx.stroke();
      }
    });

    /* 各题型得分 */
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc'; ctx.font = '700 18px ' + EVAL_FONT;
    ctx.fillText('各题型得分', 42, 452);
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(226,232,240,0.42)'; ctx.font = '400 13px ' + EVAL_FONT;
    ctx.fillText('按题型看拿分与答对率', EVAL_W - 42, 451);
    var cellW = (680 - 16) / 2, cellH = 122;
    ev.types.forEach(function (t, i) {
      var col = i % 2, row = Math.floor(i / 2);
      var cx0 = 40 + col * (cellW + 16), cy0 = 470 + row * (cellH + 14);
      var color = TYPE_COLOR[t.type] || ev.color;
      evalCard(ctx, cx0, cy0, cellW, cellH, 20);
      evalRound(ctx, cx0, cy0 + 18, 5, cellH - 36, 2.5);
      ctx.fillStyle = color; ctx.fill();
      ctx.textAlign = 'left';
      ctx.fillStyle = '#f8fafc'; ctx.font = '700 18px ' + EVAL_FONT;
      ctx.fillText(t.label, cx0 + 20, cy0 + 34);
      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(226,232,240,0.50)'; ctx.font = '400 13px ' + EVAL_FONT;
      ctx.fillText(t.n ? '答对 ' + t.right + ' / ' + t.n : '本次未考', cx0 + cellW - 18, cy0 + 33);
      ctx.textAlign = 'left';
      if (t.n) {
        ctx.fillStyle = '#f8fafc'; ctx.font = '700 32px ' + EVAL_MONO;
        var scText = round2(t.score) + '';
        ctx.fillText(scText, cx0 + 20, cy0 + 80);
        var wSc = ctx.measureText(scText).width;
        ctx.fillStyle = 'rgba(226,232,240,0.45)'; ctx.font = '500 15px ' + EVAL_MONO;
        ctx.fillText(' / ' + round2(t.max) + ' 分', cx0 + 20 + wSc, cy0 + 80);
        ctx.textAlign = 'right';
        ctx.fillStyle = 'rgba(226,232,240,0.55)'; ctx.font = '500 12.5px ' + EVAL_MONO;
        ctx.fillText('得分率 ' + t.rate + '%', cx0 + cellW - 18, cy0 + 80);
        ctx.textAlign = 'left';
      } else {
        ctx.fillStyle = 'rgba(226,232,240,0.35)'; ctx.font = '600 22px ' + EVAL_FONT;
        ctx.fillText('未考 · 0 分', cx0 + 20, cy0 + 77);
      }
      var bx = cx0 + 20, by = cy0 + 96, bw = cellW - 38, bh = 8;
      evalRound(ctx, bx, by, bw, bh, 4); ctx.fillStyle = 'rgba(255,255,255,0.09)'; ctx.fill();
      if (t.n && t.rate > 0) {
        evalRound(ctx, bx, by, Math.max(bh, bw * Math.min(1, t.rate / 100)), bh, 4);
        ctx.fillStyle = color; ctx.fill();
      }
    });

    /* 错题占比（圆环） */
    var wx = 40, wy = 750, ww = 680, wh = 276;
    evalCard(ctx, wx, wy, ww, wh, 24);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc'; ctx.font = '700 18px ' + EVAL_FONT;
    ctx.fillText('错题占比', wx + 28, wy + 40);

    var dcx = wx + 138, dcy = wy + 156, dr = 66, dlw = 22;
    ctx.lineWidth = dlw;
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.beginPath(); ctx.arc(dcx, dcy, dr, 0, Math.PI * 2); ctx.stroke();
    var a0 = -Math.PI / 2;
    var wa = Math.PI * 2 * (ev.wrongPct / 100);
    if (ev.wrong > 0 && wa > 0) {
      ctx.strokeStyle = '#fb7185';
      ctx.beginPath(); ctx.arc(dcx, dcy, dr, a0, a0 + wa); ctx.stroke();
    }
    if (ev.right > 0) {
      ctx.strokeStyle = '#34d399';
      ctx.beginPath(); ctx.arc(dcx, dcy, dr, a0 + wa, a0 + Math.PI * 2); ctx.stroke();
    }
    ctx.save();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f8fafc'; ctx.font = '700 30px ' + EVAL_MONO;
    ctx.fillText(ev.wrongPct + '%', dcx, dcy + 3);
    ctx.fillStyle = 'rgba(226,232,240,0.50)'; ctx.font = '400 12.5px ' + EVAL_FONT;
    ctx.fillText('错题占比', dcx, dcy + 27);
    ctx.restore();

    var lx2 = wx + 300;
    var legend = function (y, color, text) {
      ctx.beginPath(); ctx.arc(lx2 + 6, y - 5, 6, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
      ctx.textAlign = 'left';
      ctx.fillStyle = '#f1f5f9'; ctx.font = '600 16px ' + EVAL_FONT;
      ctx.fillText(text, lx2 + 22, y);
    };
    legend(wy + 94, '#34d399', '答对 ' + ev.right + ' 题');
    legend(wy + 132, '#fb7185', '错题 ' + ev.wrong + ' 题');
    var extra = [];
    if (ev.half > 0) extra.push('半对 ' + ev.half);
    if (ev.empty > 0) extra.push('未答 ' + ev.empty);
    if (extra.length) {
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(226,232,240,0.50)'; ctx.font = '400 13px ' + EVAL_FONT;
      ctx.fillText('其中 ' + extra.join(' · '), lx2 + 22, wy + 160);
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(226,232,240,0.62)'; ctx.font = '400 14px ' + EVAL_FONT;
    ctx.fillText('正确率 ' + (Math.round((100 - ev.wrongPct) * 10) / 10) + '% · 得分率 ' + ev.rate + '%', lx2, wy + 210);

    /* 底栏 */
    ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(40, 1058); ctx.lineTo(EVAL_W - 40, 1058); ctx.stroke();
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(226,232,240,0.72)'; ctx.font = '600 15px ' + EVAL_FONT;
    ctx.fillText(evalFit(ctx, '题库：' + String(bankName || ''), 440), 40, 1094);
    ctx.fillStyle = 'rgba(226,232,240,0.42)'; ctx.font = '400 13px ' + EVAL_FONT;
    ctx.fillText('刷题宝典 · 四类题型 · 错题自动收进错题本', 40, 1122);
    ctx.textAlign = 'right';
    ctx.fillStyle = ev.color; ctx.font = '700 15px ' + EVAL_MONO;
    ctx.fillText('xxxgbrcxxx.github.io/tiku', EVAL_W - 40, 1094);
    ctx.fillStyle = 'rgba(226,232,240,0.42)'; ctx.font = '400 13px ' + EVAL_FONT;
    ctx.fillText('等级 S / A / B / C / D / E', EVAL_W - 40, 1122);
  }

  function evalStamp() {
    var d = new Date();
    return d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes());
  }
  function openEvalImage() {
    if (!S || !S.result) return;
    var cv = document.createElement('canvas');
    drawEval(cv, S.result, S.bankName, 2);
    var ev = C.evalStats(S.result);
    var show = function (src) {
      TK.modal('评价图',
        '<div class="eval-preview"><img src="' + src + '" alt="练习评价图：评级 ' + ev.grade + '，得分率 ' + ev.rate + '%"></div>' +
        '<p class="hint">图片已经画好：等级 ' + ev.grade + ' · ' + ev.name + '，四类题型得分和错题占比都在图里。保存后可发给同学或发到群里。</p>',
        '<button class="btn ghost" data-act="closeModal">关闭</button>' +
        '<button class="btn pri" data-act="saveEval">保存图片</button>');
    };
    try {
      if (cv.toBlob) {
        cv.toBlob(function (blob) { show(blob ? URL.createObjectURL(blob) : cv.toDataURL('image/png')); }, 'image/png');
      } else show(cv.toDataURL('image/png'));
    } catch (e) {
      show(cv.toDataURL('image/png'));
    }
  }
  function saveEvalImage() {
    if (!S || !S.result) return;
    var ev = C.evalStats(S.result);
    var name = '刷题宝典-评价图-' + ev.grade + '-' + evalStamp() + '.png';
    var cv = document.createElement('canvas');
    drawEval(cv, S.result, S.bankName, 2);
    var done = function (blob) {
      if (blob) TK.download(name, blob); else TK.toast('图片生成失败', 'err');
    };
    try {
      if (cv.toBlob) cv.toBlob(done, 'image/png');
      else {
        var b64 = cv.toDataURL('image/png').split(',')[1];
        var bin = atob(b64);
        var arr = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        done(new Blob([arr], { type: 'image/png' }));
      }
    } catch (e) {
      TK.toast('图片生成失败：' + (e && e.message ? e.message : e), 'err');
    }
  }

  /* ---------------- 视图：编辑器 ---------------- */

  var editing = null;   // {bankId, ids:[...], idx}

  TK.VIEWS.editor = function () {
    var b = bank(TK.route().bankId);
    if (!b) return '<div class="empty"><p>题库不存在。</p><button class="btn pri" data-act="home">回题库</button></div>';
    if (!editing || editing.bankId !== b.id) {
      editing = { bankId: b.id, search: '', idx: -1, draft: null };
    }
    var head = '<div class="quiz-top"><button class="btn ghost sm" data-act="home">返回</button>' +
      '<div class="quiz-title">编辑 · ' + esc(b.name) + '</div>' +
      '<div class="quiz-right"><button class="btn pri sm" data-act="edAdd"><i class="i-ico">' + (TK.ICON ? TK.ICON.plus : '＋') + '</i>新题</button></div></div>';

    if (editing.draft) return head + draftForm(b, editing.draft);

    var kw = editing.search.trim().toLowerCase();
    var rows = b.questions.map(function (q, i) {
      if (kw && q.stem.toLowerCase().indexOf(kw) < 0) return '';
      var ans = answerText(q);
      return '<li class="ed-row"><button class="ed-main" data-act="edEdit" data-qid="' + esc(q.id) + '">' +
        '<span class="chip t-' + q.type + '">' + C.TYPES[q.type].short + '</span>' +
        (q.diff ? '<span class="chip diff d-' + q.diff + '">' + C.diffLabel(q.diff) + '</span>' : '') +
        (q.diff ? '<span class="chip diff d-' + q.diff + '">' + C.diffLabel(q.diff) + '</span>' : '') +
        '<span class="ed-stem">' + M(C.stripTex(q.stem).slice(0, 60)) + '</span>' +
        '<span class="ed-ans">' + esc(ans.slice(0, 16)) + '</span></button>' +
        '<button class="x" data-act="edDel" data-qid="' + esc(q.id) + '">×</button></li>';
    }).join('');
    return head +
      '<div class="card"><input type="search" class="input" id="edSearch" placeholder="搜索题干…" value="' + esc(editing.search) + '">' +
      '<p class="hint">共 ' + b.questions.length + ' 题。点一行改题；带「×」的是删除。</p></div>' +
      '<ul class="ed-list">' + (rows || '<li class="empty">没有匹配的题</li>') + '</ul>';
  };

  function optionKeys() { return ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']; }

  function draftForm(b, q) {
    var isChoice = q.type === 'single' || q.type === 'multiple';
    var opts = q.options || [];
    if (isChoice && !opts.length) opts = [{ key: 'A', text: '' }, { key: 'B', text: '' }, { key: 'C', text: '' }, { key: 'D', text: '' }];
    var ans = C.answerOf(q);
    var ansKeys = (q.type === 'single' || q.type === 'multiple') ? ans : [];
    var blanks = q.blanks && q.blanks.length ? q.blanks : [['']];
    return '' +
      '<div class="card">' +
      '<div class="field"><label>题型</label><div class="segbar" id="edType">' +
      C.TYPE_ORDER.map(function (k) {
        return '<button class="seg' + (q.type === k ? ' on' : '') + '" data-act="edType" data-v="' + k + '">' + C.TYPES[k].label + '</button>';
      }).join('') + '</div></div>' +
      '<div class="field"><label>难度</label><div class="segbar" id="edDiff">' +
      C.DIFFS.map(function (d) {
        return '<button class="seg' + (q.diff === d.key ? ' on' : '') + '" data-act="edDiff" data-v="' + d.key + '">' + d.label + '</button>';
      }).join('') + '</div>' +
      '<p class="hint">基础＝套定义/公式；中档＝两步变形；进阶＝综合与陷阱；考研＝变形；拓展＝少见结论。</p></div>' +
      '<div class="field"><label>题干</label><textarea id="edStem" class="area" rows="3">' + esc(q.stem) + '</textarea></div>' +
      (isChoice ? '<div class="field"><label>选项（点左边的圈设正确答案）</label><div id="edOpts">' +
        opts.map(function (o, i) {
          return '<div class="ed-opt"><label class="pick' + (ansKeys.indexOf(o.key) >= 0 ? ' on' : '') + '">' +
            '<input type="checkbox" data-ans="' + esc(o.key) + '"' + (ansKeys.indexOf(o.key) >= 0 ? ' checked' : '') + '>' +
            '<b>' + esc(o.key) + '</b></label>' +
            '<input type="text" class="input" data-optkey="' + esc(o.key) + '" value="' + esc(o.text) + '" placeholder="选项内容">' +
            '<button class="x" data-act="edDelOpt" data-i="' + i + '">×</button></div>';
        }).join('') + '</div>' +
        '<button class="btn ghost sm" data-act="edAddOpt"><i class="i-ico">' + (TK.ICON ? TK.ICON.plus : '＋') + '</i>加一个选项</button>' +
        (q.type === 'multiple' ? '<div class="inline"><span>少选给分</span><input type="text" class="num wide" id="edPartial" value="' +
          esc(q.partial == null ? '' : q.partial) + '" placeholder="如 1/4，留空 = 不给分"></div>' : '') +
        '</div>' : '') +
      (q.type === 'judge' ? '<div class="field"><label>正确答案</label><div class="segbar" id="edJudge">' +
        '<button class="seg' + (ans[0] === 'T' ? ' on' : '') + '" data-act="edJudge" data-v="T">对</button>' +
        '<button class="seg' + (ans[0] === 'F' ? ' on' : '') + '" data-act="edJudge" data-v="F">错</button></div></div>' : '') +
      (q.type === 'blank' ? '<div class="field"><label>答案（每个空一行，同义答案用 / 分开）</label>' +
        '<textarea id="edBlanks" class="area" rows="' + Math.max(2, blanks.length) + '">' +
        esc(blanks.map(function (g) { return (Array.isArray(g) ? g : (g && g.answers) || []).join(' / '); }).join('\n')) +
        '</textarea></div>' : '') +
      (q.type === 'short' ? '<div class="field"><label>参考答案（要点用换行分开）</label>' +
        '<textarea id="edShort" class="area" rows="3">' + esc((q.answer || []).join('\n')) + '</textarea></div>' : '') +
      '<div class="field"><label>解析（可空）</label><textarea id="edAna" class="area" rows="2">' + esc(q.analysis) + '</textarea></div>' +
      '<div class="field"><label>章节（这一题属于哪一章）</label>' +
      '<input type="text" class="input" id="edChapter" list="edChList" value="' + esc(q.chapter || '') + '" placeholder="如：第一章 极限">' +
      '<datalist id="edChList">' + (b.index && b.index.chapters || []).map(function (x) {
        return '<option value="' + esc(x.name) + '">';
      }).join('') + '</datalist></div>' +
      '<div class="field"><label>知识点（可多个，逗号分隔）</label>' +
      '<input type="text" class="input" id="edTags" list="edTgList" value="' + esc((q.tags || []).join(',')) + '" placeholder="如：极限,计算">' +
      '<datalist id="edTgList">' + (b.index && b.index.tags || []).map(function (x) {
        return '<option value="' + esc(x.name) + '">';
      }).join('') + '</datalist></div>' +
      '<div class="row wrap"><div class="inline"><span>分值</span><input type="number" min="0" step="0.5" class="num" id="edScore" value="' + (q.score || 2) + '"></div></div>' +
      '</div>' +
      '<div class="row wrap"><button class="btn ghost" data-act="edCancel">取消</button>' +
      '<button class="btn pri" data-act="edSave">保存这道题</button></div>';
  }

  function collectDraft() {
    var q = editing.draft;
    var stem = (document.getElementById('edStem') || {}).value || '';
    var ana = (document.getElementById('edAna') || {}).value || '';
    var score = Number((document.getElementById('edScore') || {}).value) || undefined;
    var tags = ((document.getElementById('edTags') || {}).value || '').split(/[,，;；/、]+/).map(function (s) { return s.trim(); }).filter(Boolean);
    var chapter = ((document.getElementById('edChapter') || {}).value || '').trim().slice(0, 40);
    var dsel = document.querySelector('#edDiff .seg.on');
    var diff = dsel ? dsel.getAttribute('data-v') : '';
    var out = Object.assign({}, q, { stem: stem.trim(), analysis: ana.trim(), score: score, tags: tags, chapter: chapter, diff: diff });

    if (q.type === 'single' || q.type === 'multiple') {
      var opts = [];
      Array.prototype.forEach.call(document.querySelectorAll('#edOpts [data-optkey]'), function (inp) {
        var key = inp.getAttribute('data-optkey');
        var text = inp.value.trim();
        if (text) opts.push({ key: key, text: text });
      });
      var keys = Array.prototype.filter.call(document.querySelectorAll('#edOpts [data-ans]'), function (x) { return x.checked; })
        .map(function (x) { return x.getAttribute('data-ans'); });
      out.options = opts;
      out.answer = keys;
      if (q.type === 'multiple') {
        var pv = (document.getElementById('edPartial') || {}).value;
        out.partial = pv && pv.trim() ? pv.trim() : undefined;
      } else out.partial = undefined;
      out.blanks = undefined;
    } else if (q.type === 'judge') {
      out.options = [];
      var jb = document.querySelector('#edJudge .seg.on');
      out.answer = jb ? jb.getAttribute('data-v') : 'T';
      out.blanks = undefined;
    } else if (q.type === 'blank') {
      var lines = ((document.getElementById('edBlanks') || {}).value || '').split('\n').map(function (s) { return s.trim(); });
      var groups = lines.map(function (line) {
        return line.split(/\s*\/\s*|\s*[|｜]\s*/).map(function (s) { return s.trim(); }).filter(Boolean);
      }).filter(function (g) { return g.length; });
      out.blanks = groups;
      out.options = [];
      out.answer = groups.map(function (g) { return g[0]; });
    } else {
      out.options = [];
      out.answer = ((document.getElementById('edShort') || {}).value || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
      out.blanks = undefined;
    }
    return out;
  }

  function edSave() {
    var b = bank(editing.bankId);
    if (!b) return;
    var q = C.normalizeQuestion(collectDraft(), 0);
    if (!q.stem) { TK.toast('题干不能为空', 'err'); return; }
    if ((q.type === 'single' || q.type === 'multiple') && !q.options.length) { TK.toast('选择题至少要有选项', 'err'); return; }
    if ((q.type === 'single' || q.type === 'multiple') && !q.answer.length) { TK.toast('请点选正确答案', 'err'); return; }
    var at = b.questions.findIndex(function (x) { return x.id === q.id; });
    if (at >= 0) b.questions[at] = q; else b.questions.push(q);
    TK.touchBank(b);
    TK.save(true);
    editing.draft = null;
    TK.render();
    TK.toast('已保存');
  }

  /* ---------------- 事件（练习 + 编辑器） ---------------- */

  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act]');
    if (!t) return;
    var act = t.getAttribute('data-act');
    var q = S && !S.submitted ? cur() : null;
    var a = q ? curAns(q) : null;

    switch (act) {
      case 'pick':
        if (!q || !a) break;
        var key = t.getAttribute('data-key');
        if (q.type === 'single') a.keys = [key];
        else {
          var i = a.keys.indexOf(key);
          if (i >= 0) a.keys.splice(i, 1); else a.keys.push(key);
        }
        TK.render(); saveSession();
        if (q.type === 'single' && S.feedback === 'per' && TK.state().prefs.autoNext) {
          S.judged[q.id] = gradeNow(q); TK.render(); saveSession();
          cancelPendingNext();
          var at0 = S.idx;
          pendingNext = setTimeout(function () {
            pendingNext = null;
            if (S && !S.submitted && S.idx === at0) nextQ();
          }, 650);
        }
        break;
      case 'judge':
        if (!a) break;
        a.judge = t.getAttribute('data-v');
        TK.render(); saveSession();
        if (S.feedback === 'per' && S.mode !== 'recite' && TK.state().prefs.autoNext) {
          S.judged[q.id] = gradeNow(q); TK.render(); saveSession();
          cancelPendingNext();
          var at1 = S.idx;
          pendingNext = setTimeout(function () {
            pendingNext = null;
            if (S && !S.submitted && S.idx === at1) nextQ();
          }, 650);
        }
        break;
      case 'check':
        flowNext();
        break;
      case 'next': flowNext(); break;
      case 'prev':
        cancelPendingNext();
        if (S && S.idx > 0) { S.idx--; TK.render(); saveSession(); }
        break;
      case 'jump':
        cancelPendingNext();
        if (S) { S.idx = Number(t.getAttribute('data-i')) || 0; TK.render(); saveSession(); }
        break;
      case 'submit':
        cancelPendingNext();
        TK.confirmBox('交卷', '还有 ' + (S.questions.length - S.questions.filter(answered).length) + ' 题没作答，交卷后不能再改。', '交卷', function () { submitAll(false); });
        break;
      case 'copyQ': {
        var qc = q || findResultQ(t.getAttribute('data-qid'));
        copyQuestion(qc);
        break;
      }
      case 'shareQ': {
        var qs = q || findResultQ(t.getAttribute('data-qid'));
        var qi = S ? S.idx : null;
        if (!q && qs && S && S.result) {
          S.result.details.forEach(function (d, k) { if (d.q.id === qs.id) qi = k; });
        }
        shareQuestion(qs, qi);
        break;
      }
      case 'quit':
        TK.modal('退出这个题组',
          '<p class="hint">第 ' + (S.idx + 1) + ' / ' + S.questions.length + ' 题 · 已答 ' +
          S.questions.filter(answered).length + ' 题' + (S.deadline ? ' · 还剩 ' + C.fmtDuration(Math.max(0, S.deadline - Date.now())) : '') + '</p>' +
          '<p class="hint">「暂时退出」会把进度存在这台设备上；下次进同一个题库点「继续上次」就能接着做。交卷才算一次练习。</p>',
          '<button class="btn ghost" data-act="quitKeep">继续做</button>' +
          '<button class="btn warn" data-act="quitDrop">放弃本次</button>' +
          '<button class="btn pri" data-act="quitPause">暂时退出</button>');
        break;
      case 'quitKeep':
        TK.closeModal();
        break;
      case 'quitPause':
        saveSession(); cancelPendingNext(); stopTimer();
        if (S) { S.activeMs = elapsedMs(); S.activeSince = 0; }
        S = null; TK.closeModal(); TK.nav('home');
        TK.toast('进度已存在这台设备上');
        break;
      case 'quitDrop':
        cancelPendingNext();
        if (S) TK.dropSession(S.bankId);
        stopTimer(); S = null; TK.closeModal(); TK.nav('home');
        TK.toast('这次的进度已经清掉');
        break;
      case 'resume':
        TK.closeModal();
        if (!TK.resumeSession(t.getAttribute('data-id'))) TK.toast('这条进度对应的题已经没了', 'err');
        break;
      case 'resumeDrop':
        TK.dropSession(t.getAttribute('data-id'));
        TK.closeModal();
        TK.toast('已清掉上次的进度');
        break;
      case 'qFav': {
        if (!q) break;
        var st = TK.state();
        var f = st.fav[S.bankId] = st.fav[S.bankId] || {};
        if (f[q.id]) delete f[q.id]; else f[q.id] = Date.now();
        TK.save(true); TK.render();
        break;
      }
      case 'copySeed':
        TK.copyText(S && S.seed ? S.seed : '', '种子已复制');
        return;
      case 'sameSeed':
        if (!S) return;
        (function () {
          var b2 = bank(S.bankId);
          if (!b2) return;
          var counts = {};
          C.TYPE_ORDER.forEach(function (k) { counts[k] = 0; });
          S.questions.forEach(function (q) { counts[q.type] = (counts[q.type] || 0) + 1; });
          var pick = C.pickQuestions(b2.questions, {
            counts: counts, order: 'random', seed: S.seed, chapters: S.chapters, tags: S.tags
          }).slice(0, S.questions.length);
          if (!pick.length) { TK.toast('这套题现在已经凑不齐了', 'err'); return; }
          TK.startSession({
            bankId: S.bankId, ids: pick.map(function (q) { return q.id; }), mode: S.mode,
            feedback: S.feedback, limitMin: S.deadline ? Math.round((S.deadline - S.startedAt) / 60000) : 0,
            order: 'random', seed: S.seed, chapters: S.chapters, tags: S.tags
          });
        })();
        return;
      case 'again':
        TK.startSession({ bankId: S.bankId, ids: S.questions.map(function (x) { return x.id; }), mode: S.mode, feedback: S.feedback });
        break;
      case 'wrongAfter': {
        var ids = S.result.details.filter(function (d) { return d.g.verdict !== 'right'; }).map(function (d) { return d.q.id; });
        if (!ids.length) { TK.toast('这次全对，没有错题'); break; }
        TK.startSession({ bankId: S.bankId, ids: ids, mode: 'practice', feedback: 'per' });
        break;
      }
      case 'evalImg':
        openEvalImage();
        break;
      case 'saveEval':
        saveEvalImage();
        break;
      /* 编辑器 */
      case 'edAdd':
        editing.draft = C.normalizeQuestion({ type: 'single', stem: '', options: [], answer: [], score: 2 }, 0);
        TK.render();
        break;
      case 'edEdit': {
        var b0 = bank(editing.bankId);
        var qid = t.getAttribute('data-qid');
        var src = b0.questions.filter(function (x) { return x.id === qid; })[0];
        if (src) { editing.draft = JSON.parse(JSON.stringify(src)); TK.render(); }
        break;
      }
      case 'edDel': {
        var b1 = bank(editing.bankId);
        var id1 = t.getAttribute('data-qid');
        TK.confirmBox('删除这道题', '删了就找不回来（可以先导出题库留底）。', '删除', function () {
          b1.questions = b1.questions.filter(function (x) { return x.id !== id1; });
          TK.touchBank(b1); TK.save(true); TK.render();
        });
        break;
      }
      case 'edType':
        if (!editing.draft) break;
        editing.draft = C.normalizeQuestion(Object.assign({}, editing.draft, { type: t.getAttribute('data-v'), options: [], answer: [] }), 0);
        TK.render();
        break;
      case 'edDiff':
        if (!editing.draft) break;
        editing.draft.diff = t.getAttribute('data-v');
        TK.render();
        break;
      case 'edJudge':
        if (!editing.draft) break;
        editing.draft.answer = t.getAttribute('data-v');
        TK.render();
        break;
      case 'edAddOpt': {
        if (!editing.draft) break;
        var opts = editing.draft.options || [];
        var lastKey = opts.length ? opts[opts.length - 1].key : '@';
        var nextKey = optionKeys()[Math.min(7, opts.length)];
        if (opts.some(function (o) { return o.key === nextKey; })) { TK.toast('选项已经满了（A–H）'); break; }
        editing.draft.options = opts.concat([{ key: nextKey, text: '' }]);
        TK.render();
        break;
      }
      case 'edDelOpt': {
        if (!editing.draft) break;
        var i2 = Number(t.getAttribute('data-i'));
        var o2 = (editing.draft.options || []).slice();
        o2.splice(i2, 1);
        /* 重新编号，答案跟着走 */
        var oldKeys = (editing.draft.options || []).map(function (x) { return x.key; });
        var newOpts = o2.map(function (x, k) { return { key: optionKeys()[k], text: x.text }; });
        var ansSet = new Set(Array.isArray(editing.draft.answer) ? editing.draft.answer : []);
        var mapped = [];
        (editing.draft.options || []).forEach(function (x, k) {
          if (k === i2) return;
          if (ansSet.has(x.key)) mapped.push(optionKeys()[newOpts.findIndex(function (y, j) { return j === k - (k > i2 ? 1 : 0); })]);
        });
        editing.draft.options = newOpts;
        editing.draft.answer = mapped.filter(Boolean);
        TK.render();
        break;
      }
      case 'edSave': edSave(); break;
      case 'edCancel':
        editing.draft = null; TK.render();
        break;
    }
  });

  /* 输入类控件：填空/简答/搜索 */
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t.hasAttribute && t.hasAttribute('data-blank') && S && !S.submitted) {
      var q = cur(); if (!q) return;
      var a = curAns(q);
      a.text[Number(t.getAttribute('data-blank'))] = t.value;
      saveSession();
      var doneEl = document.querySelector('.quiz-meta .muted');
      /* 只更新进度条与「已答」，避免整页重绘吞掉焦点 */
      var doneN = S.questions.filter(answered).length;
      var bar = document.querySelector('.progress i');
      if (bar) bar.style.width = Math.round((doneN / S.questions.length) * 100) + '%';
      if (doneEl) doneEl.textContent = '已答 ' + doneN;
      return;
    }
    if (t.getAttribute && t.getAttribute('data-act') === 'shortText' && S && !S.submitted) {
      var q2 = cur(); if (!q2) return;
      curAns(q2).text[0] = t.value;
      saveSession();
      return;
    }
    if (t.id === 'edSearch') { editing.search = t.value; TK.render(); document.getElementById('edSearch').focus(); return; }
  });

  /* 键盘：1–9 选 A–I，←/→ 翻页，回车提交/下一题 */
  document.addEventListener('keydown', function (e) {
    if (TK.route().view !== 'practice' || !S || S.submitted) return;
    if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    var q = cur(); if (!q) return;
    if (/^[1-9]$/.test(e.key) && (q.type === 'single' || q.type === 'multiple')) {
      var key = String.fromCharCode(64 + Number(e.key));
      if (q.options.some(function (o) { return o.key === key; })) {
        e.preventDefault();
        (function () {
          var a = curAns(q);
          if (q.type === 'single') a.keys = [key];
          else { var i = a.keys.indexOf(key); if (i >= 0) a.keys.splice(i, 1); else a.keys.push(key); }
          TK.render();
        })();
      }
    } else if (e.key === 'ArrowRight') { cancelPendingNext(); nextQ(); }
    else if (e.key === 'ArrowLeft' && S.idx > 0) { cancelPendingNext(); S.idx--; TK.render(); saveSession(); }
    else if (e.key === 'Enter') flowNext();
  });

  function nextQ() {
    if (!S) return;
    if (S.idx < S.questions.length - 1) { S.idx++; TK.render(); saveSession(); }
    else if (S.feedback === 'per') submitAll(false);
    else TK.toast('这是最后一题，可以交卷了');
  }

  /* 一题一分流：「提交本题」与「下一题」走同一条路——
   * 逐题模式（反馈=每题）下没判过就先判分（未作答按 0 分）、把得分亮出来，
   * 停 AUTO_NEXT_MS 再自动翻到下一题；末题则自动交卷。已判过的立即翻页。 */
  function flowNext() {
    if (!S || S.submitted) return;
    cancelPendingNext();
    var q = cur();
    if (!q) return;
    if (S.feedback === 'per' && S.mode !== 'recite' && !S.judged[q.id]) {
      S.judged[q.id] = gradeNow(q);
      var g = S.judged[q.id];
      var msg = g.verdict === 'right' ? '答对 +' + round2(g.score) + ' 分'
        : g.verdict === 'half' ? '部分正确 +' + round2(g.score) + ' 分'
        : g.verdict === 'empty' ? '未作答 0 分' : '答错 0 分';
      saveSession();
      TK.render();
      TK.toast(msg, g.ok ? 'ok' : 'warn');
      var at = S.idx;
      pendingNext = setTimeout(function () {
        pendingNext = null;
        if (!S || S.submitted || S.idx !== at) return;
        nextQ();
      }, AUTO_NEXT_MS);
      return;
    }
    nextQ();
  }

  function findResultQ(id) {
    if (!S || !S.result || !id) return null;
    var hit = S.result.details.filter(function (d) { return d.q.id === id; })[0];
    return hit ? hit.q : null;
  }
  function copyQuestion(q) {
    if (!q) return;
    TK.copyText(C.questionText(q), '题目已复制');
  }
  function shareQuestion(q, idx) {
    if (!q) return;
    var txt = C.shareText(q, S ? S.bankName : '', idx);
    if (navigator.share) {
      navigator.share({ title: '刷题宝典 · 题目分享', text: txt }).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        TK.copyText(txt, '分享文案已复制，粘贴发给同学吧');
      });
      return;
    }
    TK.copyText(txt, '分享文案已复制，粘贴发给同学吧');
  }

  /* 离开练习页就停表（会话留着，回来还能继续） */
  TK.afterRender = function (r) {
    if (r.view !== 'practice' || !S || S.submitted) stopTimer();
    if (r.view === 'practice' && S && !S.submitted) startTimer();
    if (r.view === 'editor') {
      var s = document.getElementById('edSearch');
      if (s && document.activeElement !== s) { /* 保持列表不动 */ }
    }
  };

  /* ---------------- 导 Word / 导文本 ---------------- */

  /* 借用导出助手的 docx 生成器（lib/docx.js），把题库拼成它能吃的文档模型 */
  function bankToModel(b) {
    var blocks = [];
    var part = 0;
    C.TYPE_ORDER.forEach(function (k) {
      var list = b.questions.filter(function (q) { return q.type === k; });
      if (!list.length) return;
      part++;
      blocks.push({ kind: 'section', text: '第 ' + part + ' 部分　' + C.TYPES[k].label + '（共 ' + list.length + ' 题）' });
      list.forEach(function (q, i) {
        var rows = (q.options || []).map(function (o) { return [o.key + '. ' + o.text]; });
        var answers = [];
        /* 题型写进文档，导回来的 Word 才能按原题型还原 */
        answers.push({ text: '题型：' + C.TYPES[k].label, color: '888888' });
        answers.push({ text: '答案：' + bankAnswerText(q), bold: true, color: '137333' });
        if (q.analysis) answers.push({ text: '解析：' + q.analysis, color: '444444' });
        if (Number(q.score) > 0) answers.push({ text: '分值：' + q.score + ' 分', color: '666666' });
        blocks.push({
          kind: 'question',
          head: (i + 1) + '. ',
          stem: q.stem,
          rows: rows,
          twoCol: false,
          answers: answers,
          latex: q.latex || []
        });
      });
    });
    if (!blocks.length) blocks.push({ kind: 'note', text: '（题库是空的）' });
    return {
      title: b.name,
      meta: [b.subject || '题库', '共 ' + b.questions.length + ' 题 · 导出 ' + TK.dateText(TK.now())],
      blocks: blocks
    };
  }

  function bankAnswerText(q) {
    var ans = C.answerOf(q);
    if (q.type === 'judge') return ans[0] === 'T' ? '对' : '错';
    if (q.type === 'blank') return ans.map(function (g) { return g.join(' / '); }).join('；');
    if (q.type === 'short') return ans.join('；');
    return ans.join('');
  }

  TK.exportDocx = function (b) {
    if (!window.CXZ_DOCX) {
      TK.toast('Word 生成器没加载，先导出 JSON', 'err');
      return;
    }
    try {
      var model = bankToModel(b);
      var bytes = window.CXZ_DOCX.build(model, []);
      TK.download(TK.safeName(b.name) + '.docx',
        new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
      TK.toast('Word 已导出');
    } catch (e) {
      TK.toast('导出失败：' + e.message, 'err');
    }
  };

  TK.bankToText = function (b) {
    var out = [b.name + (b.subject ? '（' + b.subject + '）' : ''), ''];
    C.TYPE_ORDER.forEach(function (k, ki) {
      var list = b.questions.filter(function (q) { return q.type === k; });
      if (!list.length) return;
      out.push(['一', '二', '三', '四', '五'][ki] + '、' + C.TYPES[k].label + '（共 ' + list.length + ' 题）');
      list.forEach(function (q, i) {
        out.push((i + 1) + '. ' + q.stem);
        (q.options || []).forEach(function (o) { out.push('   ' + o.key + '. ' + o.text); });
        out.push('   答案：' + bankAnswerText(q));
        if (q.analysis) out.push('   解析：' + q.analysis);
        out.push('');
      });
    });
    return out.join('\n');
  };
})();
