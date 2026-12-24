/* 题库核心 · 纯逻辑，零 DOM、零依赖
 * 浏览器里挂到 window.TikuCore；Node 里 require 得到同一份对象（便于跑单测）。
 * 这里只做「题目 → 判分 → 选题 → 统计 → 文本解析」五件事，界面在 app.js。
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TikuCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SCHEMA = 'tiku.bank/1';

  /* 题型：键名就是 JSON 里的 type，顺序就是界面上的顺序 */
  const TYPES = {
    single:   { key: 'single',   label: '单选题',  short: '单', maxOptions: 8 },
    multiple: { key: 'multiple', label: '多选题',  short: '多', maxOptions: 8 },
    judge:    { key: 'judge',    label: '判断题',  short: '判', maxOptions: 0 },
    blank:    { key: 'blank',    label: '填空题',  short: '填', maxOptions: 0 }
  };
  /* 只保留客观题：简答/论述这类主观题不再收，导入时按「认不出」丢掉 */
  const TYPE_ORDER = ['single', 'multiple', 'judge', 'blank'];

  /* 难度：键名写进 JSON 的 diff 字段，顺序就是从易到难 */
  const DIFFS = [
    { key: 'basic',    label: '基础',  note: '课后题、直接套定义/公式' },
    { key: 'mid',      label: '中档',  note: '两步变形、常考题型' },
    { key: 'advanced', label: '进阶',  note: '综合两三章、易错陷阱' },
    { key: 'kaoyan',   label: '考研',  note: '考研与竞赛口味的变形' },
    { key: 'extend',   label: '拓展',  note: '少见的角、扩展结论' }
  ];
  const DIFF_KEYS = DIFFS.map((d) => d.key);
  const DIFF_ALIAS = {
    basic: 'basic', easy: 'basic', '1': 'basic', 一: 'basic', 一级: 'basic', 简单: 'basic', 基础: 'basic', 容易: 'basic',
    mid: 'mid', medium: 'mid', normal: 'mid', '2': 'mid', 二: 'mid', 二级: 'mid', 中档: 'mid', 中等: 'mid', 普通: 'mid', 适中: 'mid',
    advanced: 'advanced', hard: 'advanced', '3': 'advanced', 三: 'advanced', 三级: 'advanced', 进阶: 'advanced', 困难: 'advanced', 难: 'advanced',
    kaoyan: 'kaoyan', '4': 'kaoyan', pg: 'kaoyan', 四: 'kaoyan', 考研: 'kaoyan', 考研题: 'kaoyan',
    extend: 'extend', extended: 'extend', extra: 'extend', '5': 'extend', 五: 'extend', 拓展: 'extend', 扩展: 'extend', 拔高: 'extend'
  };

  /* ---------------- 文本归一 ---------------- */

  function str(v) {
    return v == null ? '' : String(v);
  }

  function norm(s) {
    return str(s)
      .replace(/\u00a0/g, ' ')
      .replace(/[\u3000\t]+/g, ' ')
      .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)) // 全角 → 半角
      .replace(/[“”„‟]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* 显示用：只收拾空白，**不折叠全角标点**（题目正文里的 ，（） 要原样留着） */
  function disp(s) {
    /* 代码题（Python 等）必须保留换行与行首缩进：
     * 行首有空格/Tab 的行当作代码行，只把 Tab 换成 4 个空格、去掉行尾空白，不动缩进；
     * 普通文本行照旧收拾多余空白。 */
    return str(s)
      .replace(/\r\n?/g, '\n')
      .replace(/\u00a0/g, ' ')
      .split('\n')
      .map(function (line) {
        var m = /^([ \t]*)([\s\S]*)$/.exec(line);
        var lead = m[1].replace(/\t/g, '    ');
        var body = m[2];
        if (lead) return lead + body.replace(/[ \t]+$/g, '');
        return body
          .replace(/[\u3000]+/g, ' ')
          .replace(/[ ]{2,}/g, ' ')
          .replace(/[ \t]+$/g, '');
      })
      .join('\n')
      .replace(/^\n+|\n+$/g, '')
      .trim();
  }

  function normLoose(s) {
    return norm(s)
      .replace(/[，,。.；;：:、!?？!\-—_()（）\[\]{}《》<>"']/g, '')
      .replace(/\s+/g, '')
      .toLowerCase();
  }

  /* 数字/分数：支持 1/4、0.25、25%、四分之一、二分之一 … */
  const CN_NUM = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  const CN_FRAC = {
    二分之一: 0.5, 三分之一: 1 / 3, 三分之二: 2 / 3, 四分之一: 0.25, 四分之三: 0.75,
    五分之一: 0.2, 五分之二: 0.4, 五分之三: 0.6, 五分之四: 0.8,
    六分之一: 1 / 6, 八分之一: 0.125, 十分之一: 0.1, 百分之五十: 0.5
  };

  function toNumber(s) {
    const t = norm(s);
    if (!t) return null;
    if (Object.prototype.hasOwnProperty.call(CN_FRAC, t)) return CN_FRAC[t];
    let m = t.match(/^(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)$/);
    if (m) {
      const d = Number(m[2]);
      return d ? Number(m[1]) / d : null;
    }
    m = t.match(/^(-?\d+(?:\.\d+)?)\s*%$/);
    if (m) return Number(m[1]) / 100;
    // 「四分之三」这类再兜一层
    const f = t.match(/^([一二两三四五六七八九十])分之([一二两三四五六七八九十])$/);
    if (f) {
      const a = CN_NUM[f[1]];
      const b = CN_NUM[f[2]];
      if (a && b) return b / a;
    }
    if (/^-?\d+(?:\.\d+)?$/.test(t)) return Number(t);
    return null;
  }

  /* ---------------- 答案归一 ---------------- */

  const JUDGE_TRUE = ['对', '正确', '是', '√', '✓', 'T', 'TRUE', 'Y', 'YES', 'A', '1'];
  const JUDGE_FALSE = ['错', '错误', '否', '×', '✗', 'X', 'F', 'FALSE', 'N', 'NO', 'B', '0'];

  function judgeValue(s) {
    const t = norm(s).toUpperCase().replace(/[.。]$/, '');
    if (!t) return '';
    if (JUDGE_TRUE.indexOf(t) >= 0) return 'T';
    if (JUDGE_FALSE.indexOf(t) >= 0) return 'F';
    if (t.indexOf('正确') >= 0 || t.indexOf('对') === 0) return 'T';
    if (t.indexOf('错误') >= 0 || t.indexOf('错') === 0) return 'F';
    return '';
  }

  /* 「A、C」「AC」「A,C,D」→ ['A','C','D'] */
  function splitKeys(v) {
    if (Array.isArray(v)) {
      return v.map((x) => norm(x).toUpperCase()).filter(Boolean);
    }
    const t = norm(v).toUpperCase();
    if (!t) return [];
    const hit = t.match(/[A-H]/g);
    if (hit && hit.length) return Array.from(new Set(hit));
    return t.split(/[^A-Z0-9]+/).filter(Boolean);
  }

  function keysToLetters(list) {
    return list.map((x) => norm(x).toUpperCase()).filter((x) => /^[A-H]$/.test(x)).sort();
  }

  /* 一道题的标准答案：单/多选的字母集合、判断的 T/F、填空的候选组 */
  function answerOf(q) {
    const t = q && q.type;
    if (t === 'judge') {
      const j = judgeValue(q.answer);
      return j ? [j] : [];
    }
    if (t === 'blank') {
      const groups = [];
      if (Array.isArray(q.blanks) && q.blanks.length) {
        q.blanks.forEach((b) => {
          const list = Array.isArray(b) ? b : (b && b.answers) || [];
          groups.push(list.map(norm).filter(Boolean));
        });
      } else {
        const list = Array.isArray(q.answer) ? q.answer : [q.answer];
        list.forEach((a) => groups.push([norm(a)].filter(Boolean)));
      }
      return groups;
    }
    if (t === 'short') {
      const list = Array.isArray(q.answer) ? q.answer : [q.answer];
      return list.map(norm).filter(Boolean);
    }
    return keysToLetters(splitKeys(q ? q.answer : ''));
  }

  /* 一道题最多几分：q.score 优先，其次整卷均分（由调用方给 fallback） */
  function maxScore(q, fallback) {
    const s = Number(q && q.score);
    if (isFinite(s) && s > 0) return s;
    return Number(fallback) > 0 ? Number(fallback) : 1;
  }

  /* 多选题的「少选给分」比例：1/4、0.25、四分之一 都认；没写就是不给分 */
  function partialOf(q) {
    if (!q) return 0;
    if (q.partial === false) return 0;
    const v = toNumber(q.partial);
    if (v == null || v <= 0) return 0;
    return Math.min(1, v);
  }

  /* ---------------- 判分 ---------------- */

  /* resp：{ keys:[], text:[] , judge:'' }；返回 {ok, score, max, hit, wrong, verdict} */
  function grade(q, resp) {
    const max = maxScore(q, 1);
    const t = q && q.type;
    const r = resp || {};
    const out = { ok: false, score: 0, max: max, verdict: 'wrong', detail: '' };

    if (t === 'single' || t === 'multiple') {
      const right = answerOf(q);
      const mine = keysToLetters(splitKeys(r.keys != null ? r.keys : r.answer));
      const hit = mine.filter((k) => right.indexOf(k) >= 0).length;
      const wrong = mine.filter((k) => right.indexOf(k) < 0).length;
      out.detail = mine.join('');
      if (!mine.length) { out.verdict = 'empty'; return out; }
      if (right.length && hit === right.length && !wrong) {
        out.ok = true; out.score = max; out.verdict = 'right';
        return out;
      }
      if (t === 'multiple') {
        const frac = partialOf(q);
        if (frac > 0 && !wrong && hit > 0) {
          out.ok = false;
          out.score = Math.min(max, max * frac * hit);
          out.verdict = 'half';
          return out;
        }
      }
      out.verdict = 'wrong';
      return out;
    }

    if (t === 'judge') {
      const right = answerOf(q)[0] || '';
      const mine = judgeValue(r.judge != null ? r.judge : (r.text != null ? r.text : r.keys));
      out.detail = mine;
      if (!mine) { out.verdict = 'empty'; return out; }
      out.ok = !!right && mine === right;
      out.score = out.ok ? max : 0;
      out.verdict = out.ok ? 'right' : 'wrong';
      return out;
    }

    if (t === 'blank') {
      const groups = answerOf(q);
      const mine = Array.isArray(r.text) ? r.text : [r.text];
      let hit = 0;
      const flags = [];
      groups.forEach((accept, i) => {
        const got = mine[i] != null ? mine[i] : '';
        const g = norm(got);
        let ok = false;
        if (g) {
          const gn = normLoose(g);
          const gv = toNumber(g);
          ok = accept.some((a) => {
            if (normLoose(a) === gn) return true;
            const av = toNumber(a);
            return gv != null && av != null && Math.abs(gv - av) <= 1e-6;
          });
        }
        if (ok) hit++;
        flags.push(ok);
      });
      out.detail = flags.map((x) => (x ? '√' : '×')).join('');
      if (!groups.length) { out.verdict = 'empty'; return out; }
      const allOk = hit === groups.length;
      out.ok = allOk;
      out.score = allOk ? max : (hit > 0 ? Math.round(max * hit / groups.length * 100) / 100 : 0);
      out.verdict = allOk ? 'right' : (hit > 0 ? 'half' : 'wrong');
      return out;
    }

    /* short：客观题以外的自评题，比对关键词后由人拍板；这里只给「未判」 */
    const accept = answerOf(q);
    const g = norm(r.text);
    if (!g) { out.verdict = 'empty'; return out; }
    const key = accept.length ? normLoose(accept.join('')) : '';
    const half = key && normLoose(g).length >= Math.min(6, key.length);
    out.ok = false;
    out.score = 0;
    out.verdict = half ? 'manual' : 'manual';
    out.detail = '待自评';
    return out;
  }

  /* ---------------- 选题 ---------------- */

  function shuffle(list, rnd) {
    const a = list.slice();
    const r = rnd || Math.random;
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* ---------- 种子：同一串种子 → 同一套题 ---------- */

  /* 字符串 → 32 位无符号整数（FNV-1a），空串给 0 */
  function hashSeed(str) {
    const t = String(str == null ? '' : str).trim();
    let h = 0x811c9dc5;
    for (let i = 0; i < t.length; i++) {
      h ^= t.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }

  /* mulberry32：短、稳、可复现 */
  function mulberry32(a) {
    let x = a >>> 0;
    return function () {
      x = (x + 0x6d2b79f5) >>> 0;
      let t = x;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* 给种子就复现，不给就用 Math.random */
  function rndOf(seed) {
    const t = String(seed == null ? '' : seed).trim();
    return t ? mulberry32(hashSeed(t)) : Math.random;
  }

  /* 随机造一个 6 位种子，去掉容易看错的 0/o/1/l */
  function randomSeed() {
    const AB = 'abcdefghjkmnpqrstuvwxyz23456789';
    let out = '';
    for (let i = 0; i < 6; i++) out += AB[Math.floor(Math.random() * AB.length)];
    return out;
  }

  /* 按章节 / 知识点 / 难度筛题；三者都为空 = 不限 */
  function filterQuestions(questions, spec) {
    const s = spec || {};
    const chs = (s.chapters || []).filter(Boolean);
    const tgs = (s.tags || []).filter(Boolean);
    const dfs = (s.diffs || []).filter(Boolean);
    return (questions || []).filter((q) => {
      if (chs.length && chs.indexOf(q.chapter) < 0) return false;
      if (tgs.length && !(q.tags || []).some((t) => tgs.indexOf(t) >= 0)) return false;
      if (dfs.length && dfs.indexOf(q.diff) < 0) return false;
      return true;
    });
  }

  /* spec：{counts:{single:10,...}, order:'random'|'seq', pool:[ids],
   *        chapters:[…], tags:[…], seed:'abc123', rnd}
   * 规则：先按章节/知识点筛池，再每种题型各取 n 道；n 超过可用数就全给（不补别的题型，免得统计错位） */
  /* 每个题型能抽多少：不得超过池子里该类题的数量（题量永远不会多过题库） */
  function clampCounts(counts, questions) {
    const pool = questions || [];
    const out = {};
    const over = [];
    let total = 0;
    TYPE_ORDER.forEach((k) => {
      const max = pool.filter((q) => q.type === k).length;
      const want = Math.max(0, Math.min(999, Math.floor(Number((counts || {})[k]) || 0)));
      const n = Math.min(want, max);
      if (want > max) over.push({ type: k, want: want, max: max });
      out[k] = n;
      total += n;
    });
    return { counts: out, total: total, over: over };
  }

  /* 同一道题被导入两遍很常见：按「去掉标点与空白后的题干」去重，只留第一条 */
  function stemKey(q) {
    return disp(String((q && q.stem) || ''))
      .replace(/[\s，。、；：？！“”‘’（）()【】\[\]·.,;:?!"'`~—\-]/g, '')
      .toLowerCase();
  }
  /* 整题指纹：题干 + 题型 + 选项文本 + 标准答案。
   * 只看题干会把「同题干、选项不同」的题误删（AI 题库 700 题曾因此只剩 698），
   * 所以去重只丢完全一样的题；stemKey 保持「仅题干」原样，旧版识别还在用。 */
  function questionKey(q) {
    const t = (q && q.type) || '';
    let ans = '';
    try { ans = JSON.stringify(answerOf(q)); } catch (e) { ans = String((q && q.answer) || ''); }
    const opts = (q && Array.isArray(q.options) ? q.options : [])
      .map((o) => disp(o && o.text != null ? o.text : o)).join('|');
    return t + '#' + stemKey(q) + '#' + opts + '#' + ans;
  }
  function dedupeByStem(list) {
    const seen = new Set();
    const out = [];
    (list || []).forEach((q) => {
      const k = stemKey(q);
      if (!k) return;
      const full = questionKey(q);
      if (seen.has(full)) return;
      seen.add(full);
      out.push(q);
    });
    return out;
  }

  /* 名额按各组的题量等比例分（最大余额法），一组分到的绝不超过它自己的题量 */
  function allocate(total, groups) {
    const n = Math.max(0, Math.floor(total));
    const sum = groups.reduce((a, g) => a + g.items.length, 0);
    if (!sum || !n) return groups.map(() => 0);
    const raw = groups.map((g) => n * g.items.length / sum);
    const out = raw.map((v, i) => Math.min(groups[i].items.length, Math.floor(v)));
    let left = Math.min(sum, n) - out.reduce((a, b) => a + b, 0);
    const order = raw.map((v, i) => [v - Math.floor(v), i]).sort((x, y) => y[0] - x[0]);
    for (let i = 0; left > 0 && i < order.length * 3; i++) {
      const gi = order[i % order.length][1];
      if (out[gi] < groups[gi].items.length) { out[gi]++; left--; }
    }
    return out;
  }

  /* 某一类题里，按章节分摊名额（章节之间均匀，章节内部随机） */
  function pickWithinType(of, n, rnd, seq) {
    if (!n) return [];
    if (seq) return of.slice(0, n);
    const by = new Map();
    of.forEach((q) => {
      const k = q.chapter || '';
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(q);
    });
    const groups = Array.from(by.keys()).sort().map((k) => ({ key: k, items: by.get(k) }));
    const quota = allocate(n, groups);
    const out = [];
    groups.forEach((g, i) => {
      if (quota[i]) out.push.apply(out, shuffle(g.items, rnd).slice(0, quota[i]));
    });
    if (out.length < n) {
      const used = new Set(out.map((q) => q.id));
      out.push.apply(out, shuffle(of.filter((q) => !used.has(q.id)), rnd).slice(0, n - out.length));
    }
    return out;
  }

  function pickQuestions(questions, spec) {
    const s = spec || {};
    let pool = Array.isArray(s.questions) ? s.questions : (questions || []);
    if (Array.isArray(s.pool) && s.pool.length) {
      const set = new Set(s.pool);
      pool = pool.filter((q) => set.has(q.id));
    }
    pool = filterQuestions(pool, s);
    if (s.dedupe !== false) pool = dedupeByStem(pool);
    const rnd = s.rnd || rndOf(s.seed);
    const counts = clampCounts(s.counts || {}, pool).counts;
    const hasCount = TYPE_ORDER.some((k) => Number(counts[k]) > 0);
    if (!hasCount) {
      return s.order === 'seq' ? pool.slice() : shuffle(pool, rnd);
    }
    const out = [];
    TYPE_ORDER.forEach((k) => {
      const n = counts[k];
      if (!n) return;
      const of = pool.filter((q) => q.type === k);
      out.push.apply(out, pickWithinType(of, n, rnd, s.order === 'seq'));
    });
    return s.order === 'seq' ? out : shuffle(out, rnd);
  }

  /* ---------------- 题库 ---------------- */

  function uid(prefix) {
    return (prefix || 'q') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  }

  /* 知识点：数组、逗号分隔字符串都收；去掉空白与重复 */
  function toTags(v) {
    let list = [];
    if (Array.isArray(v)) list = v;
    else if (typeof v === 'string') list = v.split(/[,，;；\/、|]+/);
    return list.map(disp).map((x) => x.replace(/^#/, '').trim()).filter(Boolean)
      .filter((x, i, a) => a.indexOf(x) === i).slice(0, 8);
  }

  /* 难度归一：认中文、认英文、认 1~5；认不出回空串（不猜） */
  function toDiff(v) {
    const t = norm(v).toLowerCase().replace(/难度|系数/g, '').trim();
    if (!t) return '';
    if (DIFF_ALIAS[t]) return DIFF_ALIAS[t];
    for (const k of DIFF_KEYS) if (t.indexOf(k) === 0 || t.indexOf(DIFFS.find((d) => d.key === k).label) === 0) return k;
    return '';
  }

  function diffLabel(key) {
    const d = DIFFS.find((x) => x.key === key);
    return d ? d.label : '';
  }

  function normalizeQuestion(q, i) {
    const o = q && typeof q === 'object' ? q : {};
    let type = str(o.type || '').toLowerCase();
    if (!TYPES[type]) {
      if (/多选|multiple|multi/.test(type)) type = 'multiple';
      else if (/判断|judge|bool/.test(type)) type = 'judge';
      else if (/填空|blank|fill/.test(type)) type = 'blank';
      else if (/简答|short|essay|论述|名词解释/.test(type)) type = '';
      else type = (o.options && o.options.length ? 'single' : 'blank');
    }
    const options = (Array.isArray(o.options) ? o.options : []).map((x, k) => {
      if (typeof x === 'string') {
        const m = x.match(/^\s*([A-H])\s*[.、．:：)）]\s*([\s\S]*)$/);
        return m ? { key: m[1], text: disp(m[2]) } : { key: String.fromCharCode(65 + k), text: disp(x) };
      }
      return { key: norm(x && x.key).toUpperCase() || String.fromCharCode(65 + k), text: disp(x && x.text) };
    }).filter((x) => x.text || x.key);

    let answer = o.answer;
    if (type === 'blank' && Array.isArray(o.blanks)) {
      answer = o.blanks.map((b) => (Array.isArray(b) ? b.join(' / ') : (b && b.answers ? b.answers.join(' / ') : '')));
    }
    if (type === 'judge') answer = judgeValue(Array.isArray(answer) ? answer[0] : answer) || answer;
    if (type === 'single' || type === 'multiple') answer = keysToLetters(splitKeys(answer));

    return {
      id: norm(o.id) || uid('q'),
      type,
      stem: disp(o.stem || o.title || ('第 ' + (i + 1) + ' 题')),
      options,
      answer,
      blanks: Array.isArray(o.blanks) ? o.blanks : undefined,
      analysis: disp(o.analysis || o.explain || ''),
      score: Number(o.score) > 0 ? Number(o.score) : undefined,
      partial: o.partial === undefined ? undefined : o.partial,
      chapter: disp(o.chapter || o.section || o.unit || ''),
      diff: toDiff(o.diff != null ? o.diff : (o.difficulty != null ? o.difficulty : o.level)),
      tags: toTags(o.tags != null ? o.tags : (o.knowledge != null ? o.knowledge : o.points)),
      latex: Array.isArray(o.latex) ? o.latex.map(str).filter(Boolean) : undefined
    };
  }

  function normalizeBank(raw, fallbackName) {
    const o = raw && typeof raw === 'object' ? raw : {};
    const list = Array.isArray(o) ? o : (Array.isArray(o.questions) ? o.questions
      : (Array.isArray(o.items) ? o.items : (Array.isArray(o.data) ? o.data : [])));
    const questions = list.map(normalizeQuestion).filter((q) => q.stem && TYPE_ORDER.indexOf(q.type) >= 0);
    const seen = new Set();
    questions.forEach((q) => {
      while (seen.has(q.id)) q.id = uid('q');
      seen.add(q.id);
    });
    return {
      schema: SCHEMA,
      id: norm(o.id) || uid('bank'),
      name: norm(o.name || o.title || fallbackName || '未命名题库').slice(0, 60),
      subject: norm(o.subject || o.category || ''),
      description: norm(o.description || o.desc || ''),
      version: Number(o.version) || 1,
      createdAt: o.createdAt || new Date().toISOString(),
      updatedAt: o.updatedAt || o.createdAt || new Date().toISOString(),
      counts: countTypes(questions),
      index: buildIndex(questions),
      questions
    };
  }

  /* 章节 / 知识点索引：[{name, n}] 按出现顺序排 */
  function buildIndex(questions) {
    const ch = new Map();
    const tg = new Map();
    const df = new Map();
    (questions || []).forEach((q) => {
      if (q.chapter) ch.set(q.chapter, (ch.get(q.chapter) || 0) + 1);
      (q.tags || []).forEach((t) => tg.set(t, (tg.get(t) || 0) + 1));
      if (q.diff) df.set(q.diff, (df.get(q.diff) || 0) + 1);
    });
    const toList = (m) => Array.from(m.entries()).map(([name, n]) => ({ name, n }));
    const diffs = DIFFS.filter((d) => df.get(d.key)).map((d) => ({ key: d.key, label: d.label, n: df.get(d.key) }));
    return { chapters: toList(ch), tags: toList(tg), diffs };
  }

  function countTypes(questions) {
    const c = {};
    TYPE_ORDER.forEach((k) => { c[k] = 0; });
    (questions || []).forEach((q) => { if (c[q.type] != null) c[q.type]++; });
    c.total = (questions || []).length;
    return c;
  }

  function diffCounts(questions) {
    return countTypes(questions);
  }

  /* 合并两份题库：同 id 覆盖，新题追加 */
  function mergeBank(base, add) {
    const map = new Map();
    (base && base.questions || []).forEach((q) => map.set(q.id, q));
    (add && add.questions || []).forEach((q) => map.set(q.id, q));
    const questions = Array.from(map.values());
    return Object.assign({}, base, {
      name: (base && base.name) || (add && add.name) || '合并题库',
      questions,
      counts: countTypes(questions),
      index: buildIndex(questions),
      updatedAt: new Date().toISOString()
    });
  }

  /* 用新版（add）更新旧题库（base），返回 { bank, added, updated, kept, total }。
   * 认同一题的顺序：同 id → 同题指纹（题干+选项+答案，题 id 沿用旧的）；
   * 新版里没有的旧题（多半是自己加的题）原样留在后面，不丢。 */
  function updateBank(base, add) {
    const oldQs = (base && base.questions) || [];
    const newQs = (add && add.questions) || [];
    const byId = new Map();
    oldQs.forEach((q) => byId.set(q.id, q));
    const byKey = new Map();
    oldQs.forEach((q) => { const k = questionKey(q); if (!byKey.has(k)) byKey.set(k, q); });
    const out = [];
    const usedOld = new Set();
    const newKeys = new Set();
    let added = 0, updated = 0, kept = 0;
    newQs.forEach((q) => {
      const k = questionKey(q);
      newKeys.add(k);
      const hit = byId.get(q.id) || byKey.get(k);
      let copy;
      if (!hit) {
        copy = Object.assign({}, q);
        added++;
      } else {
        copy = Object.assign({}, q, { id: hit.id });
        usedOld.add(hit.id);
        if (questionKey(hit) !== k || String(hit.analysis || '') !== String(q.analysis || '') ||
            Number(hit.score || 0) !== Number(q.score || 0) || String(hit.diff || '') !== String(q.diff || '')) updated++;
      }
      out.push(copy);
    });
    oldQs.forEach((q) => {
      if (usedOld.has(q.id)) return;
      /* 题指纹相同的旧题已被新版顶替（换了 id），不算保留 */
      if (newKeys.has(questionKey(q))) return;
      out.push(q);
      kept++;
    });
    return {
      bank: Object.assign({}, base, {
        name: (base && base.name) || (add && add.name) || '更新题库',
        subject: (base && base.subject) || (add && add.subject) || '',
        description: (base && base.description) || (add && add.description) || '',
        questions: out,
        counts: countTypes(out),
        index: buildIndex(out),
        updatedAt: new Date().toISOString()
      }),
      added, updated, kept, total: out.length
    };
  }

  /* ---------------- 统计 ---------------- */

  /* 一次作答记录：{at, bankId, mode, total, score, max, usedMs, right, wrong, half, empty} */
  function summarize(records) {
    const list = (records || []).filter((r) => r && r.total);
    const n = list.length;
    const sum = (k) => list.reduce((a, r) => a + (Number(r[k]) || 0), 0);
    const score = sum('score');
    const max = sum('max');
    const used = sum('usedMs');
    return {
      sessions: n,
      questions: sum('total'),
      score: Math.round(score * 100) / 100,
      max: Math.round(max * 100) / 100,
      avgScore: n ? Math.round(score / n * 100) / 100 : 0,
      avgRate: max ? Math.round(score / max * 1000) / 10 : 0,
      avgUsedMs: n ? Math.round(used / n) : 0,
      right: sum('right'), wrong: sum('wrong'), half: sum('half'), empty: sum('empty')
    };
  }

  function fmtDuration(ms) {
    const s = Math.max(0, Math.round(Number(ms || 0) / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = s % 60;
    if (h) return h + '时' + String(m).padStart(2, '0') + '分';
    if (m) return m + '分' + String(ss).padStart(2, '0') + '秒';
    return ss + '秒';
  }

  /* ---------------- 用时钟 / 评价 / 题面文本 ---------------- */

  /* 练习页的用时：mm:ss（分钟可超过 99） */
  function fmtClock(ms) {
    const s = Math.max(0, Math.floor(Number(ms || 0) / 1000));
    const m = Math.floor(s / 60);
    return String(m).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }

  /* 等级：默认六档 S/A/B/C/D/E，按得分率（0–100）划 */
  const EVAL_GRADES = [
    { grade: 'S', name: '卓越',   min: 95, color: '#8b5cf6', tip: '几乎全对，稳得像标准答案。' },
    { grade: 'A', name: '优秀',   min: 90, color: '#0ea5e9', tip: '掌握得很牢，再抠一抠错题就更稳了。' },
    { grade: 'B', name: '良好',   min: 80, color: '#16a34a', tip: '基础扎实，个别知识点还要回炉。' },
    { grade: 'C', name: '及格',   min: 70, color: '#f59e0b', tip: '过了及格线，错题值得再过一遍。' },
    { grade: 'D', name: '待加强', min: 60, color: '#f97316', tip: '还差一口气，把错题刷完再战一轮。' },
    { grade: 'E', name: '尚需努力', min: 0, color: '#ef4444', tip: '别急，先背一遍再练，进步会很快。' }
  ];
  /* 自定义档位新加行时的取色循环 */
  const EVAL_COLORS = ['#8b5cf6', '#0ea5e9', '#16a34a', '#f59e0b', '#f97316', '#ef4444', '#e879f9', '#14b8a6'];
  /* 三套评价预设：默认 / Phi（φ V S A B C F）/ Arc（EX+ EX AA A B C TrackLost） */
  const EVAL_PRESETS = {
    default: { key: 'default', label: '默认', order: 'S A B C D E', grades: EVAL_GRADES },
    phi: {
      key: 'phi', label: 'Phi', order: 'φ V S A B C F',
      grades: [
        { grade: 'φ', name: '完美',   min: 98, color: '#c084fc', tip: '近乎无懈可击，这一轮稳得可怕。' },
        { grade: 'V', name: '非凡',   min: 95, color: '#8b5cf6', tip: '高出预期，知识点已经连成片。' },
        { grade: 'S', name: '卓越',   min: 90, color: '#0ea5e9', tip: '掌握得很牢，再抠一抠错题就更稳了。' },
        { grade: 'A', name: '优秀',   min: 80, color: '#16a34a', tip: '基础扎实，个别知识点还要回炉。' },
        { grade: 'B', name: '良好',   min: 70, color: '#f59e0b', tip: '大框架有了，细节还要补。' },
        { grade: 'C', name: '及格',   min: 60, color: '#f97316', tip: '刚过线，错题值得再过一遍。' },
        { grade: 'F', name: '不及格', min: 0,  color: '#ef4444', tip: '别急，先背一遍再练，进步会很快。' }
      ]
    },
    arc: {
      key: 'arc', label: 'Arc', order: 'EX+ EX AA A B C TrackLost',
      grades: [
        { grade: 'EX+',       name: '极境',   min: 98, color: '#fbbf24', tip: '几乎全对，稳得像标准答案。' },
        { grade: 'EX',        name: '卓越',   min: 95, color: '#a78bfa', tip: '非常出色，离满分只差一点细节。' },
        { grade: 'AA',        name: '优秀',   min: 90, color: '#38bdf8', tip: '掌握得很牢，再抠一抠错题就更稳了。' },
        { grade: 'A',         name: '良好',   min: 80, color: '#22c55e', tip: '基础扎实，个别知识点还要回炉。' },
        { grade: 'B',         name: '中等',   min: 70, color: '#84cc16', tip: '过了及格线，错题值得再过一遍。' },
        { grade: 'C',         name: '及格',   min: 60, color: '#fb923c', tip: '还差一口气，把错题刷完再战一轮。' },
        { grade: 'TrackLost', name: '迷失',   min: 0,  color: '#ef4444', tip: '节奏丢了不要紧，回头背一遍再开始。' }
      ]
    }
  };
  function sortGrades(list) {
    return list.slice().sort((a, b) => (Number(b.min) || 0) - (Number(a.min) || 0));
  }
  /* scheme 可以是：预设名 / 档位数组 / { grades: [...] } / { preset, custom } / 空（= 默认） */
  function resolveGrades(scheme) {
    if (scheme == null) return EVAL_GRADES;
    if (Array.isArray(scheme)) return scheme.length ? sortGrades(scheme) : EVAL_GRADES;
    if (typeof scheme === 'string') return (EVAL_PRESETS[scheme] || EVAL_PRESETS.default).grades;
    if (scheme.preset === 'custom' && scheme.custom && Array.isArray(scheme.custom.grades) && scheme.custom.grades.length) {
      return sortGrades(scheme.custom.grades);
    }
    if (Array.isArray(scheme.grades) && scheme.grades.length) return sortGrades(scheme.grades);
    if (scheme.preset) return (EVAL_PRESETS[scheme.preset] || EVAL_PRESETS.default).grades;
    return EVAL_GRADES;
  }
  function evalGrade(rate, scheme) {
    const list = resolveGrades(scheme);
    const r = Math.max(0, Math.min(100, Number(rate) || 0));
    const hit = list.find((x) => r >= (Number(x.min) || 0)) || list[list.length - 1];
    return {
      grade: hit.grade, name: hit.name, color: hit.color || '#3b82f6', tip: hit.tip || '',
      min: Number(hit.min) || 0, rate: r
    };
  }

  /* 一次练习结果（result.details 里是 {q, g}）→ 四题型各自得分/正确率 + 错误率 + 用时 + 等级。
   * 错题 = 除「答对」以外的全部（答错 / 部分正确 / 未作答）。 */
  /* 评价权重：accuracy（正确率）/ speed（速度）/ completion（完成率）三项，加起来归一化到 100% */
  function normalizeWeights(w) {
    const o = w && typeof w === 'object' ? w : {};
    const out = {
      on: !!o.on,
      accuracy: Math.max(0, Math.min(100, Math.round(Number(o.accuracy) || 0))),
      speed: Math.max(0, Math.min(100, Math.round(Number(o.speed) || 0))),
      completion: Math.max(0, Math.min(100, Math.round(Number(o.completion) || 0)))
    };
    const sum = out.accuracy + out.speed + out.completion;
    if (!out.on || sum <= 0) return null;
    out.sum = sum;
    out.pct = {
      accuracy: Math.round(out.accuracy / sum * 1000) / 10,
      speed: Math.round(out.speed / sum * 1000) / 10,
      completion: Math.round(out.completion / sum * 1000) / 10
    };
    return out;
  }
  function evalStats(result, scheme, weights) {
    const r = result || {};
    const details = Array.isArray(r.details) ? r.details : [];
    const rows = {};
    TYPE_ORDER.forEach((k) => { rows[k] = { type: k, label: TYPES[k].label, score: 0, max: 0, n: 0, right: 0 }; });
    const count = { right: 0, wrong: 0, half: 0, empty: 0 };
    details.forEach((d) => {
      const q = (d && d.q) || {};
      const g = (d && d.g) || {};
      const row = rows[q.type] || (rows[q.type] = {
        type: String(q.type || 'other'),
        label: (TYPES[q.type] && TYPES[q.type].label) || String(q.type || '其他'),
        score: 0, max: 0, n: 0, right: 0
      });
      row.score += Number(g.score) || 0;
      row.max += Number(g.max) || 0;
      row.n += 1;
      if (g.verdict === 'right') { row.right += 1; count.right += 1; }
      else if (g.verdict === 'half') { count.half += 1; count.wrong += 1; }
      else if (g.verdict === 'empty') { count.empty += 1; count.wrong += 1; }
      else count.wrong += 1;
    });
    const types = Object.keys(rows).map((k) => {
      const row = rows[k];
      return Object.assign({}, row, {
        score: Math.round(row.score * 100) / 100,
        max: Math.round(row.max * 100) / 100,
        rate: row.max ? Math.round(row.score / row.max * 1000) / 10 : 0,
        acc: row.n ? Math.round(row.right / row.n * 1000) / 10 : 0
      });
    });
    const total = details.length ? details.length : (Number(r.total) || 0);
    const score = Number(r.score) || 0;
    const max = Number(r.max) || 0;
    const rate = max ? Math.round(score / max * 1000) / 10 : 0;
    const wrongPct = total ? Math.round(count.wrong / total * 1000) / 10 : 0;
    const usedMs = Math.max(0, Number(r.usedMs) || 0);
    const avgSec = total ? Math.round(usedMs / 1000 / total * 10) / 10 : 0;
    /* 速度维度：每题 ≤ 15 秒满分 100，此后每秒扣 2 分，≥ 65 秒归零 */
    const speed = Math.round(Math.max(0, Math.min(100, 100 - Math.max(0, avgSec - 15) * 2)));
    const completion = total ? Math.round((total - count.empty) / total * 1000) / 10 : 0;
    const accuracy = Math.round((100 - wrongPct) * 10) / 10;
    const w = normalizeWeights(weights);
    const composite = w
      ? Math.round((accuracy * w.accuracy + speed * w.speed + completion * w.completion) / w.sum * 10) / 10
      : null;
    const grade = evalGrade(w ? composite : rate, scheme);
    return Object.assign({}, grade, {
      score: Math.round(score * 100) / 100,
      max: Math.round(max * 100) / 100,
      total, right: count.right, wrong: count.wrong, half: count.half, empty: count.empty,
      wrongPct, errorPct: wrongPct, accuracy, completion,
      usedMs, avgSec, speed, types, grades: resolveGrades(scheme),
      composite, weighted: !!w, weights: w, basis: w ? composite : rate
    });
  }

  /* 题面纯文本（题干 + 选项，不带答案）：点一下复制题目用 */
  function questionText(q) {
    if (!q) return '';
    const t = TYPES[q.type];
    const lines = ['【' + (t ? t.label : '题目') + '】' + stripTex(String(q.stem || ''))];
    (q.options || []).forEach((o) => {
      lines.push(String(o.key || '') + '. ' + stripTex(String(o.text || '')));
    });
    return lines.join('\n');
  }

  /* 分享文案（题干 + 选项 + 答案 + 解析） */
  function shareText(q, bankName, idx) {
    if (!q) return '';
    const t = TYPES[q.type];
    const lines = [];
    lines.push('「' + (bankName || '题库') + '」' + (idx != null ? ' 第 ' + (Number(idx) + 1) + ' 题' : ''));
    lines.push('【' + (t ? t.label : '题目') + '】' + stripTex(String(q.stem || '')));
    (q.options || []).forEach((o) => {
      lines.push(String(o.key || '') + '. ' + stripTex(String(o.text || '')));
    });
    const ans = answerOf(q);
    let ansText = '';
    if (q.type === 'judge') ansText = ans[0] === 'T' ? '正确' : '错误';
    else if (q.type === 'blank') ansText = ans.map((g) => g.join(' / ')).join('；');
    else ansText = ans.join('');
    if (ansText) lines.push('答案：' + ansText);
    if (q.analysis) lines.push('解析：' + stripTex(String(q.analysis)));
    lines.push('');
    lines.push('—— 来自「刷题宝典」 xxxgbrcxxx.github.io/tiku');
    return lines.join('\n');
  }

  /* ---------------- 文本 → 题库（Word 粘贴/纯文本） ---------------- */

  const RE_TYPE = /[（(【\[]\s*(单选题?|多选题?|不定项选择题?|判断题?|填空题?|简答题?|论述题?|名词解释)\s*[)）】\]]/;
  const RE_NUM = /^[(（]?\s*(\d{1,3})\s*[).．、]\s*/;
  const RE_OPT = /^([A-H])\s*[.、．:：)）]\s*([\s\S]+)$/;
  const RE_OPT_BARE = /^([A-H])$/;
  const RE_ANS = /^(?:正确)?答案\s*[:：]\s*([\s\S]*)$/;
  const RE_MINE = /^我的答案\s*[:：]\s*([\s\S]*)$/;
  const RE_ANA = /^(?:答案解析|解析|解答)\s*[:：]?\s*([\s\S]*)$/;
  const RE_SCORE = /^[(（]?\s*(\d+(?:\.\d+)?)\s*分\s*[)）]?$/;
  const RE_SECTION = /^[一二三四五六七八九十]+\s*[、.]\s*(.+)$/;
  /* 「第 1 部分　单选题（共 82 题）」这种分节（我们自己导出的 Word 就是这形态） */
  const RE_SECTION_PART = /^第\s*[\d一二三四五六七八九十]+\s*部分[\s　]*(.+)$/;
  /* 「题型：填空题」这种逐题标注 */
  const RE_TYPE_LINE = /^题型\s*[:：]\s*([\s\S]+)$/;
  /* 「判断：…」「单选题：…」这种行首带题型的前缀 */
  const RE_TYPE_PREFIX = /^(单选题?|多选题?|不定项选择题?|判断题?|填空题?|简答题?|论述题?|名词解释)\s*[:：]\s*/;

  function typeFromWord(w) {
    if (!w) return '';
    if (/多选|不定项/.test(w)) return 'multiple';
    if (/判断/.test(w)) return 'judge';
    if (/填空/.test(w)) return 'blank';
    if (/简答|论述|名词解释/.test(w)) return 'short';
    if (/单选/.test(w)) return 'single';
    return '';
  }

  /* 行内选项：题干和选项挤在同一行（"…？A. 8.314 B. 9.8 C. 3.14"）。
     只认从 A 起连续递增的标记，免得把英文单词里的 A 当成选项。 */
  function splitInlineOptions(text) {
    const t = str(text).replace(/[ \t]+/g, ' ').trim();
    const re = /([A-H])\s*[.、．:：)）]\s*/g;
    const marks = [];
    let m;
    while ((m = re.exec(t))) {
      /* 前面紧挨着字母或数字的不算选项（英文单词里的 a. 之类） */
      const before = m.index > 0 ? t[m.index - 1] : '';
      if (/[A-Za-z0-9]/.test(before)) continue;
      marks.push({ key: m[1], start: m.index, end: re.lastIndex });
    }
    const run = [];
    let expect = 'A';
    for (const mk of marks) {
      if (mk.key === expect) {
        run.push(mk);
        expect = String.fromCharCode(expect.charCodeAt(0) + 1);
      }
    }
    if (run.length < 2) return null;
    const stem = t.slice(0, run[0].start).trim();
    if (stem.length < 2) return null;
    const options = run.map((mk, i) => ({
      key: mk.key,
      text: t.slice(mk.end, i + 1 < run.length ? run[i + 1].start : t.length).trim()
    })).filter((o) => o.text);
    if (options.length < 2) return null;
    return { stem, options };
  }

  /* 返回 {name, questions, warnings} —— 尽量宽容，认不出的行不当题干 */
  function parseText(text, name) {
    const lines = str(text).replace(/\r/g, '').split('\n').map((l) => l.replace(/\u00a0/g, ' ').trim());
    const qs = [];
    const warnings = [];
    let cur = null;
    let sectionType = '';
    let inAnalysis = false;

    const flush = () => {
      if (!cur) return;
      const q = normalizeQuestion(cur, qs.length);
      if (q.stem && (q.type === 'blank' ? true : true)) qs.push(q);
      cur = null;
      inAnalysis = false;
    };

    for (let i = 0; i < lines.length; i++) {
      const L = lines[i];
      if (!L) continue;

      /* 分节标题：一、单项选择题 */
      const sec = L.match(RE_SECTION) || L.match(RE_SECTION_PART);
      if (sec && !RE_OPT.test(L) && L.length < 40) {
        const tt = typeFromWord(sec[1]);
        if (tt) { flush(); sectionType = tt; continue; }
      }

      /* 答案行：只在有当前题时才算答案 */
      if (cur) {
        const mtl = L.match(RE_TYPE_LINE);
        if (mtl) { const tt2 = typeFromWord(mtl[1]); if (tt2) cur.type = tt2; continue; }
        let m = L.match(RE_MINE);
        if (m) { cur.mine = norm(m[1]); continue; }
        m = L.match(RE_ANS);
        if (m) {
          const v = norm(m[1]);
          if (cur.type === 'judge') cur.answer = judgeValue(v) || v;
          else if (cur.type === 'blank') {
            /* 组与组用「；」分，组内的备选答案用「/」分（单位里的斜杠不会被拆开成两组） */
            const groups = v.split(/\s*[;；]\s*/).filter(Boolean).map(function (g) {
              return g.split(/\s*\/\s*/).map(function (x) { return x.trim(); }).filter(Boolean);
            });
            cur.blanks = groups;
            cur.answer = groups.map(function (g) { return g.join(' / '); });
          }
          else if (cur.type === 'short') cur.answer = v.split(/\s*[;；]\s*|\s*\/\s*/).filter(Boolean);
          else cur.answer = keysToLetters(splitKeys(v));
          continue;
        }
        m = L.match(RE_ANA);
        if (m) {
          inAnalysis = true;
          cur.analysis = disp(m[1]);
          continue;
        }
        if (RE_SCORE.test(L)) { cur.score = Number(L.match(RE_SCORE)[1]); continue; }
        const om = L.match(RE_OPT);
        if (om && (!inAnalysis || om[2].length < 80)) {
          cur.options = cur.options || [];
          /* 判断题不该有选项：分节可能标错，按单选收 */
          if (cur.type === 'judge') cur.type = 'single';
          cur.options.push({ key: om[1], text: disp(om[2]) });
          continue;
        }
        if (RE_OPT_BARE.test(L) && lines[i + 1] && !RE_OPT.test(lines[i + 1])) {
          cur.options = cur.options || [];
          if (cur.type === 'judge') cur.type = 'single';
          cur.options.push({ key: L, text: disp(lines[i + 1]) });
          i++;
          continue;
        }
      }

      /* 新题：题号开头，或者带题型括号 */
      const tm = L.match(RE_TYPE);
      const nm = L.match(RE_NUM);
      const L2 = nm ? L.replace(RE_NUM, '') : L;
      const pre = L2.match(RE_TYPE_PREFIX);
      const isNew = (nm && L.length > 3) || (tm && !RE_OPT.test(L)) ||
        (pre && L2.length > pre[0].length + 1);
      if (isNew) {
        flush();
        let body = L;
        if (nm) body = body.replace(RE_NUM, '');
        let type = tm ? typeFromWord(tm[1]) : (pre ? typeFromWord(pre[1]) : '');
        if (pre) body = body.slice(body.indexOf(pre[0]) + pre[0].length);
        body = body.replace(RE_TYPE, '').trim();
        cur = {
          type: type || sectionType || 'single',
          stem: body,
          options: [],
          answer: []
        };
        /* 题干行里直接带着 A. … B. … 的选项，拆出来 */
        const inl0 = splitInlineOptions(body);
        if (inl0) { cur.stem = inl0.stem; cur.options = inl0.options; }
        /* 题干里直接写「答案：A」也认 */
        const inline = body.match(/^(.*?)[（(]\s*([A-H]{1,4}|对|错|√|×)\s*[)）]\s*$/);
        if (inline) {
          cur.stem = inline[1].trim();
          cur.answer = cur.type === 'judge' ? judgeValue(inline[2]) : keysToLetters(splitKeys(inline[2]));
        }
        continue;
      }

      if (cur) {
        if (inAnalysis) cur.analysis = disp((cur.analysis ? cur.analysis + ' ' : '') + L);
        else cur.stem = disp((cur.stem ? cur.stem + ' ' : '') + L);
      }
    }
    flush();

    /* 补题型：有选项但没标 → 看答案长度判单/多选 */
    qs.forEach((q) => {
      if (q.type !== 'single' && q.type !== 'multiple') return;
      if (!q.options.length) q.type = 'blank';
    });
    const unknown = qs.filter((q) => !q.answer || (Array.isArray(q.answer) && !q.answer.length));
    if (unknown.length) warnings.push(unknown.length + ' 道题没读到答案，导入后可在编辑器里补');
    if (!qs.length) warnings.push('没有识别出题目：确认每道题以「1.」开头、选项以「A.」开头');

    return { name: name || '粘贴导入的题库', questions: qs, warnings, counts: countTypes(qs) };
  }

  /* 去重并报告重复数：同一道题（题干+题型+选项+答案完全相同）只留第一条 */
  function dedupeReport(list) {
    const seen = new Set();
    const out = [];
    let removed = 0;
    (list || []).forEach((q) => {
      const k = stemKey(q);
      if (!k) { removed++; return; }
      const full = questionKey(q);
      if (seen.has(full)) { removed++; return; }
      seen.add(full);
      out.push(q);
    });
    return { list: out, removed: removed };
  }

  /* ---------------- CSV / TSV 批量导入 ---------------- */

  function parseCSVRows(text) {
    const raw = str(text).replace(/^\uFEFF/, '');
    const rows = [];
    let row = [], cell = '', inQ = false;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (inQ) {
        if (ch === '"') {
          if (raw[i + 1] === '"') { cell += '"'; i++; }
          else inQ = false;
        } else cell += ch;
        continue;
      }
      if (ch === '"') { inQ = true; continue; }
      if (ch === ',' || ch === '\t') { row.push(cell); cell = ''; continue; }
      if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && raw[i + 1] === '\n') i++;
        row.push(cell); cell = '';
        if (row.some((c) => str(c).trim() !== '')) rows.push(row);
        row = [];
        continue;
      }
      cell += ch;
    }
    row.push(cell);
    if (row.some((c) => str(c).trim() !== '')) rows.push(row);
    return rows;
  }

  const CSV_TYPE = { '单选': 'single', '多选': 'multiple', '判断': 'judge', '填空': 'blank', '简答': 'short' };
  const CSV_HEAD = {
    type: /^(题型|类型|type)$/,
    stem: /^(题干|题目|问题|stem|question)$/,
    options: /^(选项|options?)$/,
    answer: /^(答案|正确答案|answer)$/,
    analysis: /^(解析|答案解析|analysis)$/,
    score: /^(分值|分数|score)$/,
    chapter: /^(章节|chapter)$/,
    tags: /^(知识点|标签|tags?)$/
  };

  /* 一行 CSV → 一道题。列顺序：按表头映射；没表头时按 题型,题干,选项,答案[,解析[,分值[,章节[,知识点]]]] */
  function csvQuestion(cells, map) {
    const get = (k) => {
      const i = map[k];
      return i == null ? '' : str(cells[i]).trim();
    };
    const rawType = get('type');
    let type = '';
    Object.keys(CSV_TYPE).forEach((w) => { if (!type && rawType.indexOf(w) >= 0) type = CSV_TYPE[w]; });
    const stem = disp(get('stem'));
    if (!stem) return null;
    const options = [];
    const optText = get('options');
    if (optText) {
      const parts = optText.split(/\s*[|｜]\s*/).filter((x) => str(x).trim() !== '');
      if (parts.length >= 2) {
        parts.forEach((p, i) => {
          const m = str(p).match(/^([A-H])\s*[.、．:：)）]\s*([\s\S]+)$/);
          if (m) options.push({ key: m[1], text: disp(m[2]) });
          else options.push({ key: String.fromCharCode(65 + i), text: disp(p) });
        });
      } else {
        const inl = splitInlineOptions(optText);
        if (inl) options.push.apply(options, inl.options);
      }
    }
    if (!type) type = options.length ? 'single' : (/对|错|√|×|正确|错误/.test(get('answer')) && !options.length ? 'judge' : 'blank');
    if (type === 'judge') options.length = 0;
    let answer;
    const ansRaw = get('answer');
    if (type === 'judge') answer = [judgeValue(ansRaw)];
    else if (type === 'blank') answer = ansRaw ? [ansRaw.split(/\s*[|｜;；]\s*/).filter(Boolean)] : [];
    else answer = keysToLetters(splitKeys(ansRaw));
    const q = { type, stem, options, answer };
    const ana = disp(get('analysis'));
    if (ana) q.analysis = ana;
    const sc = Number(get('score'));
    if (sc > 0) q.score = sc;
    const ch = get('chapter');
    if (ch) q.chapter = ch;
    const tg = get('tags');
    if (tg) q.tags = tg.split(/\s*[|｜,，;；]\s*/).filter(Boolean);
    return normalizeQuestion(q, 0);
  }

  function parseCSV(text, name) {
    const rows = parseCSVRows(text);
    const warnings = [];
    if (!rows.length) return { name: name || 'CSV 题库', questions: [], warnings: ['文件是空的'], counts: countTypes([]) };
    let map = null;
    if (rows[0].some((c) => Object.keys(CSV_HEAD).some((k) => CSV_HEAD[k].test(str(c).trim())))) {
      map = {};
      rows[0].forEach((c, i) => {
        const t = str(c).trim();
        Object.keys(CSV_HEAD).forEach((k) => { if (map[k] == null && CSV_HEAD[k].test(t)) map[k] = i; });
      });
      rows.shift();
    } else {
      map = { type: 0, stem: 1, options: 2, answer: 3, analysis: 4, score: 5, chapter: 6, tags: 7 };
    }
    if (map.stem == null) map.stem = map.type === 0 ? 1 : 0;
    const qs = [];
    let bad = 0;
    rows.forEach((cells) => {
      const q = csvQuestion(cells, map);
      if (q) qs.push(q); else bad++;
    });
    if (bad) warnings.push(bad + ' 行没读到题干，已跳过');
    const dd = dedupeReport(qs);
    if (dd.removed) warnings.push('去掉了 ' + dd.removed + ' 道重复题');
    if (!dd.list.length) warnings.push('没有识别出题目：确认表头包含「题干」「答案」，选项用 | 分隔或写 A. … B. …');
    return { name: name || 'CSV 题库', questions: dd.list, warnings, counts: countTypes(dd.list) };
  }

  /* ---------------- 趋势 / 错题排序 ---------------- */

  /* 最近 limit 次练习的正确率折线点：[{ at, rate(0-100, 答对/总题), scoreRate, right, total }] */
  function trendPoints(records, limit) {
    const list = (records || []).filter((r) => r && Number(r.total) > 0);
    const tail = limit > 0 ? list.slice(-limit) : list;
    return tail.map((r) => {
      const total = Number(r.total) || 0;
      const right = Number(r.right) || 0;
      const max = Number(r.max) || 0;
      return {
        at: Number(r.at) || 0,
        right, total,
        rate: total ? Math.round(right / total * 1000) / 10 : 0,
        scoreRate: max ? Math.round((Number(r.score) || 0) / max * 1000) / 10 : 0
      };
    });
  }

  /* 错题列表：按错误次数从多到少排，次数相同按最近错的时间从新到旧 */
  function wrongList(wrong, bankId) {
    const w = (wrong && wrong[bankId]) || {};
    return Object.keys(w).map((id) => Object.assign({ id }, w[id]))
      .sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0) || (Number(b.at) || 0) - (Number(a.at) || 0));
  }

  /* 错题「连续答对 N 次移出错题本」：
   *   record(w, qid, isRight, clearN, now) → { w: 新的错题表, movedOut: 是否移出, streak, count }
   * 答错：count+1、streak 归零；答对：streak+1，达到 clearN（>0 才生效）就删掉这一条。 */
  function recordWrong(wrong, qid, isRight, clearN, now) {
    const w = Object.assign({}, wrong || {});
    const cur = w[qid];
    if (!cur) {
      if (isRight) return { w, movedOut: false, streak: 0, count: 0 };
      w[qid] = { at: now || Date.now(), count: 1, streak: 0 };
      return { w, movedOut: false, streak: 0, count: 1 };
    }
    if (isRight) {
      const streak = (Number(cur.streak) || 0) + 1;
      const need = Math.max(0, Math.floor(Number(clearN) || 0));
      if (need > 0 && streak >= need) {
        delete w[qid];
        return { w, movedOut: true, streak, count: Number(cur.count) || 0 };
      }
      w[qid] = Object.assign({}, cur, { streak, at: Number(cur.at) || now || Date.now() });
      return { w, movedOut: false, streak, count: Number(cur.count) || 0 };
    }
    const count = (Number(cur.count) || 0) + 1;
    w[qid] = Object.assign({}, cur, { count, streak: 0, at: now || Date.now() });
    return { w, movedOut: false, streak: 0, count };
  }

  /* ---------------- 二维码（byte 模式，ECC M，版本 1–6，只给站点短链接用） ---------------- */

  const QR_M = [
    null,
    { size: 21, total: 26, blocks: 1, dataPer: 16, ecPer: 10, align: [] },
    { size: 25, total: 44, blocks: 1, dataPer: 28, ecPer: 16, align: [6, 18] },
    { size: 29, total: 70, blocks: 1, dataPer: 44, ecPer: 26, align: [6, 22] },
    { size: 33, total: 100, blocks: 2, dataPer: 32, ecPer: 18, align: [6, 26] },
    { size: 37, total: 134, blocks: 2, dataPer: 43, ecPer: 24, align: [6, 30] },
    { size: 41, total: 172, blocks: 4, dataPer: 27, ecPer: 16, align: [6, 34] }
  ];

  function qrGfMul(a, b) {
    let p = 0;
    for (let i = 7; i >= 0; i--) {
      p = (p << 1) ^ ((p >>> 7) * 0x11d);
      p ^= ((b >>> i) & 1) * a;
    }
    return p & 0xff;
  }
  function qrRsGen(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= qrGfMul(poly[j], 1);
        next[j + 1] ^= qrGfMul(poly[j], (function () {
          let g = 1;
          for (let k = 0; k < i; k++) g = qrGfMul(g, 2);
          return g;
        })());
      }
      poly = next;
    }
    return poly;
  }
  function qrRsRemainder(data, degree) {
    const gen = qrRsGen(degree); /* gen[j] 对应 x^(degree-j)，gen[0] 恒为 1 */
    const rem = new Array(degree).fill(0);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      rem.shift();
      rem.push(0);
      for (let j = 1; j <= degree; j++) rem[j - 1] ^= qrGfMul(gen[j], factor);
    }
    return rem;
  }
  function qrUtf8(s) {
    const out = [];
    const t = String(s == null ? '' : s);
    for (let i = 0; i < t.length; i++) {
      let c = t.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < t.length) {
        const c2 = t.charCodeAt(++i);
        c = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
      }
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }
  /* 返回布尔方阵（true=黑），不可用（太长/空）返回 null */
  function qrMatrix(text) {
    const bytes = qrUtf8(text);
    if (!bytes.length) return null;
    let ver = 0;
    for (let v = 1; v <= 6; v++) {
      const capBits = QR_M[v].blocks * QR_M[v].dataPer * 8;
      const needBits = 4 + 8 + bytes.length * 8;
      if (needBits <= capBits) { ver = v; break; }
    }
    if (!ver) return null;
    const info = QR_M[ver], size = info.size;
    const totalData = info.blocks * info.dataPer;
    const bits = [];
    const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    push(4, 4); push(bytes.length, 8);
    bytes.forEach((b) => push(b, 8));
    const capBits = totalData * 8;
    push(0, Math.min(4, capBits - bits.length));
    while (bits.length % 8) bits.push(0);
    const dataCw = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      dataCw.push(b);
    }
    let pad = true;
    while (dataCw.length < totalData) { dataCw.push(pad ? 0xec : 0x11); pad = !pad; }
    const blocks = [], ecBlocks = [];
    for (let b = 0; b < info.blocks; b++) {
      const blk = dataCw.slice(b * info.dataPer, (b + 1) * info.dataPer);
      blocks.push(blk);
      ecBlocks.push(qrRsRemainder(blk, info.ecPer));
    }
    const finalCw = [];
    for (let i = 0; i < info.dataPer; i++) for (let b = 0; b < info.blocks; b++) finalCw.push(blocks[b][i]);
    for (let i = 0; i < info.ecPer; i++) for (let b = 0; b < info.blocks; b++) finalCw.push(ecBlocks[b][i]);
    const totalBits = [];
    finalCw.forEach((b) => { for (let i = 7; i >= 0; i--) totalBits.push((b >>> i) & 1); });

    const mat = [], fn = [];
    for (let y = 0; y < size; y++) {
      mat.push(new Array(size).fill(false));
      fn.push(new Array(size).fill(false));
    }
    const setFn = (x, y, dark) => {
      if (x < 0 || y < 0 || x >= size || y >= size) return;
      mat[y][x] = !!dark; fn[y][x] = true;
    };
    /* finders + separators */
    const finder = (cx, cy) => {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const gx = cx + dx, gy = cy + dy;
        if (gx < 0 || gy < 0 || gx >= size || gy >= size) continue;
        const m = Math.max(Math.abs(dx), Math.abs(dy));
        setFn(gx, gy, m !== 2 && m !== 4);
      }
    };
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    /* timing */
    for (let i = 0; i < size; i++) {
      if (!fn[6][i]) setFn(i, 6, i % 2 === 0);
      if (!fn[i][6]) setFn(6, i, i % 2 === 0);
    }
    /* alignment */
    info.align.forEach((ay) => info.align.forEach((ax) => {
      if (fn[ay][ax]) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        setFn(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }));
    /* dark module + reserve format */
    setFn(8, size - 8, true);
    for (let i = 0; i < 9; i++) { if (i !== 6) { setFn(i, 8, false); setFn(8, i, false); } }
    for (let i = 0; i < 8; i++) {
      setFn(size - 1 - i, 8, false);
      setFn(8, size - 1 - i, false);
    }
    setFn(8, size - 8, true);
    /* data modules, mask 0: (x+y)%2===0 */
    let bi = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (fn[y][x]) continue;
          let dark = false;
          if (bi < totalBits.length) { dark = totalBits[bi] === 1; bi++; }
          if ((x + y) % 2 === 0) dark = !dark;
          mat[y][x] = dark;
        }
      }
    }
    /* format bits: ECC M = 00, mask 0 */
    const ecBits = 0, mask = 0;
    const data = (ecBits << 3) | mask;
    let d = data << 10;
    for (let i = 14; i >= 10; i--) if ((d >>> i) & 1) d ^= 0x537 << (i - 10);
    const fmt = ((data << 10) | d) ^ 0x5412;
    const fbit = (i) => (fmt >>> i) & 1;
    for (let i = 0; i <= 5; i++) setFn(8, i, fbit(i));
    setFn(8, 7, fbit(6)); setFn(8, 8, fbit(7)); setFn(7, 8, fbit(8));
    for (let i = 9; i < 15; i++) setFn(14 - i, 8, fbit(i));
    for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, fbit(i));
    for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, fbit(i));
    return mat;
  }

  /* ---------------- JSON 文本 ---------------- */

  function parseJSONLoose(text) {
    /* 直接给对象/数组也接（编辑器里改完存回来常是对象） */
    if (text && typeof text === 'object') return text;
    const raw = str(text).trim();
    if (!raw) throw new Error('内容是空的');
    let lastErr = null;
    const tryParse = (s) => {
      try { return { ok: true, v: JSON.parse(s) }; } catch (e) { lastErr = e; return { ok: false }; }
    };
    let r = tryParse(raw);
    if (r.ok) return r.v;
    /* ```json … ``` 代码块 */
    const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) {
      r = tryParse(fence[1]);
      if (r.ok) return r.v;
    }
    /* 截取第一个 { 到最后一个 } */
    const a = raw.indexOf('{');
    const b = raw.lastIndexOf('}');
    if (a >= 0 && b > a) {
      r = tryParse(raw.slice(a, b + 1));
      if (r.ok) return r.v;
    }
    throw new Error('不是合法 JSON：' + (lastErr && lastErr.message ? lastErr.message : '解析失败'));
  }

  function bankFromJSON(text, fallbackName) {
    const obj = parseJSONLoose(text);
    return normalizeBank(obj, fallbackName);
  }

  /* ---------------- 导出（给学习通导出助手 / 转换脚本共用） ---------------- */

  function toPlain(q) {
    const o = {
      type: q.type,
      stem: q.stem,
      options: q.options && q.options.length ? q.options.map((x) => ({ key: x.key, text: x.text })) : undefined,
      answer: q.answer,
      analysis: q.analysis || undefined,
      score: q.score,
      tags: q.tags && q.tags.length ? q.tags : undefined
    };
    if (q.partial !== undefined) o.partial = q.partial;
    if (q.blanks) o.blanks = q.blanks;
    if (q.latex) o.latex = q.latex;
    return o;
  }

  /* ---------------- 公式：把 $…$ 里的 LaTeX 变成能看的 HTML ----------------
   * 不引 KaTeX / MathJax（离线单文件、要能 file:// 直接开），做一个够用的子集：
   *   \frac{a}{b} → 上下两层；\sqrt[n]{a} → 根号；^{} _{} → sup / sub；
   *   希腊字母与常见运算符换字符；\sin 这类只留函数名。
   * 输出是 HTML 片段，调用方负责把非公式部分交给 esc()。
   */

  function escT(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  var TEX_SYM = {
    alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
    zeta: 'ζ', eta: 'η', theta: 'θ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ',
    pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', chi: 'χ',
    psi: 'ψ', omega: 'ω',
    Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
    Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
    to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftarrow: '⇐',
    leftrightarrow: '↔', mapsto: '↦',
    pm: '±', mp: '∓', times: '×', div: '÷', cdot: '·', ast: '∗',
    leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠',
    approx: '≈', equiv: '≡', sim: '~', simeq: '≃', propto: '∝',
    infty: '∞', partial: '∂', nabla: '∇', sum: '∑', prod: '∏',
    int: '∫', iint: '∬', oint: '∮',
    in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩',
    emptyset: '∅', forall: '∀', exists: '∃', therefore: '∴', because: '∵',
    angle: '∠', perp: '⊥', parallel: '∥', degree: '°', circ: '°',
    cdots: '⋯', ldots: '…', dots: '…', prime: '′',
    quad: ' ', qquad: '  ',
    ominus: '⊖', oplus: '⊕', otimes: '⊗', odot: '⊙',
    rightleftharpoons: '⇌', leftrightharpoons: '⇋', longrightarrow: '⟶', longleftarrow: '⟵',
    uparrow: '↑', downarrow: '↓', cong: '≅', ll: '≪', gg: '≫',
    varnothing: '∅', degree: '°', triangle: '△', square: '□', bullet: '•', prime2: '″'
  };

  /** 这些命令当「正体的词」输出（\sin、\lg …），不是符号也不是变量 */
  var TEX_WORD = {
    sin: 1, cos: 1, tan: 1, cot: 1, sec: 1, csc: 1, arcsin: 1, arccos: 1, arctan: 1,
    lg: 1, ln: 1, log: 1, exp: 1, lim: 1, limsup: 1, liminf: 1, max: 1, min: 1,
    sup: 1, inf: 1, det: 1, dim: 1, gcd: 1, mod: 1, bmod: 1, pmod: 1
  };

  /** 取一个花括号组（支持嵌套），返回 [内容, 结束下标] */
  function texGroup(src, i) {
    while (i < src.length && /\s/.test(src[i])) i++;
    if (src[i] !== '{') {
      if (src[i] === '\\') {
        var m = /^\\[a-zA-Z]+/.exec(src.slice(i));
        var tok = m ? m[0] : src.slice(i, i + 2);
        return [tok, i + tok.length];
      }
      return [src[i] || '', i + 1];
    }
    var depth = 0, start = i;
    for (; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') {
        depth--;
        if (!depth) return [src.slice(start + 1, i), i + 1];
      }
    }
    return [src.slice(start + 1), src.length];
  }

  /** 命令里的可读纯文本（给 \text{} \mathrm{} 用） */
  function corePlain(src) {
    return String(src || '').replace(/\\[a-zA-Z]+/g, '').replace(/[{}]/g, '').trim();
  }

  function texRun(src) {
    var out = '';
    var i = 0;
    while (i < src.length) {
      var ch = src[i];

      if (ch === '\\') {
        var m = /^\\([a-zA-Z]+)/.exec(src.slice(i));
        if (m) {
          var name = m[1];
          i += m[0].length;
          if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
            var fa = texGroup(src, i); i = fa[1];
            var fb = texGroup(src, i); i = fb[1];
            out += '<span class="frac"><span class="num">' + texRun(fa[0]) + '</span>' +
              '<span class="den">' + texRun(fb[0]) + '</span></span>';
            continue;
          }
          if (name === 'sqrt') {
            var idx = '';
            if (src[i] === '[') {
              var close = src.indexOf(']', i);
              if (close > 0) { idx = src.slice(i + 1, close); i = close + 1; }
            }
            var sg = texGroup(src, i); i = sg[1];
            out += '<span class="sqrt">' + (idx ? '<sup class="idx">' + texRun(idx) + '</sup>' : '') +
              '√<span class="rad">' + texRun(sg[0]) + '</span></span>';
            continue;
          }
          if (name === 'text' || name === 'textrm' || name === 'mbox') {
            /* \text{…} 里是字面文字：只转义，不当下标上标解析 */
            var tg = texGroup(src, i); i = tg[1];
            out += escT(tg[0].replace(/~/g, ' '));
            continue;
          }
          if (name === 'mathrm' || name === 'operatorname' || name === 'mathbf' || name === 'mathit') {
            /* 正体/粗体：下标、上标、\cdot 都要留着，只换字体 */
            var rg = texGroup(src, i); i = rg[1];
            out += '<span class="rm">' + texRun(rg[0]) + '</span>';
            continue;
          }
          if (name === 'left' || name === 'right' || name === 'big' || name === 'Big' ||
              name === 'bigg' || name === 'Bigg') {
            continue;
          }
          if (TEX_SYM[name] != null) { out += TEX_SYM[name]; continue; }
          if (TEX_WORD[name]) { out += escT(name); continue; }
          /* 认不出的命令宁可不出声，也不能把 ominus 这种词根印到屏幕上 */
          continue;
          continue;
        }
        var nxt = src[i + 1] || '';
        if (TEX_SYM[nxt] != null) { out += TEX_SYM[nxt]; i += 2; continue; }
        if (nxt === '\\') { out += '<br>'; i += 2; continue; }
        if (nxt === ' ') { out += ' '; i += 2; continue; }
        if (nxt === ',' || nxt === ';' || nxt === ':' || nxt === '!') { i += 2; continue; }
        if ('{}%_&#$'.indexOf(nxt) >= 0) { out += escT(nxt); i += 2; continue; }
        i += 2;
        continue;
      }

      if (ch === '^' || ch === '_') {
        var tag = ch === '^' ? 'sup' : 'sub';
        var gg = texGroup(src, i + 1);
        i = gg[1];
        out += '<' + tag + '>' + texRun(gg[0]) + '</' + tag + '>';
        continue;
      }
      if (ch === '{') {
        var gb = texGroup(src, i); i = gb[1];
        out += texRun(gb[0]);
        continue;
      }
      if (ch === '}') { i++; continue; }
      if (ch === '~') { out += ' '; i++; continue; }
      if (ch === '*') { i++; continue; }
      out += escT(ch);
      i++;
    }
    return out;
  }

  /** 一段 LaTeX → HTML（不包外层） */
  function texHtml(src) {
    return texRun(String(src == null ? '' : src));
  }

  /* 题目图片：Markdown 语法 ![说明](地址)。只认 http(s) 与 data:image/…，其余原样显示文字 */
  function imgSrcOk(src) {
    return /^https?:\/\/[^\s"'<>()]+$/i.test(src) ||
      /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(src);
  }
  function imgHtml(alt, src) {
    var clean = String(src || '').replace(/\s+/g, '');
    if (!imgSrcOk(clean)) return escT('![' + alt + '](' + src + ')');
    return '<img class="qimg" src="' + clean.replace(/&/g, '&amp;').replace(/"/g, '&quot;') +
      '" alt="' + escT(alt || '题目图片') + '" loading="lazy">';
  }
  /** 混排文本：$…$ 与 $$…$$ 里当公式，其余照原样转义 */
  function mixTexOnly(text) {
    var s = String(text == null ? '' : text);
    var out = '';
    var re = /\$\$([\s\S]+?)\$\$|\$([^$]+?)\$/g;
    var last = 0;
    var m;
    while ((m = re.exec(s))) {
      out += escT(s.slice(last, m.index));
      var body = m[1] != null ? m[1] : m[2];
      var block = m[1] != null;
      out += '<span class="' + (block ? 'mblock' : 'm') + '">' + texHtml(body) + '</span>';
      last = m.index + m[0].length;
    }
    out += escT(s.slice(last));
    return out;
  }
  /** 混排文本：先认图片 ![说明](地址)，剩下的片段再按公式混排 */
  function mixHtml(text) {
    var s = String(text == null ? '' : text);
    var out = '';
    var re = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
    var last = 0;
    var m;
    while ((m = re.exec(s))) {
      if (m.index > last) out += mixTexOnly(s.slice(last, m.index));
      out += imgHtml(m[1], m[2]);
      last = m.index + m[0].length;
    }
    if (last < s.length) out += mixTexOnly(s.slice(last));
    return out;
  }

  /** 把公式摘成纯文本（导出 / 搜索 / 无障碍朗读用） */
  function stripTex(text) {
    var s = String(text == null ? '' : text).replace(/\$\$([\s\S]+?)\$\$|\$([^$]+?)\$/g,
      function (_, a, b) {
        var body = String(a != null ? a : b);
        // 纯文本化之前先把分式写成 a/b、根号写成 √(…)，不然分子分母会粘成一串数字
        body = body
          .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '$1/$2')
          .replace(/\\sqrt\s*\{([^{}]*)\}/g, '√($1)');
        return ' ' + texHtml(body).replace(/<[^>]+>/g, '') + ' ';
      });
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, ' 〔图片〕 ');
    return s.replace(/\s+/g, ' ').trim();
  }

  /* ---------------- 导入体检：只报问题、不偷偷改题 ---------------- */

  function validateBank(bank) {
    const errors = [];
    const warnings = [];
    const b = bank || {};
    const qs = Array.isArray(b.questions) ? b.questions : [];
    if (!qs.length) errors.push('题库里一道题都没有');
    const seen = new Set();
    qs.forEach((q, i) => {
      const at = '第 ' + (i + 1) + ' 题';
      const stem = q && typeof q.stem === 'string' ? q.stem.trim() : '';
      if (!stem) errors.push(at + '：题干是空的');
      const type = q && q.type;
      /* id 去重放在题型判定之前：题型写错的那道题也要参与查重，否则后面的同 id 题会被漏掉 */
      if (q && q.id) {
        if (seen.has(q.id)) warnings.push(at + '：题目 id 与前面的题重复');
        seen.add(q.id);
      }
      if (!TYPES[type]) {
        errors.push(at + '：题型「' + (type == null ? '空' : type) + '」不认识（只认 单选/多选/判断/填空）');
        return;
      }
      const opts = Array.isArray(q.options) ? q.options : [];
      if (type === TYPES.single.key || type === TYPES.multiple.key) {
        if (opts.length < 2) errors.push(at + '：选择题至少要有 2 个选项');
        const keys = opts.map((o) => String(o && o.key || '').toUpperCase()).filter(Boolean);
        if (keys.length !== opts.length) warnings.push(at + '：有选项没有编号（A/B/C…）');
        if (new Set(keys).size !== keys.length) warnings.push(at + '：选项编号有重复');
      }
      /* 判断题先看答案认不认得出来 —— 泛泛报「没有答案」会让人以为漏填，实际是写成了「大概吧」 */
      if (type === TYPES.judge.key && !judgeValue(q.answer)) {
        errors.push(at + '：判断题的答案认不出来（写 对/错、正确/错误、√/× 都行）');
        return;
      }
      const ans = answerOf(q);
      if (!ans.length) { errors.push(at + '：没有答案'); return; }
      if (type === TYPES.single.key && ans.length > 1) {
        errors.push(at + '：单选题给了 ' + ans.length + ' 个答案');
      }
      if (type === TYPES.multiple.key && ans.length < 2) {
        warnings.push(at + '：多选题只给了 1 个答案');
      }
      if (type === TYPES.single.key || type === TYPES.multiple.key) {
        const keys = opts.map((o) => String(o && o.key || '').toUpperCase()).filter(Boolean);
        ans.forEach((k) => {
          if (keys.length && keys.indexOf(k) < 0) errors.push(at + '：答案「' + k + '」不在选项里');
        });
      }
      if (type === TYPES.judge.key && judgeValue(q.answer) == null) {
        errors.push(at + '：判断题的答案认不出来（写 对/错、正确/错误、√/× 都行）');
      }
      if (type === TYPES.blank.key && ans.join('').trim() === '') {
        errors.push(at + '：填空题的答案只有空白');
      }
      if (q.score !== undefined && q.score !== null && q.score !== '') {
        const sc = Number(q.score);
        if (!isFinite(sc) || sc <= 0) warnings.push(at + '：分值「' + q.score + '」不是正数，结算时按 1 分算');
      }
    });
    return {
      ok: errors.length === 0,
      errors, warnings,
      stats: {
        total: qs.length,
        types: countTypes(qs),
        diffs: diffCounts(qs),
        tagged: qs.filter((q) => q && Array.isArray(q.tags) && q.tags.length).length,
        chapters: new Set(qs.map((q) => q && q.chapter).filter(Boolean)).size
      }
    };
  }

  /* 把一组题按知识点归堆（没打标的单独计数），给「错题本 → 按知识点刷」用 */
  function tagPool(questions, ids) {
    const want = Array.isArray(ids) && ids.length ? new Set(ids) : null;
    const map = new Map();
    let untagged = 0;
    (questions || []).forEach((q) => {
      if (!q || (want && !want.has(q.id))) return;
      const tags = Array.isArray(q.tags) ? q.tags.filter(Boolean) : [];
      if (!tags.length) { untagged++; return; }
      tags.forEach((t) => {
        const cur = map.get(t) || { tag: t, n: 0, ids: [] };
        cur.n++;
        if (q.id) cur.ids.push(q.id);
        map.set(t, cur);
      });
    });
    const list = Array.from(map.values()).sort((a, b) => (b.n - a.n) || String(a.tag).localeCompare(String(b.tag)));
    return { list, untagged };
  }

  /* 已下线的旧内置题库名（主干）→ 现在的内置题库 id；「人工智能导论」换成了 700 题的「人工智能与大数据 十讲作业」 */
  const OBSOLETE_BUILTIN_NAMES = { '人工智能导论': 'ai' };
  /* 示例题库早已下线，留个前缀把本机残留认出来 */
  const DEMO_BANK_PREFIX = '示例题库';

  /* 题库名主干：去掉「期末/期中/复习/作业/练习/模拟/考试/题库/真题/试卷」这些尾巴（与 app.js 的 nameStem 同口径） */
  function nameStem(s) {
    let t = normLoose(s), last = '';
    while (t && t !== last) {
      last = t;
      t = t.replace(/(期末|期中|复习|作业|练习|模拟|考试|题库|真题|试卷)+$/, '');
    }
    return t;
  }

  /* 本机题库里「早就该退休」的旧版（只判定，不改传入数组）。判据任一：
   *   a. 名字以「示例题库」开头 —— 示例题库已下线；
   *   b. 名字主干命中 OBSOLETE_BUILTIN_NAMES —— 旧内置题库已下线，且题数不多于替代它的内置题库；
   *   c. 90% 以上题目（按 id 或 stemKey）能在一份「题数更多且名字不同」的内置题库里找到，且至少命中 5 题 —— 旧版内置的裁剪残留。
   *      （题数相等 / 名字相同不算：首页点「开始练习」载入的就是内置题库的完整副本，不能把它当旧版删掉。）
   * 返回 [{ id, name, n, into: 对应的内置题库名（示例题库为空串）, why }]。 */
  function legacyBanks(banks, builtin) {
    const all = builtin && typeof builtin === 'object' ? builtin : {};
    const bis = Object.keys(all).map((id) => {
      const qs = (all[id] && all[id].questions) || [];
      const ids = new Set();
      const stems = new Set();
      qs.forEach((q) => { if (q && q.id) ids.add(q.id); const k = stemKey(q); if (k) stems.add(k); });
      return { id, name: (all[id] && all[id].name) || id, n: qs.length, ids, stems };
    });
    const out = [];
    (banks || []).forEach((b) => {
      if (!b) return;
      const name = str(b.name);
      const qs = Array.isArray(b.questions) ? b.questions : [];
      const n = qs.length;
      const stem = nameStem(name);
      if (stem.indexOf(DEMO_BANK_PREFIX) === 0) { out.push({ id: b.id, name, n, into: '', why: '示例题库已下线' }); return; }
      const retiredId = OBSOLETE_BUILTIN_NAMES[stem];
      if (retiredId && all[retiredId] && n <= ((all[retiredId].questions) || []).length) {
        out.push({ id: b.id, name, n, into: all[retiredId].name || retiredId, why: '旧版内置题库已下线' });
        return;
      }
      if (!n) return;
      let hit = null;
      bis.forEach((bi) => {
        if (hit || n >= bi.n) return;
        if (normLoose(name) === normLoose(bi.name)) return;
        let same = 0;
        qs.forEach((q) => { if ((q && q.id && bi.ids.has(q.id)) || bi.stems.has(stemKey(q))) same++; });
        if (same >= 5 && same / n >= 0.9) hit = bi;
      });
      if (hit) out.push({ id: b.id, name, n, into: hit.name, why: '题目与内置题库重复' });
    });
    return out;
  }

  return {
    SCHEMA, TYPES, TYPE_ORDER, DIFFS, DIFF_KEYS, toDiff, diffLabel,
    validateBank, tagPool, legacyBanks,
    str, norm, normLoose, toNumber, judgeValue, splitKeys, keysToLetters,
    answerOf, maxScore, partialOf, grade,
    shuffle, pickQuestions, filterQuestions, clampCounts, hashSeed, rndOf, randomSeed, buildIndex,
    stemKey, questionKey, dedupeByStem, allocate,
    uid, normalizeQuestion, normalizeBank, countTypes, diffCounts, mergeBank, updateBank,
    summarize, fmtDuration, fmtClock, EVAL_GRADES, EVAL_PRESETS, EVAL_COLORS, resolveGrades,
    evalGrade, evalStats, questionText, shareText,
    dedupeReport, parseCSV, trendPoints, wrongList, recordWrong, qrMatrix,
    parseText, parseJSONLoose, bankFromJSON, toPlain,
    texHtml, mixHtml, stripTex
  };
});
