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
      streak: S.streak || 0, best: S.best || 0,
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
  /* 打开应用时自动接着上次没做完的那份进度（取最近更新的一份） */
  TK.autoResume = function () {
    if (S && !S.submitted) return false;
    var view = (TK.route && TK.route().view) || 'home';
    if (view !== 'home' && view !== 'practice') return false;
    var all = sessAll();
    var best = null, bestId = '';
    Object.keys(all).forEach(function (id) {
      var v = all[id];
      if (!v || !v.ids || !v.ids.length || !bank(id)) return;
      if (!best || (Number(v.at) || 0) > (Number(best.at) || 0)) { best = v; bestId = id; }
    });
    if (!best) return false;
    if (!TK.resumeSession(bestId)) return false;
    var n = Math.min(best.ids.length, (Number(best.idx) || 0) + 1);
    TK.toast('已接着上次继续：第 ' + n + ' / ' + best.ids.length + ' 题');
    return true;
  };

  /* ---------------- 收藏 / 笔记 / 标签（全部按题库分开存） ---------------- */

  var STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4.6l2.3 4.9 5.2.7-3.8 3.7.9 5.3L12 17.6 7.4 20.2l.9-5.3L4.5 10.2l5.2-.7z" fill="currentColor"/></svg>';

  function isFavQ(bankId, qid) {
    return !!(bankId && ((TK.state().fav[bankId] || {})[qid]));
  }
  function toggleFavQ(qf, bankId) {
    if (!qf || !bankId) return;
    var st = TK.state();
    var f = st.fav[bankId] = st.fav[bankId] || {};
    if (f[qf.id]) { delete f[qf.id]; TK.toast('已取消收藏'); }
    else { f[qf.id] = Date.now(); TK.toast('已收藏（键盘 F）'); }
    TK.save(true);
    TK.render();
  }
  function noteOf(bankId, qid) {
    var ns = TK.state().notes || {};
    return (ns[bankId] && ns[bankId][qid]) || null;
  }
  function setNote(bankId, qid, text) {
    if (!bankId || !qid) return;
    var st = TK.state();
    if (!st.notes) st.notes = {};
    var m = st.notes[bankId] = st.notes[bankId] || {};
    var v = String(text == null ? '' : text);
    if (!v.trim()) delete m[qid];
    else m[qid] = { text: v, at: Date.now() };
    TK.save();
  }
  function tagsOf(bankId, qid) {
    var ms = TK.state().marks || {};
    return ((ms[bankId] || {})[qid] || []).slice();
  }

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
      sheetOpen: TK.state().prefs.sheetOpen !== false,
      streak: 0, best: 0,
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
      S.streak = Number(r.streak) || 0;
      S.best = Math.max(Number(r.best) || 0, S.streak);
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

  /* ---------------- 实时正确率 / 连对 ---------------- */
  function liveStats() {
    var j = 0, r = 0;
    if (S) S.questions.forEach(function (q) {
      var g = S.judged[q.id];
      if (g) { j++; if (g.verdict === 'right') r++; }
    });
    return { judged: j, right: r, pct: j ? Math.round(r / j * 100) : null };
  }
  function noteStreak(g) {
    if (!S) return;
    if (g.verdict === 'right') {
      S.streak = (Number(S.streak) || 0) + 1;
      if (S.streak > (Number(S.best) || 0)) S.best = S.streak;
    } else if (g.verdict !== 'manual') {
      S.streak = 0;
    }
  }

  /* ---------------- 答对 / 连对 Combo 特效（可在设置里分别关闭） ---------------- */
  function fxOn(key) { return TK.state().prefs[key] !== false; }
  function fxPlayCorrect() {
    if (!fxOn('fxCorrect') || typeof document === 'undefined') return;
    var card = document.querySelector('.qcard');
    if (card) {
      card.classList.remove('fx-correct');
      void card.offsetWidth;
      card.classList.add('fx-correct');
    }
    var host = document.createElement('div');
    host.className = 'fx-burst';
    host.setAttribute('aria-hidden', 'true');
    var tick = document.createElement('b');
    tick.className = 'fx-tick';
    tick.textContent = '✓';
    host.appendChild(tick);
    var colors = ['#22c55e', '#16a34a', '#fbbf24', '#38bdf8', '#f472b6'];
    for (var i = 0; i < 14; i++) {
      var bit = document.createElement('i');
      bit.className = 'fx-bit';
      bit.style.setProperty('--a', String(Math.round(i / 14 * 360 + Math.random() * 10)) + 'deg');
      bit.style.setProperty('--d', String(Math.round(46 + Math.random() * 46)) + 'px');
      bit.style.setProperty('--h', colors[i % colors.length]);
      bit.style.animationDelay = Math.round(Math.random() * 70) + 'ms';
      host.appendChild(bit);
    }
    document.body.appendChild(host);
    setTimeout(function () { if (host.parentNode) host.parentNode.removeChild(host); }, 1100);
  }
  function fxPlayCombo(n) {
    if (!fxOn('fxCombo') || typeof document === 'undefined') return;
    n = Number(n) || 0;
    if (n < 2) return;
    var el = document.createElement('div');
    el.className = 'fx-combo' + (n >= 5 ? ' hot5' : (n >= 3 ? ' hot' : ''));
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = 'Combo <span>×' + n + '</span>';
    document.body.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 1500);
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
    var sheetOpen = S.sheetOpen !== false;
    var perLive = S.mode !== 'recite' && S.feedback === 'per';
    var live = liveStats();
    var streakN = Number(S.streak) || 0;
    var canRand = !judged && S.mode !== 'recite' &&
      (q.type === 'single' || q.type === 'multiple' || q.type === 'judge');
    /* 考试模式（或「交卷后看答案」）：答题卡把没作答的格子标出来 */
    var isExam = S.mode === 'exam' || S.feedback === 'end';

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
    var note = noteOf(S.bankId, q.id);
    var noteOpen = !!S.noteOpen;
    var noteHtml = noteOpen
      ? '<div class="note-box"><textarea id="noteIn" class="area" rows="3" placeholder="写点笔记：易错点、记忆口诀、老师强调…（自动保存）">' + esc(note ? note.text : '') + '</textarea>' +
        '<div class="note-foot"><span class="hint">自动保存到本机</span>' +
        (note ? '<button class="btn ghost sm" data-act="noteDel">清空笔记</button>' : '') + '</div></div>'
      : (note ? '<button class="note-peek" data-act="toggleNote">笔记：' + esc(note.text.replace(/\s+/g, ' ').slice(0, 60)) + (note.text.length > 60 ? '…' : '') + '</button>' : '');
    var tags = tagsOf(S.bankId, q.id);
    return '' +
      '<div class="quiz-top">' +
      '<button class="btn ghost sm" data-act="quit">退出</button>' +
      '<div class="quiz-title">' + esc(S.bankName) + '</div>' +
      '<div class="quiz-right">' +
      '<span class="elapsed" id="elapsedText" title="本次练习已用时间">用时 ' + C.fmtClock(elapsedMs()) + '</span>' +
      (S.deadline ? '<span class="timer" id="timerText">' + leftText() + '</span>' : '') +
      '</div>' +
      '</div>' +
      '<div class="progress"><i style="width:' + Math.round((doneN / total) * 100) + '%"></i></div>' +
      '<div class="quiz-meta"><span>第 ' + (S.idx + 1) + ' / ' + total + ' 题</span>' +
      '<span class="chip t-' + q.type + '">' + typeLabel(q.type) + '</span>' +
      (q.type === 'multiple' && C.partialOf(q) ? '<span class="chip">少选得 ' + C.partialOf(q) + ' 分/项</span>' : '') +
      '<span class="muted">已答 ' + doneN + '</span>' +
      (perLive ? '<span class="live-stat" id="accText" title="本次已判 ' + live.judged + ' 题，对 ' + live.right + ' 题">正确率 ' +
        (live.pct == null ? '—' : live.pct + '%') + '</span>' : '') +
      (perLive ? '<span class="combo' + (streakN >= 3 ? ' hot' : '') + '" id="comboText" title="连续答对（答错清零），最高连对 ' +
        (S.best || 0) + '">连对 ' + streakN + '</span>' : '') +
      '</div>' +
      '<article class="qcard">' +
      '<button class="star qstar' + (isFav ? ' on' : '') + '" data-act="qFav" title="' + (isFav ? '取消收藏' : '收藏本题') + '（键盘 F）" aria-label="收藏本题" aria-pressed="' + (isFav ? 'true' : 'false') + '">' + STAR_SVG + '</button>' +
      '<div class="qstem qlink" data-act="bingQ" title="点击在 Bing 搜索这道题">' + M(q.stem) + '</div>' +
      body + fb + noteHtml +
      '</article>' +
      '<div class="quiz-foot">' +
      '<button class="btn" data-act="prev"' + (canPrev ? '' : ' disabled') + '>上一题</button>' +
      (S.feedback === 'per' && !judged && S.mode !== 'recite'
        ? '<button class="btn pri" data-act="check">提交本题</button>' : '') +
      (last ? '<button class="btn pri" data-act="submit">交卷</button>'
        : '<button class="btn pri" data-act="next">下一题</button>') +
      '</div>' +
      '<div class="tool-bar">' +
      '<button class="btn sm" data-act="randAns" title="随机选一个答案；每点一次都重新随机，且与当前所选不同"' + (canRand ? '' : ' disabled') + '>随机选</button>' +
      '<button class="btn sm" data-act="copyQ" title="复制题目（题干和选项）">复制题目</button>' +
      '<button class="btn sm" data-act="shareQ" title="分享这道题的卡片图">分享</button>' +
      '<button class="btn sm' + (note ? ' on' : '') + '" data-act="toggleNote" title="给这道题写笔记（自动保存）">笔记' + (note ? ' ●' : '') + '</button>' +
      '<button class="btn sm' + (tags.length ? ' on' : '') + '" data-act="qTag" title="收藏标签 / 自建分类">标签' + (tags.length ? ' ' + tags.length : '') + '</button>' +
      '<button class="btn sm" data-act="toggleSheet" title="展开/折叠答题卡">答题卡' + (sheetOpen ? ' ▾' : ' ▸') + '</button>' +
      '</div>' +
      (sheetOpen
        ? '<div class="navigator">' + S.questions.map(function (qq, i) {
          var cls = 'dot' + (i === S.idx ? ' cur' : '') + (answered(qq) ? ' done' : '');
          if (S.feedback === 'per' && S.judged[qq.id]) cls += S.judged[qq.id].ok ? ' ok' : ' bad';
          else if (isExam && !answered(qq)) cls += ' unans';
          return '<button class="' + cls + '" data-act="jump" data-i="' + i + '">' + (i + 1) + '</button>';
        }).join('') + '</div>'
        : '<button class="sheet-bar" data-act="toggleSheet">答题卡（已答 ' + doneN + ' / ' + total + '）▸ 点开</button>');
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
      if (!S.judged[q.id]) { S.judged[q.id] = g; noteStreak(g); }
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
      best: S.best || 0,
      details: details,
      auto: !!auto
    };
    /* 落记录 */
    var st = TK.state();
    st.records.push({
      at: new Date().toISOString(), bankId: S.bankId, bankName: S.bankName,
      mode: S.mode, total: S.result.total, score: S.result.score, max: S.result.max,
      right: right, wrong: wrong, half: half, empty: empty, usedMs: S.result.usedMs,
      best: S.best || 0,
      seed: S.seed || '', chapters: S.chapters || [], tags: S.tags || [], diffs: S.diffs || []
    });
    if (st.records.length > 500) st.records = st.records.slice(-500);
    /* 错题本：答错计次；答对累计连续答对次数，满 N 次移出错题本；没作答不进也不扣 */
    var w = st.wrong[S.bankId] = st.wrong[S.bankId] || {};
    var clearN = st.prefs.wrongClearN == null ? 2 : Number(st.prefs.wrongClearN);
    var movedOut = 0;
    var nowMs = Date.now();
    details.forEach(function (d) {
      if (d.g.verdict === 'empty') return;
      var res = C.recordWrong(w, d.q.id, d.g.verdict === 'right', clearN, nowMs);
      w = st.wrong[S.bankId] = res.w;
      if (res.movedOut) movedOut++;
    });
    S.result.movedOut = movedOut;
    S.result.wrongClearN = clearN;
    TK.save(true);
    TK.render();
  }

  /* 当前评价等级方案：自定义优先，否则预设名（默认 default） */
  function evalScheme() {
    var p = (TK.state && TK.state().prefs) || {};
    if (p.evalPreset === 'custom' && p.evalCustom && p.evalCustom.grades && p.evalCustom.grades.length) return p.evalCustom;
    return p.evalPreset || 'default';
  }
  function evalWeights() {
    var p = (TK.state && TK.state().prefs) || {};
    var w = p.evalWeights;
    return w && w.on ? w : null;
  }

  /* 点击题目 → 新标签页打开 Bing 搜索（题干 + 选项） */
  function bingQuery(q) {
    var parts = [C.stripTex(String(q.stem || ''))];
    (q.options || []).forEach(function (o) {
      parts.push(String(o.key || '') + '. ' + C.stripTex(String(o.text || '')));
    });
    return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 300);
  }
  function openBing(q) {
    var url = 'https://cn.bing.com/search?q=' + encodeURIComponent(bingQuery(q));
    var w = null;
    try { w = window.open(url, '_blank'); } catch (e) { w = null; }
    if (w) { try { w.opener = null; } catch (e) { /* 忽略 */ } }
    else TK.toast('浏览器拦了新标签页，请再点一次题目', 'err');
  }

  function resultView() {
    var r = S.result;
    var rate = r.max ? Math.round(r.score / r.max * 1000) / 10 : 0;
    var ev = C.evalStats(r, evalScheme(), evalWeights());
    var list = r.details.map(function (d, i) {
      var q = d.q;
      var mine = '';
      var a = S.answers[q.id] || {};
      if (q.type === 'single' || q.type === 'multiple') mine = (a.keys || []).join('');
      else if (q.type === 'judge') mine = a.judge === 'T' ? '对' : a.judge === 'F' ? '错' : '';
      else mine = (a.text || []).filter(Boolean).join(' / ');
      var rFav = isFavQ(S.bankId, q.id);
      var rNote = noteOf(S.bankId, q.id);
      return '<li class="res-row ' + (d.g.verdict === 'right' ? 'ok' : d.g.verdict === 'half' ? 'half' : 'bad') + '">' +
        '<div class="res-top"><span class="no">' + (i + 1) + '</span>' +
        '<span class="chip t-' + q.type + '">' + typeLabel(q.type) + '</span>' +
        '<button class="btn sm ghost res-tool" data-act="copyQ" data-qid="' + esc(q.id) + '" title="复制这道题">复制</button>' +
        '<button class="btn sm ghost res-tool" data-act="shareQ" data-qid="' + esc(q.id) + '" title="分享这道题">分享</button>' +
        '<button class="star res-star' + (rFav ? ' on' : '') + '" data-act="qFav" data-qid="' + esc(q.id) + '" title="' + (rFav ? '取消收藏' : '收藏本题') + '" aria-label="收藏本题">' + STAR_SVG + '</button>' +
        '<span class="pts">' + round2(d.g.score) + '/' + round2(d.g.max) + '</span></div>' +
        '<div class="res-stem res-link" data-act="bingQ" data-qid="' + esc(q.id) + '" title="点击在 Bing 搜索这道题">' + M(q.stem) + '</div>' +
        '<div class="res-ans"><span class="mine">你的：' + esc(mine || '未作答') + '</span>' +
        '<span class="right">正确：' + esc(answerText(q)) + '</span></div>' +
        (q.analysis ? '<div class="res-ana">' + M(q.analysis) + '</div>' : '') +
        (rNote ? '<div class="res-note"><b>笔记：</b>' + esc(rNote.text) + '</div>' : '') +
        '</li>';
    }).join('');
    return '' +
      '<div class="result-hero">' +
      '<div class="score">' + r.score + '<small> / ' + r.max + '</small></div>' +
      '<div class="rate">得分率 ' + rate + '%' +
      '<span class="grade-badge" style="--gc:' + ev.color + '">评级 ' + ev.grade + ' · ' + ev.name + '</span></div>' +
      '<div class="res-meta"><span>共 ' + r.total + ' 题</span><span>对 ' + r.right + '</span>' +
      '<span>半对 ' + r.half + '</span><span>错 ' + r.wrong + '</span><span>用时 ' + C.fmtClock(r.usedMs) + '</span>' +
      (r.best ? '<span>最高连对 ' + r.best + '</span>' : '') + '</div>' +
      dimsHtml(ev) +
      (r.auto ? '<p class="hint">时间到自动交卷。</p>' : '') +
      (r.movedOut ? '<p class="hint moved-out">错题本：有 ' + r.movedOut + ' 道题连续答对 ' + (r.wrongClearN || 2) + ' 次，已移出错题本。</p>' : '') +
      (S.seed ? '<p class="seed-line">种子 <code>' + esc(S.seed) + '</code>' +
        '<button class="btn sm ghost" data-act="copySeed">复制</button>' +
        '<button class="btn sm ghost" data-act="sameSeed">同种子再来一套</button></p>' : '') +
      '</div>' +
      '<div class="row wrap">' +
      '<button class="btn pri" data-act="again">再练一次</button>' +
      '<button class="btn" data-act="evalImg">生成评价图</button>' +
      '<button class="btn" data-act="shareResult">分享成绩</button>' +
      '<button class="btn" data-act="wrongAfter">只看错题</button>' +
      '<button class="btn ghost" data-act="home">回题库</button>' +
      '</div>' +
      '<ul class="res-list">' + list + '</ul>';
  }

  /* 结果页上的多维度评价：四类题型正确率 + 错误率 + 均速 */
  function dimsHtml(ev) {
    if (!ev || !ev.total) return '';
    var out = '';
    ev.types.forEach(function (t) {
      if (!t.n) return;
      out += '<span class="dim"><i style="background:' + (TYPE_COLOR[t.type] || ev.color) + '"></i>' +
        t.label + '正确率 ' + t.acc + '%（' + t.right + '/' + t.n + '）</span>';
    });
    out += '<span class="dim">错误率 ' + ev.wrongPct + '%</span>';
    out += '<span class="dim">均速 ' + ev.avgSec + ' 秒/题</span>';
    if (ev.weighted) out += '<span class="dim dim-w">综合分 ' + ev.composite + '%（正确率 ' + ev.accuracy + '% × ' + ev.weights.pct.accuracy + '% · 速度 ' + ev.speed + ' × ' + ev.weights.pct.speed + '% · 完成率 ' + ev.completion + '% × ' + ev.weights.pct.completion + '%）</span>';
    return '<div class="res-dims">' + out + '</div>';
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
  /* 评价图配色：深色（默认）/ 浅色。ep(色值) 在浅色下换成对应浅色，未列出的一律保持原色 */
  var EP = {};
  function ep(c) { return EP[c] || c; }
  function evalPalette(skin) {
    if (skin !== 'light') return {};
    return {
      '#0c1426': '#f6f8fc', '#111d34': '#eef3fb', '#0a1120': '#e6edf8',
      'rgba(56,189,248,0.16)': 'rgba(14,165,233,0.12)',
      'rgba(0,0,0,0)': 'rgba(255,255,255,0)',
      '#f8fafc': '#0f172a', '#f1f5f9': '#1e293b',
      'rgba(255,255,255,0.055)': 'rgba(255,255,255,0.92)',
      'rgba(255,255,255,0.10)': 'rgba(15,23,42,0.10)',
      'rgba(255,255,255,0.08)': 'rgba(15,23,42,0.08)',
      'rgba(255,255,255,0.09)': 'rgba(15,23,42,0.09)',
      'rgba(226,232,240,0.55)': 'rgba(15,23,42,0.60)',
      'rgba(226,232,240,0.72)': 'rgba(15,23,42,0.78)',
      'rgba(226,232,240,0.52)': 'rgba(15,23,42,0.58)',
      'rgba(226,232,240,0.50)': 'rgba(15,23,42,0.56)',
      'rgba(226,232,240,0.42)': 'rgba(15,23,42,0.48)',
      'rgba(226,232,240,0.45)': 'rgba(15,23,42,0.50)',
      'rgba(226,232,240,0.35)': 'rgba(15,23,42,0.40)',
      'rgba(226,232,240,0.62)': 'rgba(15,23,42,0.68)',
      '#86efac': '#16a34a', '#fda4af': '#e11d48', '#fb7185': '#e11d48', '#34d399': '#059669'
    };
  }
  function evalCard(ctx, x, y, w, h, r) {
    evalRound(ctx, x, y, w, h, r);
    ctx.fillStyle = ep('rgba(255,255,255,0.055)');
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = ep('rgba(255,255,255,0.10)');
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

  function drawEval(cv, r, bankName, scale, skin) {
    EP = evalPalette(skin);
    var ev = C.evalStats(r, evalScheme(), evalWeights());
    var sc = scale || 1;
    cv.width = Math.round(EVAL_W * sc); cv.height = Math.round(EVAL_H * sc);
    var ctx = cv.getContext('2d');
    ctx.setTransform(sc, 0, 0, sc, 0, 0);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    /* 背景与光晕 */
    var bg = ctx.createLinearGradient(0, 0, EVAL_W, EVAL_H);
    bg.addColorStop(0, ep('#0c1426'));
    bg.addColorStop(0.55, ep('#111d34'));
    bg.addColorStop(1, ep('#0a1120'));
    ctx.fillStyle = bg; ctx.fillRect(0, 0, EVAL_W, EVAL_H);
    var glow1 = ctx.createRadialGradient(110, 90, 0, 110, 90, 460);
    glow1.addColorStop(0, evalHexA(ev.color, 0.30)); glow1.addColorStop(1, ep('rgba(0,0,0,0)'));
    ctx.fillStyle = glow1; ctx.fillRect(0, 0, EVAL_W, EVAL_H);
    var glow2 = ctx.createRadialGradient(EVAL_W - 80, EVAL_H - 60, 0, EVAL_W - 80, EVAL_H - 60, 420);
    glow2.addColorStop(0, ep('rgba(56,189,248,0.16)')); glow2.addColorStop(1, ep('rgba(0,0,0,0)'));
    ctx.fillStyle = glow2; ctx.fillRect(0, 0, EVAL_W, EVAL_H);

    /* 顶栏 */
    var now = new Date();
    ctx.textAlign = 'left';
    ctx.fillStyle = ep('#f8fafc'); ctx.font = '700 26px ' + EVAL_FONT;
    ctx.fillText('刷题宝典 · 练习报告', 40, 68);
    ctx.textAlign = 'right';
    ctx.fillStyle = ep('rgba(226,232,240,0.55)'); ctx.font = '400 14px ' + EVAL_MONO;
    ctx.fillText(now.getFullYear() + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate()) + ' ' +
      p2(now.getHours()) + ':' + p2(now.getMinutes()), EVAL_W - 40, 66);

    /* 评级卡：等级名长短不一（TrackLost / EX+ 等），自动缩字号塞进圆里 */
    var gx = 40, gy = 100, gw = 680, gh = 226;
    evalCard(ctx, gx, gy, gw, gh, 28);
    var lx = gx + 112, ly = gy + 113, lr = 78;
    ctx.beginPath(); ctx.arc(lx, ly, lr, 0, Math.PI * 2);
    ctx.fillStyle = evalHexA(ev.color, 0.16); ctx.fill();
    ctx.lineWidth = 4; ctx.strokeStyle = evalHexA(ev.color, 0.85); ctx.stroke();
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    var gText = String(ev.grade == null ? '' : ev.grade);
    var gfs = 96;
    ctx.font = '700 ' + gfs + 'px ' + EVAL_FONT;
    while (gfs > 20 && ctx.measureText(gText).width > lr * 1.62) {
      gfs -= 2; ctx.font = '700 ' + gfs + 'px ' + EVAL_FONT;
    }
    ctx.fillStyle = ev.color;
    ctx.fillText(gText, lx, ly + 4);
    ctx.restore();

    var tx = gx + 226;
    ctx.textAlign = 'left';
    ctx.fillStyle = ep('#f8fafc'); ctx.font = '700 30px ' + EVAL_FONT;
    ctx.fillText(ev.name || '', tx, gy + 62);
    ctx.fillStyle = ep('rgba(226,232,240,0.72)'); ctx.font = '600 17px ' + EVAL_FONT;
    ctx.fillText('得分 ' + round2(ev.score) + ' / ' + round2(ev.max) + '   ·   得分率 ' + ev.rate + '%', tx, gy + 100);
    ctx.fillStyle = ep('rgba(226,232,240,0.52)'); ctx.font = '400 14.5px ' + EVAL_FONT;
    evalWrapText(ctx, ev.tip || '', tx, gy + 134, gw - 226 - 30, 22, 2);

    /* 五格统计条：题数 / 答对 / 错误率 / 均速 / 用时 */
    var sx = 40, sy = 346, sw = 680, sh = 66;
    evalCard(ctx, sx, sy, sw, sh, 18);
    var pills = [
      ['题数', String(ev.total), ep('#f8fafc')],
      ['答对', String(ev.right), ep('#86efac')],
      ['错误率', ev.wrongPct + '%', ev.wrong > 0 ? ep('#fda4af') : ep('#f8fafc')],
      ['均速', ev.avgSec + ' 秒', ep('#f8fafc')],
      ['用时', C.fmtClock(r.usedMs), ep('#f8fafc')]
    ];
    pills.forEach(function (p, i) {
      var cx = sx + sw * (i + 0.5) / 5;
      ctx.textAlign = 'center';
      ctx.fillStyle = ep('rgba(226,232,240,0.50)'); ctx.font = '400 12.5px ' + EVAL_FONT;
      ctx.fillText(p[0], cx, sy + 25);
      ctx.fillStyle = p[2]; ctx.font = '700 19px ' + EVAL_MONO;
      ctx.fillText(evalFit(ctx, p[1], sw / 5 - 14), cx, sy + 52);
      if (i > 0) {
        ctx.strokeStyle = ep('rgba(255,255,255,0.08)'); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(sx + sw * i / 5, sy + 16); ctx.lineTo(sx + sw * i / 5, sy + sh - 16); ctx.stroke();
      }
    });

    /* 各题型正确率（四类分卡） */
    ctx.textAlign = 'left';
    ctx.fillStyle = ep('#f8fafc'); ctx.font = '700 18px ' + EVAL_FONT;
    ctx.fillText('各题型正确率', 42, 452);
    ctx.textAlign = 'right';
    ctx.fillStyle = ep('rgba(226,232,240,0.42)'); ctx.font = '400 13px ' + EVAL_FONT;
    ctx.fillText('按题型看答对率与得分', EVAL_W - 42, 451);
    var cellW = (680 - 16) / 2, cellH = 122;
    ev.types.forEach(function (t, i) {
      var col = i % 2, row = Math.floor(i / 2);
      var cx0 = 40 + col * (cellW + 16), cy0 = 470 + row * (cellH + 14);
      var color = TYPE_COLOR[t.type] || ev.color;
      evalCard(ctx, cx0, cy0, cellW, cellH, 20);
      evalRound(ctx, cx0, cy0 + 18, 5, cellH - 36, 2.5);
      ctx.fillStyle = color; ctx.fill();
      ctx.textAlign = 'left';
      ctx.fillStyle = ep('#f8fafc'); ctx.font = '700 18px ' + EVAL_FONT;
      ctx.fillText(t.label, cx0 + 20, cy0 + 34);
      ctx.textAlign = 'right';
      ctx.fillStyle = ep('rgba(226,232,240,0.50)'); ctx.font = '400 13px ' + EVAL_FONT;
      ctx.fillText(t.n ? '答对 ' + t.right + ' / ' + t.n : '本次未考', cx0 + cellW - 18, cy0 + 33);
      ctx.textAlign = 'left';
      if (t.n) {
        ctx.fillStyle = ep('#f8fafc'); ctx.font = '700 32px ' + EVAL_MONO;
        var accText = t.acc + '%';
        var accW = ctx.measureText(accText).width;
        ctx.fillText(accText, cx0 + 20, cy0 + 80);
        ctx.fillStyle = ep('rgba(226,232,240,0.45)'); ctx.font = '500 12.5px ' + EVAL_FONT;
        ctx.fillText('正确率', cx0 + 20 + accW + 8, cy0 + 80);
        ctx.textAlign = 'right';
        ctx.fillStyle = ep('rgba(226,232,240,0.55)'); ctx.font = '500 12.5px ' + EVAL_MONO;
        ctx.fillText('得分 ' + round2(t.score) + ' / ' + round2(t.max), cx0 + cellW - 18, cy0 + 79);
        ctx.textAlign = 'left';
      } else {
        ctx.fillStyle = ep('rgba(226,232,240,0.35)'); ctx.font = '600 22px ' + EVAL_FONT;
        ctx.fillText('未考 · 0%', cx0 + 20, cy0 + 77);
      }
      var bx = cx0 + 20, by = cy0 + 96, bw = cellW - 38, bh = 8;
      evalRound(ctx, bx, by, bw, bh, 4); ctx.fillStyle = ep('rgba(255,255,255,0.09)'); ctx.fill();
      if (t.n && t.acc > 0) {
        evalRound(ctx, bx, by, Math.max(bh, bw * Math.min(1, t.acc / 100)), bh, 4);
        ctx.fillStyle = color; ctx.fill();
      }
    });

    /* 多维度评价（左：五维雷达） */
    var my = 750, mh = 292;
    var rx0 = 40, rw = 322;
    evalCard(ctx, rx0, my, rw, mh, 24);
    ctx.textAlign = 'left';
    ctx.fillStyle = ep('#f8fafc'); ctx.font = '700 18px ' + EVAL_FONT;
    ctx.fillText('多维度评价', rx0 + 22, my + 32);
    var byType = {};
    ev.types.forEach(function (t) { byType[t.type] = t; });
    var axes = [
      { label: '单选', v: byType.single && byType.single.n ? byType.single.acc : -1 },
      { label: '多选', v: byType.multiple && byType.multiple.n ? byType.multiple.acc : -1 },
      { label: '判断', v: byType.judge && byType.judge.n ? byType.judge.acc : -1 },
      { label: '填空', v: byType.blank && byType.blank.n ? byType.blank.acc : -1 },
      { label: '速度', v: ev.speed }
    ];
    var rcx = rx0 + 161, rcy = my + 152, rr = 72;
    var ptOf = function (i, val) {
      var ang = -Math.PI / 2 + i * Math.PI * 2 / 5;
      var rad = rr * Math.max(0, Math.min(100, val)) / 100;
      return { x: rcx + Math.cos(ang) * rad, y: rcy + Math.sin(ang) * rad };
    };
    var poly = function (vals, rad) {
      ctx.beginPath();
      for (var i = 0; i < 5; i++) {
        var ang = -Math.PI / 2 + i * Math.PI * 2 / 5;
        var x = rcx + Math.cos(ang) * rad, y = rcy + Math.sin(ang) * rad;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
    };
    [0.25, 0.5, 0.75, 1].forEach(function (f) {
      poly(null, rr * f);
      ctx.strokeStyle = ep(f === 1 ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.08)');
      ctx.lineWidth = 1; ctx.stroke();
    });
    for (var ai = 0; ai < 5; ai++) {
      var ang0 = -Math.PI / 2 + ai * Math.PI * 2 / 5;
      ctx.beginPath(); ctx.moveTo(rcx, rcy);
      ctx.lineTo(rcx + Math.cos(ang0) * rr, rcy + Math.sin(ang0) * rr);
      ctx.strokeStyle = ep('rgba(255,255,255,0.08)'); ctx.lineWidth = 1; ctx.stroke();
    }
    ctx.beginPath();
    axes.forEach(function (ax, i) {
      var p = ptOf(i, ax.v < 0 ? 0 : ax.v);
      if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.fillStyle = evalHexA(ev.color, 0.22); ctx.fill();
    ctx.strokeStyle = ev.color; ctx.lineWidth = 2.5; ctx.stroke();
    axes.forEach(function (ax, i) {
      var p = ptOf(i, ax.v < 0 ? 0 : ax.v);
      ctx.beginPath(); ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = ev.color; ctx.fill();
      var ang = -Math.PI / 2 + i * Math.PI * 2 / 5;
      var lxp = rcx + Math.cos(ang) * (rr + 24), lyp = rcy + Math.sin(ang) * (rr + 24);
      ctx.textAlign = Math.cos(ang) > 0.25 ? 'left' : (Math.cos(ang) < -0.25 ? 'right' : 'center');
      ctx.textBaseline = Math.sin(ang) > 0.3 ? 'top' : (Math.sin(ang) < -0.3 ? 'bottom' : 'middle');
      ctx.fillStyle = ep('rgba(226,232,240,0.72)'); ctx.font = '600 12.5px ' + EVAL_FONT;
      ctx.fillText(ax.label + ' ' + (ax.v < 0 ? '—' : Math.round(ax.v) + '%'), lxp, lyp);
    });
    ctx.textBaseline = 'alphabetic';

    /* 错误率与用时（右卡） */
    var wx = 378, ww = 342;
    evalCard(ctx, wx, my, ww, mh, 24);
    ctx.textAlign = 'left';
    ctx.fillStyle = ep('#f8fafc'); ctx.font = '700 18px ' + EVAL_FONT;
    ctx.fillText('错误率与用时', wx + 22, my + 32);

    var dcx = wx + 92, dcy = my + 134, dr = 54, dlw = 18;
    ctx.lineWidth = dlw;
    ctx.strokeStyle = ep('rgba(255,255,255,0.09)');
    ctx.beginPath(); ctx.arc(dcx, dcy, dr, 0, Math.PI * 2); ctx.stroke();
    var a0 = -Math.PI / 2;
    var wa = Math.PI * 2 * (ev.wrongPct / 100);
    if (ev.wrong > 0 && wa > 0) {
      ctx.strokeStyle = ep('#fb7185');
      ctx.beginPath(); ctx.arc(dcx, dcy, dr, a0, a0 + wa); ctx.stroke();
    }
    if (ev.right > 0) {
      ctx.strokeStyle = ep('#34d399');
      ctx.beginPath(); ctx.arc(dcx, dcy, dr, a0 + wa, a0 + Math.PI * 2); ctx.stroke();
    }
    ctx.save();
    ctx.textAlign = 'center';
    ctx.fillStyle = ep('#f8fafc'); ctx.font = '700 26px ' + EVAL_MONO;
    ctx.fillText(ev.wrongPct + '%', dcx, dcy + 3);
    ctx.fillStyle = ep('rgba(226,232,240,0.50)'); ctx.font = '400 12px ' + EVAL_FONT;
    ctx.fillText('错误率', dcx, dcy + 23);
    ctx.restore();

    var lx2 = wx + 170;
    var legend = function (yy, color, text) {
      ctx.beginPath(); ctx.arc(lx2 + 6, yy - 5, 6, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
      ctx.textAlign = 'left';
      ctx.fillStyle = ep('#f1f5f9'); ctx.font = '600 15px ' + EVAL_FONT;
      ctx.fillText(text, lx2 + 20, yy);
    };
    legend(my + 100, ep('#34d399'), '答对 ' + ev.right + ' 题');
    legend(my + 132, ep('#fb7185'), '错题 ' + ev.wrong + ' 题');
    var extra = [];
    if (ev.half > 0) extra.push('半对 ' + ev.half);
    if (ev.empty > 0) extra.push('未答 ' + ev.empty);
    if (extra.length) {
      ctx.textAlign = 'left';
      ctx.fillStyle = ep('rgba(226,232,240,0.50)'); ctx.font = '400 12.5px ' + EVAL_FONT;
      ctx.fillText('其中 ' + extra.join(' · '), lx2 + 20, my + 154);
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = ep('rgba(226,232,240,0.62)'); ctx.font = '400 13px ' + EVAL_FONT;
    ctx.fillText('正确率 ' + ev.accuracy + '% · 得分率 ' + ev.rate + '%', lx2, my + 186);

    ctx.strokeStyle = ep('rgba(255,255,255,0.08)'); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(wx + 24, my + 216); ctx.lineTo(wx + ww - 24, my + 216); ctx.stroke();
    ctx.textAlign = 'left';
    ctx.fillStyle = ep('#f1f5f9'); ctx.font = '600 14px ' + EVAL_FONT;
    ctx.fillText('用时 ' + C.fmtClock(r.usedMs) + ' · 均速 ' + ev.avgSec + ' 秒/题', wx + 24, my + 248);
    ctx.textAlign = 'right';
    ctx.fillStyle = ev.color; ctx.font = '700 14px ' + EVAL_FONT;
    ctx.fillText('速度分 ' + ev.speed, wx + ww - 24, my + 248);
    ctx.textAlign = 'left';
    ctx.fillStyle = ep('rgba(226,232,240,0.45)'); ctx.font = '400 12px ' + EVAL_FONT;
    ctx.fillText('每题 ≤15 秒记满分，此后每秒 -2 分，≥65 秒归零', wx + 24, my + 272);

    /* 底栏 */
    ctx.strokeStyle = ep('rgba(255,255,255,0.08)'); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(40, 1072); ctx.lineTo(EVAL_W - 40, 1072); ctx.stroke();
    ctx.textAlign = 'left';
    ctx.fillStyle = ep('rgba(226,232,240,0.72)'); ctx.font = '600 15px ' + EVAL_FONT;
    ctx.fillText(evalFit(ctx, '题库：' + String(bankName || ''), 440), 40, 1108);
    ctx.fillStyle = ep('rgba(226,232,240,0.42)'); ctx.font = '400 13px ' + EVAL_FONT;
    ctx.fillText('刷题宝典 · 四类题型 · 多维度评价', 40, 1136);
    ctx.textAlign = 'right';
    ctx.fillStyle = ev.color; ctx.font = '700 15px ' + EVAL_MONO;
    ctx.fillText('xxxgbrcxxx.github.io/tiku', EVAL_W - 40, 1108);
    ctx.fillStyle = ep('rgba(226,232,240,0.42)'); ctx.font = '400 13px ' + EVAL_FONT;
    var schemeList = C.resolveGrades(evalScheme());
    ctx.fillText(evalFit(ctx, '等级 ' + schemeList.map(function (g) { return g.grade; }).join(' / '), 360), EVAL_W - 40, 1136);
  }

  function evalStamp() {
    var d = new Date();
    return d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes());
  }
  function evalSkin() {
    return TK.state().prefs.evalSkin === 'light' ? 'light' : 'dark';
  }
  function evalHistory() {
    return (TK.state().evalHist || []).filter(function (h) { return h && Number(h.total) > 0; });
  }
  /* 评价图历史（存进 localStorage 的 state.evalHist），用来画进步曲线 */
  function saveEvalHistory() {
    if (!S || !S.result) return;
    var r = S.result, ev = C.evalStats(r, evalScheme(), evalWeights());
    var st = TK.state();
    st.evalHist = st.evalHist || [];
    st.evalHist.push({
      at: Date.now(), bankId: S.bankId, bankName: S.bankName,
      total: r.total, right: r.right, wrong: r.wrong, score: r.score, max: r.max,
      rate: ev.rate, grade: ev.grade
    });
    if (st.evalHist.length > 60) st.evalHist = st.evalHist.slice(-60);
    TK.save(true);
    TK.toast('已存进评价图历史（共 ' + st.evalHist.length + ' 条）', 'ok');
  }
  function evalDate(ms) {
    var d = new Date(Number(ms) || 0);
    return (d.getMonth() + 1) + '-' + d.getDate() + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }
  function drawHist(cv, list, scale) {
    var W = 760, H = 430, sc = scale || 1;
    cv.width = Math.round(W * sc); cv.height = Math.round(H * sc);
    cv.style.width = '100%'; cv.style.height = 'auto';
    var ctx = cv.getContext('2d');
    ctx.setTransform(sc, 0, 0, sc, 0, 0);
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    var bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#0c1426'); bg.addColorStop(1, '#0a1120');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#f8fafc'; ctx.font = '700 22px ' + EVAL_FONT;
    ctx.fillText('进步曲线', 32, 44);
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(226,232,240,0.55)'; ctx.font = '400 13px ' + EVAL_FONT;
    ctx.fillText('共 ' + list.length + ' 次评价', W - 32, 42);
    var x0 = 62, x1 = W - 36, y0 = 86, y1 = 344;
    /* 网格 */
    ctx.font = '400 12px ' + EVAL_MONO;
    [0, 25, 50, 75, 100].forEach(function (v) {
      var y = y1 - (y1 - y0) * v / 100;
      ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
      ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(226,232,240,0.45)';
      ctx.fillText(v + '%', x0 - 8, y + 4);
    });
    var pt = function (i, v) {
      var x = list.length === 1 ? (x0 + x1) / 2 : x0 + (x1 - x0) * i / (list.length - 1);
      var y = y1 - (y1 - y0) * Math.max(0, Math.min(100, Number(v) || 0)) / 100;
      return { x: x, y: y };
    };
    var series = [
      { key: 'scoreRate', color: '#38bdf8', label: '得分率' },
      { key: 'rate', color: '#34d399', label: '正确率' }
    ];
    series.forEach(function (s) {
      ctx.strokeStyle = s.color; ctx.lineWidth = 2.5;
      ctx.beginPath();
      list.forEach(function (h, i) {
        var p = pt(i, s.key === 'scoreRate' ? h.rate : (h.total ? Math.round((Number(h.right) || 0) / h.total * 1000) / 10 : 0));
        if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
      list.forEach(function (h, i) {
        var p = pt(i, s.key === 'scoreRate' ? h.rate : (h.total ? Math.round((Number(h.right) || 0) / h.total * 1000) / 10 : 0));
        ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = s.color; ctx.fill();
        ctx.strokeStyle = '#0c1426'; ctx.lineWidth = 1.5; ctx.stroke();
      });
    });
    /* 最后一个点标数值 */
    var last = list[list.length - 1];
    var lp = pt(list.length - 1, last.rate);
    ctx.textAlign = 'left'; ctx.fillStyle = '#38bdf8'; ctx.font = '700 14px ' + EVAL_MONO;
    var lx = Math.min(lp.x + 10, x1 - 74);
    ctx.fillText(round2(last.rate) + '%', lp.x > x1 - 95 ? Math.max(x0, lp.x - 70) : lx, Math.max(y0 + 10, lp.y - 10));
    /* 横轴日期：只标首、中、尾，避免挤 */
    ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(226,232,240,0.50)'; ctx.font = '400 11.5px ' + EVAL_FONT;
    var shown = {};
    [0, list.length - 1, Math.floor((list.length - 1) / 2)].forEach(function (i) {
      if (shown[i]) return; shown[i] = 1;
      var p = pt(i, 0);
      ctx.fillText(evalDate(list[i].at), Math.max(x0 + 30, Math.min(x1 - 30, p.x)), y1 + 22);
    });
    /* 底部：图例 + 首末对比 */
    var firstRate = Number(list[0].rate) || 0;
    var diff = Math.round((Number(last.rate) - firstRate) * 10) / 10;
    ctx.textAlign = 'left'; ctx.font = '600 14px ' + EVAL_FONT;
    ctx.fillStyle = '#38bdf8'; ctx.fillRect(32, 388, 14, 4);
    ctx.fillText('得分率', 52, 394);
    ctx.fillStyle = '#34d399'; ctx.fillRect(122, 388, 14, 4);
    ctx.fillText('正确率', 142, 394);
    ctx.textAlign = 'right';
    ctx.fillStyle = diff >= 0 ? '#86efac' : '#fda4af'; ctx.font = '700 14px ' + EVAL_FONT;
    ctx.fillText('首次 ' + round2(firstRate) + '% → 最近 ' + round2(last.rate) + '%（' + (diff >= 0 ? '+' : '') + diff + '%）', W - 32, 394);
  }
  function openEvalHistory() {
    var hist = evalHistory();
    var rows = hist.slice().reverse().map(function (h, i) {
      var acc = h.total ? Math.round((Number(h.right) || 0) / h.total * 1000) / 10 : 0;
      return '<li><span>' + esc(evalDate(h.at)) + '</span><span class="hl-bank">' + esc(h.bankName || '') + '</span>' +
        '<span>得分率 ' + round2(h.rate) + '%</span><span>正确率 ' + acc + '%</span><span class="hl-grade">' + esc(h.grade || '') + '</span></li>';
    }).join('');
    TK.modal('进步曲线',
      hist.length
        ? '<div class="eval-preview hist-preview"><canvas id="evalHistCv" aria-label="进步曲线"></canvas></div>' +
          '<p class="hint">蓝色是得分率、绿色是正确率；每次在评价图弹窗里点「存进历史」就多一个点（最多留 60 条）。</p>' +
          '<ul class="hist-list">' + rows + '</ul>'
        : '<p class="hint">还没有历史记录。练习后打开评价图，点「存进历史」，这里就会画出进步曲线。</p>',
      (hist.length ? '<button class="btn ghost" data-act="evalHistClear">清空历史</button>' : '') +
      '<button class="btn pri" data-act="closeModal">关闭</button>');
    var cv = document.getElementById('evalHistCv');
    if (cv) drawHist(cv, hist, 2);
  }
  /* 编辑评价等级：每行 = 等级 / 名称 / 分数下限 / 评语 */
  function evalRowHtml(g, i) {
    var color = g.color || C.EVAL_COLORS[i % C.EVAL_COLORS.length];
    return '<div class="ev-row" data-ev-row data-color="' + esc(color) + '">' +
      '<input class="ev-grade" maxlength="12" placeholder="等级" value="' + esc(g.grade || '') + '" aria-label="等级">' +
      '<input class="ev-name" maxlength="12" placeholder="名称" value="' + esc(g.name || '') + '" aria-label="名称">' +
      '<input class="ev-min" type="number" min="0" max="100" step="0.1" placeholder="下限%" value="' + (g.min == null ? '' : esc(String(g.min))) + '" aria-label="分数下限">' +
      '<input class="ev-tip" maxlength="40" placeholder="评语" value="' + esc(g.tip || '') + '" aria-label="评语">' +
      '<button class="btn sm ghost x" data-act="evalDelRow" title="删除这一档">×</button></div>';
  }
  function openEvalEditor() {
    var grades = C.resolveGrades(evalScheme());
    TK.modal('编辑评价等级',
      '<p class="hint">得分率 ≥ 下限（0–100%）就评为这一档；保存后成为自定义方案，可在「设置 → 评价」随时切回预设。</p>' +
      '<div class="ev-rows" id="evRows">' + grades.map(evalRowHtml).join('') + '</div>' +
      '<button class="btn sm ghost" data-act="evalAddRow">＋ 增加一档</button>',
      '<button class="btn ghost" data-act="closeModal">取消</button>' +
      '<button class="btn pri" data-act="evalSaveScheme">保存为自定义</button>');
  }
  function saveEvalScheme() {
    var box = document.getElementById('evRows');
    if (!box) return;
    var rows = [].slice.call(box.querySelectorAll('[data-ev-row]'));
    var grades = [];
    rows.forEach(function (row, i) {
      var grade = String((row.querySelector('.ev-grade') || {}).value || '').trim();
      if (!grade) return;
      var name = String((row.querySelector('.ev-name') || {}).value || '').trim();
      var min = parseFloat((row.querySelector('.ev-min') || {}).value);
      if (!isFinite(min)) min = 0;
      min = Math.max(0, Math.min(100, min));
      var tip = String((row.querySelector('.ev-tip') || {}).value || '').trim();
      grades.push({ grade: grade, name: name, min: min, tip: tip, color: row.getAttribute('data-color') || C.EVAL_COLORS[i % C.EVAL_COLORS.length] });
    });
    if (!grades.length) { TK.toast('至少填一档等级', 'err'); return; }
    grades.sort(function (a, b) { return b.min - a.min; });
    grades[grades.length - 1].min = 0;
    var st = TK.state();
    st.prefs.evalPreset = 'custom';
    st.prefs.evalCustom = { grades: grades };
    TK.save(true);
    TK.closeModal();
    TK.render();
    TK.toast('已保存自定义等级方案', 'ok');
  }
  var evalBlobUrl = null;
  function openEvalImage() {
    if (!S || !S.result) return;
    var skin = evalSkin();
    var cv = document.createElement('canvas');
    drawEval(cv, S.result, S.bankName, 2, skin);
    var ev = C.evalStats(S.result, evalScheme(), evalWeights());
    var show = function (src) {
      if (evalBlobUrl && evalBlobUrl !== src) { try { URL.revokeObjectURL(evalBlobUrl); } catch (e) { /* 忽略 */ } }
      evalBlobUrl = src;
      TK.modal('评价图',
        '<div class="eval-preview"><img src="' + src + '" alt="练习评价图：评级 ' + ev.grade + '，得分率 ' + ev.rate + '%"></div>' +
        '<div class="eval-skin"><span class="hint">皮肤</span>' +
        '<button class="btn sm' + (skin === 'dark' ? ' pri' : '') + '" data-act="evalSkin" data-v="dark">深色</button>' +
        '<button class="btn sm' + (skin === 'light' ? ' pri' : '') + '" data-act="evalSkin" data-v="light">浅色</button></div>' +
        '<p class="hint">等级 ' + ev.grade + ' · ' + ev.name + '，图里有四类题型正确率、五维雷达、错误率圆环与用时。等级方案可在「设置 → 评价」切换或自定义。点「存进历史」后可以在「历史对比」里看进步曲线。</p>',
        '<button class="btn ghost" data-act="closeModal">关闭</button>' +
        '<button class="btn" data-act="evalHistOpen">历史对比</button>' +
        '<button class="btn" data-act="evalSaveHist">存进历史</button>' +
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
    var ev = C.evalStats(S.result, evalScheme(), evalWeights());
    var name = '刷题宝典-评价图-' + ev.grade + '-' + evalStamp() + '.png';
    var cv = document.createElement('canvas');
    drawEval(cv, S.result, S.bankName, 2, evalSkin());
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
        '<span class="ed-stem">' + M(C.stripTex(q.stem).slice(0, 60)) + '</span>' +
        '<span class="ed-ans">' + esc(ans.slice(0, 16)) + '</span></button>' +
        '<button class="mini" data-act="edMove" data-i="' + i + '" data-v="up" title="上移">↑</button>' +
        '<button class="mini" data-act="edMove" data-i="' + i + '" data-v="down" title="下移">↓</button>' +
        '<button class="mini" data-act="edDup" data-i="' + i + '" title="复制这道题">复制</button>' +
        '<button class="x" data-act="edDel" data-qid="' + esc(q.id) + '">×</button></li>';
    }).join('');
    return head +
      '<div class="card"><input type="search" class="input" id="edSearch" placeholder="搜索题干…" value="' + esc(editing.search) + '">' +
      '<p class="hint">共 ' + b.questions.length + ' 题。点一行改题；↑↓ 调整顺序、「复制」得到一道新题、「×」删除。</p></div>' +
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
      '<div class="field"><label>题干</label><textarea id="edStem" class="area" rows="3">' + esc(q.stem) + '</textarea>' +
      '<div class="row wrap"><button class="btn ghost sm" type="button" data-act="edImg" data-target="edStem">插入图片到题干</button>' +
      '<button class="btn ghost sm" type="button" data-act="edImg" data-target="edAna">插入图片到解析</button>' +
      '<span class="hint">也可以按 Markdown 写：![说明](https://… 或 data:image/…)</span></div>' +
      '<div class="ed-prev" id="edPrev">' + (q.stem ? M(q.stem) : '') + '</div></div>' +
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
          S.judged[q.id] = gradeNow(q); noteStreak(S.judged[q.id]); TK.render(); saveSession();
          if (S.judged[q.id].verdict !== 'right') break;
          fxPlayCorrect(); fxPlayCombo(S.streak);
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
          S.judged[q.id] = gradeNow(q); noteStreak(S.judged[q.id]); TK.render(); saveSession();
          if (S.judged[q.id].verdict !== 'right') break;
          fxPlayCorrect(); fxPlayCombo(S.streak);
          cancelPendingNext();
          var at1 = S.idx;
          pendingNext = setTimeout(function () {
            pendingNext = null;
            if (S && !S.submitted && S.idx === at1) nextQ();
          }, 650);
        }
        break;
      case 'randAns': {
        if (!q || !a) break;
        var picked = '';
        if (q.type === 'single' || q.type === 'multiple') {
          var opts = q.options || [];
          if (!opts.length) break;
          var allKeys = opts.map(function (o) { return o.key; });
          if (q.type === 'single') {
            /* 每次点击都重新随机，尽量避开当前已选的那个 */
            var curK = (a.keys && a.keys[0]) || '';
            var cand = allKeys.filter(function (kk) { return kk !== curK; });
            if (!cand.length) cand = allKeys;
            picked = cand[Math.floor(Math.random() * cand.length)];
            a.keys = [picked];
          } else {
            /* 多选题：随机 1 ～ N-1 个，且与当前已选组合不同 */
            var n = opts.length;
            var curSig = (a.keys || []).slice().sort().join(',');
            var pick = null;
            for (var tries = 0; tries < 16; tries++) {
              var cnt = n <= 1 ? 1 : 1 + Math.floor(Math.random() * (n - 1));
              var pool = allKeys.slice();
              var p = [];
              for (var k2 = 0; k2 < cnt && pool.length; k2++) {
                p.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
              }
              p.sort();
              if (p.join(',') !== curSig) { pick = p; break; }
            }
            if (!pick) {
              pick = allKeys.slice();
              pick.splice(0, Math.max(1, n - 1));
            }
            a.keys = pick;
            picked = pick.join('');
          }
        } else if (q.type === 'judge') {
          /* 判断题每次点都翻到另一边（还没选过就随机） */
          a.judge = a.judge ? (a.judge === 'T' ? 'F' : 'T') : (Math.random() < 0.5 ? 'T' : 'F');
          picked = a.judge === 'T' ? '对' : '错';
        } else break;
        TK.render(); saveSession();
        TK.toast('随机选了 ' + picked);
        break;
      }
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
      case 'submit': {
        cancelPendingNext();
        var missing = [];
        S.questions.forEach(function (qq, k) { if (!answered(qq)) missing.push(k + 1); });
        var mText = missing.length
          ? '还有 ' + missing.length + ' 题没作答（第 ' + missing.slice(0, 24).join('、') + (missing.length > 24 ? ' 等' : '') + ' 题），交卷后不能再改。'
          : '全部题目都作答了，交卷后不能再改。';
        TK.confirmBox('交卷', mText, '交卷', function () { submitAll(false); });
        break;
      }
      case 'toggleSheet':
        if (!S) break;
        S.sheetOpen = S.sheetOpen === false;
        var stg = TK.state();
        stg.prefs.sheetOpen = S.sheetOpen;
        TK.save();
        TK.render();
        break;
      case 'copyQ': {
        var qc = q || findResultQ(t.getAttribute('data-qid'));
        copyQuestion(qc);
        break;
      }
      case 'bingQ': {
        var qb = q || findResultQ(t.getAttribute('data-qid'));
        if (qb) openBing(qb);
        break;
      }
      case 'evalEdit':
        openEvalEditor();
        break;
      case 'evalDelRow': {
        var rowD = t.closest ? t.closest('.ev-row') : null;
        var rowsD = document.getElementById('evRows');
        if (!rowD || !rowsD) break;
        if (rowsD.querySelectorAll('.ev-row').length <= 1) { TK.toast('至少要保留一档', 'err'); break; }
        rowD.parentNode.removeChild(rowD);
        break;
      }
      case 'evalAddRow': {
        var rowsA = document.getElementById('evRows');
        if (!rowsA) break;
        var det = document.createElement('div');
        det.innerHTML = evalRowHtml({ grade: '', name: '新档位', min: 1, tip: '', color: C.EVAL_COLORS[rowsA.querySelectorAll('.ev-row').length % C.EVAL_COLORS.length] }, rowsA.querySelectorAll('.ev-row').length);
        var nodeA = det.firstChild;
        rowsA.appendChild(nodeA);
        var inp = nodeA.querySelector('.ev-grade');
        if (inp && inp.focus) inp.focus();
        break;
      }
      case 'evalSaveScheme':
        saveEvalScheme();
        break;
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
        var qf2 = q || findResultQ(t.getAttribute('data-qid'));
        if (!qf2 || !S) break;
        toggleFavQ(qf2, S.bankId);
        break;
      }
      case 'toggleNote':
        if (!S) break;
        S.noteOpen = !S.noteOpen;
        TK.render();
        if (S.noteOpen) {
          var ni = document.getElementById('noteIn');
          if (ni) { ni.focus(); try { ni.setSelectionRange(ni.value.length, ni.value.length); } catch (e0) { /* 忽略 */ } }
        }
        return;
      case 'noteDel': {
        if (!S) break;
        var qn = cur() || findResultQ(t.getAttribute('data-qid'));
        if (!qn) break;
        setNote(S.bankId, qn.id, '');
        TK.save(true);
        TK.render();
        TK.toast('笔记已清空');
        return;
      }
      case 'qTag':
        if (!q) break;
        openTagModal(q);
        break;
      case 'tagToggle': {
        var tv = t.getAttribute('data-v') || '';
        var ix = tagDraft.sel.indexOf(tv);
        if (ix >= 0) tagDraft.sel.splice(ix, 1); else tagDraft.sel.push(tv);
        renderTagModal(false);
        break;
      }
      case 'tagAddCol': {
        var nci = document.getElementById('newColName');
        var nm = nci ? String(nci.value || '').trim().slice(0, 16) : '';
        if (!nm) { if (nci) nci.focus(); break; }
        var stN = TK.state();
        stN.collections = stN.collections || [];
        if (stN.collections.indexOf(nm) < 0) stN.collections.push(nm);
        if (tagDraft.sel.indexOf(nm) < 0) tagDraft.sel.push(nm);
        TK.save(true);
        renderTagModal(true);
        TK.toast('已新建分类「' + nm + '」');
        break;
      }
      case 'tagSave': {
        var tq = findResultQ(t.getAttribute('data-qid')) || cur();
        var bidT = (S && S.bankId) || '';
        if (!tq || !bidT) break;
        var stT = TK.state();
        var mm = stT.marks[bidT] = stT.marks[bidT] || {};
        if (tagDraft.sel.length) {
          mm[tq.id] = tagDraft.sel.slice();
          var ff2 = stT.fav[bidT] = stT.fav[bidT] || {};
          if (!ff2[tq.id]) ff2[tq.id] = Date.now();
          TK.toast('已保存 ' + tagDraft.sel.length + ' 个分类标签');
        } else {
          delete mm[tq.id];
          TK.toast('已清空这道题的分类');
        }
        TK.save(true);
        TK.closeModal();
        TK.render();
        break;
      }
      case 'shareResult':
        if (!S || !S.result) break;
        openResultShare();
        break;
      case 'shareResultCopy':
        TK.copyText(resultShareText() || '', '成绩文案已复制，粘贴发给同学吧');
        break;
      case 'shareResultSys': {
        var rt = resultShareText() || '';
        if (navigator.share) {
          navigator.share({ title: '刷题宝典 · 练习成绩', text: rt }).catch(function (err) {
            if (err && err.name === 'AbortError') return;
            TK.copyText(rt, '系统分享失败，已复制成绩文案');
          });
        } else TK.copyText(rt, '这个浏览器不支持系统分享，已复制成绩文案');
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
      case 'evalSkin': {
        var stk = TK.state();
        stk.prefs.evalSkin = t.getAttribute('data-v') === 'light' ? 'light' : 'dark';
        TK.save(true);
        openEvalImage();
        break;
      }
      case 'evalSaveHist':
        saveEvalHistory();
        break;
      case 'evalHistOpen':
        openEvalHistory();
        break;
      case 'evalHistClear':
        TK.confirmBox('清空历史', '清空后进步曲线就没了，已保存到相册的图片不受影响。', '清空', function () {
          TK.state().evalHist = [];
          TK.save(true);
          openEvalHistory();
          TK.toast('历史已清空');
        });
        break;
      case 'shareSave':
        saveShareImage();
        break;
      case 'shareCopyImg':
        copyShareImage();
        break;
      case 'shareSys':
        sysShareImage();
        break;
      case 'shareCopyText':
        TK.copyText(shareLastText || '', '分享文案已复制，粘贴发给同学吧');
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
      case 'edImg': {
        var tg = t.getAttribute('data-target') || 'edStem';
        pickImage(function (dataUrl) { insertImageMd(tg, dataUrl); });
        break;
      }
      case 'edMove': {
        var em = bank(editing.bankId);
        if (!em) break;
        var mi = Number(t.getAttribute('data-i')) || 0;
        var to = t.getAttribute('data-v') === 'up' ? mi - 1 : mi + 1;
        if (mi < 0 || mi >= em.questions.length || to < 0 || to >= em.questions.length) break;
        var tmpq = em.questions[mi]; em.questions[mi] = em.questions[to]; em.questions[to] = tmpq;
        TK.touchBank(em); TK.save(true); TK.render();
        break;
      }
      case 'edDup': {
        var ed = bank(editing.bankId);
        if (!ed) break;
        var di = Number(t.getAttribute('data-i')) || 0;
        var srcq = ed.questions[di];
        if (!srcq) break;
        var copyq = C.normalizeQuestion(Object.assign({}, JSON.parse(JSON.stringify(srcq)), { id: '' }), 0);
        ed.questions.splice(di + 1, 0, copyq);
        TK.touchBank(ed); TK.save(true); TK.render();
        TK.toast('已复制一道新题，点它进去改');
        break;
      }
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
    if (t.id === 'noteIn' && S && !S.submitted) {
      var qn2 = cur(); if (!qn2) return;
      setNote(S.bankId, qn2.id, t.value);
      return;
    }
    if (t.id === 'edSearch') { editing.search = t.value; TK.render(); document.getElementById('edSearch').focus(); return; }
  });

  /* 键盘：1–9 或 A–I 选选项（多选再按一次取消），判断题 1/2 或 T/b 或 A/B，
     F 收藏/取消收藏本题，空格/回车提交或下一题，←/→ 翻题 */
  document.addEventListener('keydown', function (e) {
    if (TK.route().view !== 'practice' || !S || S.submitted) return;
    if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var mw = document.getElementById('modalWrap');
    if (mw && !mw.hidden) return;
    var q = cur(); if (!q) return;
    var k = e.key;
    if (k === 'f' || k === 'F') {
      e.preventDefault();
      if (e.repeat) return;
      toggleFavQ(q, S.bankId);
      return;
    }
    if ((q.type === 'single' || q.type === 'multiple') && k.length === 1) {
      var key = '';
      if (/^[1-9]$/.test(k)) key = String.fromCharCode(64 + Number(k));
      else if (/^[a-iA-I]$/.test(k)) key = k.toUpperCase();
      if (key && q.options.some(function (o) { return o.key === key; })) {
        e.preventDefault();
        if (e.repeat) return;
        var a = curAns(q);
        if (q.type === 'single') a.keys = [key];
        else {
          var i = a.keys.indexOf(key);
          if (i >= 0) a.keys.splice(i, 1); else a.keys.push(key);
          a.keys.sort();
        }
        TK.render(); saveSession();
        return;
      }
    }
    if (q.type === 'judge') {
      var jv = '';
      if (k === '1' || k === 't' || k === 'T' || k === '对' || k === 'a' || k === 'A') jv = 'T';
      else if (k === '2' || k === '错' || k === 'b' || k === 'B') jv = 'F';
      if (jv) {
        e.preventDefault();
        if (e.repeat) return;
        curAns(q).judge = jv;
        TK.render(); saveSession();
        return;
      }
    }
    if (k === ' ' || k === 'Spacebar' || e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) flowNext();
    } else if (k === 'ArrowRight') { cancelPendingNext(); nextQ(); }
    else if (k === 'ArrowLeft') { cancelPendingNext(); if (S.idx > 0) { S.idx--; TK.render(); saveSession(); } }
    else if (k === 'Enter') { e.preventDefault(); flowNext(); }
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
      noteStreak(g);
      var msg = g.verdict === 'right' ? '答对 +' + round2(g.score) + ' 分'
        : g.verdict === 'half' ? '部分正确 +' + round2(g.score) + ' 分（看完解析按空格继续）'
        : g.verdict === 'empty' ? '未作答 0 分（看完解析按空格继续）' : '答错 0 分（看完解析按空格继续）';
      saveSession();
      TK.render();
      TK.toast(msg, g.ok ? 'ok' : 'warn');
      if (g.verdict === 'right') { fxPlayCorrect(); fxPlayCombo(S.streak); }
      /* 只有答对才自动下一题；答错 / 部分正确 / 未作答留在本题看解析 */
      if (g.verdict !== 'right') return;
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
  /* ---------------- 收藏标签 / 自建分类 ---------------- */

  var tagDraft = { qid: '', sel: [] };
  function openTagModal(qf) {
    tagDraft = { qid: qf.id, sel: tagsOf(S.bankId, qf.id) };
    renderTagModal(false);
  }
  function renderTagModal(keepAdd) {
    var st = TK.state();
    var cols = (st.collections || []).slice();
    var chips = cols.length
      ? cols.map(function (c) {
          var on = tagDraft.sel.indexOf(c) >= 0;
          return '<button class="chip-pick tag-pick' + (on ? ' on' : '') + '" data-act="tagToggle" data-v="' + esc(c) + '">' + esc(c) + (on ? ' ✓' : '') + '</button>';
        }).join('')
      : '<span class="hint">还没有分类，先在下面新建一个。</span>';
    TK.modal('收藏标签 / 自建分类',
      '<p class="hint">给这道题选一个或多个分类（保存后会自动收藏这道题）。</p>' +
      '<div class="chips tg-chips" id="tagPick">' + chips + '</div>' +
      '<div class="row"><input type="text" class="input" id="newColName" placeholder="新建分类名，如：易错、考前必看" maxlength="16">' +
      '<button class="btn" data-act="tagAddCol">新建分类</button></div>' +
      '<p class="hint">全部分类可以在首页「我的分类」里查看、按分类刷题或删除。</p>',
      '<button class="btn ghost" data-act="closeModal">取消</button>' +
      '<button class="btn pri" data-act="tagSave" data-qid="' + esc(tagDraft.qid) + '">保存标签</button>');
    if (keepAdd) { var ni = document.getElementById('newColName'); if (ni) ni.focus(); }
  }

  /* ---------------- 分享练习成绩 ---------------- */

  function resultShareText() {
    if (!S || !S.result) return '';
    var r = S.result;
    var ev = C.evalStats(r, evalScheme(), evalWeights());
    var rate = r.max ? Math.round(r.score / r.max * 100) : 0;
    return ['【' + S.bankName + '】练习成绩',
      '得分 ' + r.score + ' / ' + r.max + '（得分率 ' + rate + '%）',
      '答对 ' + r.right + ' / ' + r.total + ' 题 · 用时 ' + C.fmtClock(r.usedMs) + ' · 均速 ' + ev.avgSec + ' 秒/题',
      '评级 ' + ev.grade + ' · ' + ev.name + (ev.weighted ? '（综合分 ' + ev.composite + '%）' : ''),
      '来刷题宝典一起练：' + SITE_URL].join('\n');
  }
  function openResultShare() {
    var txt = resultShareText();
    TK.modal('分享成绩',
      '<p class="hint">下面是这次练习的成绩单，复制发给同学，或直接调系统分享。</p>' +
      '<pre class="share-text" id="resShareText">' + esc(txt) + '</pre>',
      '<button class="btn ghost" data-act="closeModal">关闭</button>' +
      '<button class="btn" data-act="shareResultCopy">复制文案</button>' +
      '<button class="btn" data-act="shareResultSys">系统分享</button>' +
      '<button class="btn pri" data-act="evalImg">生成评价图</button>');
  }

  /* ---------------- 编辑器插图 ---------------- */

  function pickImage(cb) {
    if (typeof document === 'undefined') return;
    var inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    inp.onchange = function () {
      var f = inp.files && inp.files[0];
      if (!f) return;
      if (f.size > 8 * 1024 * 1024) { TK.toast('图片太大了（超过 8MB），先压缩或换一张', 'err'); return; }
      var rd = new FileReader();
      rd.onload = function () {
        var dataUrl = String(rd.result || '');
        var img = new Image();
        img.onload = function () {
          try {
            var maxW = 900;
            if (img.width > maxW) {
              var cv = document.createElement('canvas');
              cv.width = maxW;
              cv.height = Math.max(1, Math.round(img.height * maxW / img.width));
              cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
              dataUrl = cv.toDataURL('image/jpeg', 0.82);
            }
          } catch (e1) { /* 压缩失败就用原图 */ }
          cb(dataUrl);
        };
        img.onerror = function () { cb(dataUrl); };
        img.src = dataUrl;
      };
      rd.readAsDataURL(f);
    };
    inp.click();
  }
  function insertImageMd(targetId, dataUrl) {
    var ta = document.getElementById(targetId);
    if (!ta) return;
    var md = '![图](' + dataUrl + ')';
    ta.value = (ta.value || '') + (ta.value ? '\n' : '') + md;
    var prev = document.getElementById('edPrev');
    if (prev && targetId === 'edStem') prev.innerHTML = M(ta.value);
    TK.toast('图片已插入，保存这道题后生效');
  }

  function copyQuestion(q) {
    if (!q) return;
    TK.copyText(C.questionText(q), '题目已复制');
  }
  /* ---------------- 分享卡片图（题干 + 选项 + 二维码） ---------------- */

  var SITE_URL = 'https://xxxgbrcxxx.github.io/tiku/';
  var shareBlob = null;
  var shareLastText = '';
  var SHARE_W = 760;

  function wrapLines(ctx, text, maxW) {
    var s = String(text || '');
    var lines = [], line = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (ch === '\n') { lines.push(line); line = ''; continue; }
      if (ctx.measureText(line + ch).width > maxW && line) { lines.push(line); line = ch; }
      else line += ch;
    }
    if (line || !lines.length) lines.push(line);
    return lines;
  }

  function drawQr(ctx, text, x, y, size) {
    var mtx = C.qrMatrix(text);
    if (!mtx) return;
    var n = mtx.length, cell = size / (n + 8), off = 4;
    ctx.fillStyle = '#ffffff';
    evalRound(ctx, x, y, size, size, 12); ctx.fill();
    ctx.fillStyle = '#0f172a';
    var cs = cell + 0.35;
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) {
      if (mtx[r][c]) ctx.fillRect(x + (c + off) * cell, y + (r + off) * cell, cs, cs);
    }
  }

  /* 画分享卡片（题干 + 选项 + 二维码，不带答案），返回 canvas，高度按内容算 */
  function drawShareCard(q, bankName, idx, scale) {
    var sc = scale || 2;
    var pad = 40, maxW = SHARE_W - pad * 2;
    var m = document.createElement('canvas').getContext('2d');
    m.font = '700 25px ' + EVAL_FONT;
    var stemLines = wrapLines(m, C.stripTex(String(q.stem || '')), maxW);
    var opts = (q.options || []).map(function (o) {
      m.font = '600 17px ' + EVAL_MONO;
      var lead = String(o.key || '') + '. ';
      var leadW = m.measureText(lead).width;
      m.font = '400 20px ' + EVAL_FONT;
      return { key: lead, keyW: leadW, lines: wrapLines(m, C.stripTex(String(o.text || '')), maxW - leadW) };
    });
    var used = 150 + stemLines.length * 38 + 6;
    opts.forEach(function (o) { used += o.lines.length * 30 + 14; });
    var footTop = Math.max(used + 16, 300);
    var H = footTop + 230;
    var cv = document.createElement('canvas');
    cv.width = Math.round(SHARE_W * sc); cv.height = Math.round(H * sc);
    var ctx = cv.getContext('2d');
    ctx.setTransform(sc, 0, 0, sc, 0, 0);
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    var bg = ctx.createLinearGradient(0, 0, SHARE_W, H);
    bg.addColorStop(0, '#0c1426'); bg.addColorStop(0.6, '#111d34'); bg.addColorStop(1, '#0a1120');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, SHARE_W, H);
    var glow = ctx.createRadialGradient(110, 80, 0, 110, 80, 420);
    glow.addColorStop(0, 'rgba(56,189,248,0.18)'); glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, SHARE_W, H);

    ctx.fillStyle = '#f8fafc'; ctx.font = '700 26px ' + EVAL_FONT;
    ctx.fillText('刷题宝典 · 题目分享', pad, 64);
    ctx.fillStyle = 'rgba(226,232,240,0.60)'; ctx.font = '500 15px ' + EVAL_FONT;
    var sub = (bankName || '') + (idx != null ? ' · 第 ' + (Number(idx) + 1) + ' 题' : '');
    ctx.fillText(evalFit(ctx, sub, maxW - 110), pad, 94);
    var tl = typeLabel(q.type);
    ctx.font = '700 13px ' + EVAL_FONT;
    var tw = ctx.measureText(tl).width + 22;
    evalRound(ctx, SHARE_W - pad - tw, 74, tw, 26, 13);
    ctx.fillStyle = evalHexA(TYPE_COLOR[q.type] || '#60a5fa', 0.22); ctx.fill();
    ctx.fillStyle = TYPE_COLOR[q.type] || '#60a5fa';
    ctx.textAlign = 'center'; ctx.fillText(tl, SHARE_W - pad - tw / 2, 92); ctx.textAlign = 'left';
    ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad, 116); ctx.lineTo(SHARE_W - pad, 116); ctx.stroke();

    var yy = 150;
    ctx.fillStyle = '#f8fafc'; ctx.font = '700 25px ' + EVAL_FONT;
    stemLines.forEach(function (ln) { ctx.fillText(ln, pad, yy); yy += 38; });
    yy += 6;
    opts.forEach(function (o) {
      ctx.fillStyle = '#7dd3fc'; ctx.font = '600 17px ' + EVAL_MONO;
      ctx.fillText(o.key, pad, yy);
      ctx.fillStyle = '#e2e8f0'; ctx.font = '400 20px ' + EVAL_FONT;
      o.lines.forEach(function (ln, k) { ctx.fillText(ln, pad + o.keyW, yy + k * 30); });
      yy += o.lines.length * 30 + 14;
    });

    /* 底栏：站点 + 二维码 */
    ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad, footTop); ctx.lineTo(SHARE_W - pad, footTop); ctx.stroke();
    ctx.fillStyle = '#f8fafc'; ctx.font = '700 19px ' + EVAL_FONT;
    ctx.fillText('扫码打开刷题宝典', pad, footTop + 58);
    ctx.fillStyle = 'rgba(226,232,240,0.62)'; ctx.font = '400 14px ' + EVAL_FONT;
    ctx.fillText('在线刷题 · 错题本 · 模拟考 · 题库导入', pad, footTop + 88);
    ctx.fillStyle = '#7dd3fc'; ctx.font = '600 15px ' + EVAL_MONO;
    ctx.fillText('xxxgbrcxxx.github.io/tiku', pad, footTop + 126);
    ctx.fillStyle = 'rgba(226,232,240,0.45)'; ctx.font = '400 13px ' + EVAL_FONT;
    ctx.fillText('—— 来自「刷题宝典」', pad, footTop + 156);
    drawQr(ctx, SITE_URL, SHARE_W - pad - 152, footTop + 36, 152);
    return cv;
  }

  function shareQuestion(q, idx) {
    if (!q) return;
    var bankName = S ? S.bankName : '';
    var txt = C.shareText(q, bankName, idx);
    shareLastText = txt;
    var cv = drawShareCard(q, bankName, idx, 2);
    var show = function (src) {
      TK.modal('分享卡片图',
        '<div class="eval-preview share-preview"><img src="' + src + '" alt="题目分享卡片：题干、选项与二维码"></div>' +
        '<p class="hint">卡片图只有题干和选项，答案不露出来；右下角二维码打开刷题宝典。可保存图片、一键复制图片，或走系统分享。</p>' +
        '<details class="share-text"><summary>查看含答案的文字版</summary><pre>' + esc(txt) + '</pre></details>',
        '<button class="btn ghost" data-act="closeModal">关闭</button>' +
        '<button class="btn" data-act="shareCopyText">复制文字</button>' +
        '<button class="btn" data-act="shareSys">系统分享</button>' +
        '<button class="btn" data-act="shareCopyImg">复制图片</button>' +
        '<button class="btn pri" data-act="shareSave">保存图片</button>');
    };
    try {
      if (cv.toBlob) cv.toBlob(function (blob) { shareBlob = blob; show(blob ? URL.createObjectURL(blob) : cv.toDataURL('image/png')); }, 'image/png');
      else { shareBlob = null; show(cv.toDataURL('image/png')); }
    } catch (e) { shareBlob = null; show(cv.toDataURL('image/png')); }
  }
  function shareFileName() { return '刷题宝典-分享-' + evalStamp() + '.png'; }
  function saveShareImage() {
    if (shareBlob) { TK.download(shareFileName(), shareBlob); TK.toast('图片已保存'); return; }
    TK.toast('图片生成失败', 'err');
  }
  function copyShareImage() {
    if (!shareBlob) { TK.toast('图片生成失败', 'err'); return; }
    if (navigator.clipboard && window.ClipboardItem) {
      try {
        navigator.clipboard.write([new ClipboardItem({ 'image/png': shareBlob })]).then(function () {
          TK.toast('图片已复制到剪贴板，粘贴发给同学吧', 'ok');
        }, function () { TK.toast('这个浏览器不让写图片剪贴板，请用「保存图片」或长按图片复制', 'warn'); });
        return;
      } catch (e) { /* 落到提示 */ }
    }
    TK.toast('这个浏览器不支持复制图片，请用「保存图片」或长按图片复制', 'warn');
  }
  function sysShareImage() {
    var data = { title: '刷题宝典 · 题目分享', text: shareLastText || '' };
    if (shareBlob && navigator.canShare) {
      try {
        var f = new File([shareBlob], shareFileName(), { type: 'image/png' });
        if (navigator.canShare({ files: [f] })) data.files = [f];
      } catch (e) { /* 退回纯文字分享 */ }
    }
    if (navigator.share) {
      navigator.share(data).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        TK.copyText(shareLastText || '', '系统分享失败，已复制分享文案');
      });
      return;
    }
    TK.copyText(shareLastText || '', '这个浏览器不支持系统分享，已复制分享文案');
  }

  /* 左右滑动切题：横向划动超过 60px（且明显比纵向大）→ 左滑下一题、右滑上一题 */
  var touchStart = null;
  document.addEventListener('touchstart', function (e) {
    if (TK.route().view !== 'practice' || !S || S.submitted || e.touches.length !== 1) { touchStart = null; return; }
    if (/^(INPUT|TEXTAREA)$/.test((e.target && e.target.tagName) || '')) { touchStart = null; return; }
    touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }, { passive: true });
  document.addEventListener('touchend', function (e) {
    if (!touchStart || !S || S.submitted || TK.route().view !== 'practice') { touchStart = null; return; }
    var tp = e.changedTouches && e.changedTouches[0];
    if (!tp) { touchStart = null; return; }
    var dx = tp.clientX - touchStart.x, dy = tp.clientY - touchStart.y;
    touchStart = null;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    cancelPendingNext();
    if (dx < 0) {
      if (S.idx < S.questions.length - 1) { S.idx++; TK.render(); saveSession(); }
      else TK.toast('已经是最后一题');
    } else if (S.idx > 0) { S.idx--; TK.render(); saveSession(); }
  }, { passive: true });

  /* 离开练习页就停表（会话留着，回来还能继续） */
  TK.afterRender = function (r) {
    if (r.view !== 'practice' || !S || S.submitted) stopTimer();
    if (r.view === 'practice' && S && !S.submitted) startTimer();
    if (r.view === 'editor') {
      var s = document.getElementById('edSearch');
      if (s && document.activeElement !== s) { /* 保持列表不动 */ }
    }
  };

  /* 切到后台 / 锁屏：把手上的进度、笔记都落盘，计时暂停；回来再接着计 */
  function pauseClock() {
    if (!S || S.submitted) return;
    if (S.activeSince) { S.activeMs = elapsedMs(); S.activeSince = 0; }
    saveSession();
    if (TK.save) TK.save(true);
  }
  function resumeClock() {
    if (!S || S.submitted) return;
    if (!S.activeSince) S.activeSince = Date.now();
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) pauseClock(); else resumeClock();
    });
    window.addEventListener('pagehide', pauseClock);
    window.addEventListener('beforeunload', pauseClock);
  }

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
