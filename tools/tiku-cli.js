#!/usr/bin/env node
/* 刷题宝典 · 命令行工具（零依赖，只用 Node 自带 zlib）
 *
 *   node tools/tiku-cli.js review <讲义.md> [输出.docx]    讲义 Markdown → Word
 *   node tools/tiku-cli.js bank   <题库.json> [输出.docx]  题库 → 试卷式 Word（题目+答案+解析）
 *   node tools/tiku-cli.js docx2bank <输入.docx> <输出.json> [题库名]
 *                                                          Word（或任何 docx 讲稿）→ 题库 JSON
 *   node tools/tiku-cli.js check                           检查 banks/ 下所有 JSON
 *   node tools/tiku-cli.js all                             批量：所有讲义出 docx、所有题库出 docx 与校验
 *
 * 讲义 Markdown 的迷你标记（gen 与 app 的显示共用同一套约定）：
 *   # / ## / ###      标题
 *   -  / 1.           列表（含缩进）
 *   | a | b |         表格（第二行是 | --- | --- |）
 *   > 引用            灰底提示
 *   $$...$$           居中公式
 *   **加粗**  ==红字==  ~~橙字~~
 *   【重点】蓝  【易错】橙  【易混】红  【记忆】紫  【答题模板】绿  【例题】蓝  【解】黑  【答案】绿
 *   $...$             行内公式（会转成 Unicode 近似写法）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const CORE = path.join(ROOT, 'app', 'assets', 'bank-core.js');
const ZIP = path.join(ROOT, 'app', 'assets', 'zip.js');

/* ---------------- 载入浏览器侧的库 ---------------- */
function loadLib(file) {
  globalThis.window = globalThis;      // zip.js 找 window
  globalThis.self = globalThis;
  require(file);
}
loadLib(ZIP);
const C = require(CORE);

/* ---------------- LaTeX → Unicode 近似 ----------------
 * 目标不是排版引擎，而是「Word 里能看懂」。只覆盖复习资料常用的那一小撮。
 */
const SYMBOL = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', epsilon: 'ε', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', Theta: 'Θ', kappa: 'κ', lambda: 'λ', Lambda: 'Λ', mu: 'μ',
  nu: 'ν', xi: 'ξ', pi: 'π', Pi: 'Π', rho: 'ρ', sigma: 'σ', Sigma: 'Σ', tau: 'τ', phi: 'φ',
  varphi: 'φ', Phi: 'Φ', chi: 'χ', psi: 'ψ', omega: 'ω', Omega: 'Ω',
  to: '→', rightarrow: '→', Rightarrow: '⇒', leftarrow: '←', Leftrightarrow: '⇔',
  infty: '∞', cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓',
  leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈', equiv: '≡',
  left: '', right: '', bigl: '', bigr: '', Bigl: '', Bigr: '', big: '', Big: '',
  rightleftharpoons: '⇌', leftharpoons: '⇌', longrightarrow: '⟶', longleftarrow: '⟵',
  leftrightarrows: '⇄', rightleftarrows: '⇄', nearrow: '↗', searrow: '↘',
  propto: '∝', sim: '∼', simeq: '≃', mapsto: '↦', leftrightarrow: '↔', ast: '∗',
  varnothing: '∅', angle: '∠', perp: '⊥', parallel: '∥', sum: '∑', prod: '∏', int: '∫',
  square: '□', downarrow: '↓', uparrow: '↑', circlearrowleft: '↺', checkmark: '✓',
  oint: '∮', partial: '∂', nabla: '∇', sqrt: '√', in: '∈', notin: '∉', subset: '⊂',
  cup: '∪', cap: '∩', emptyset: '∅', forall: '∀', exists: '∃', therefore: '∴',
  because: '∵', degree: '°', circ: '°', prime: '′', ldots: '…', cdots: '⋯',
  quad: ' ', qquad: '  ', ',': ' ', ';': ' ', ':': ' ', '!': '', ' ': ' '
};
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹',
  n: 'ⁿ', i: 'ⁱ', '-': '⁻', '+': '⁺', '(': '⁽', ')': '⁾', a: 'ᵃ', b: 'ᵇ', c: 'ᶜ', x: 'ˣ', y: 'ʸ' };
const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉',
  n: 'ₙ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', x: 'ₓ', m: 'ₘ', r: 'ᵣ', s: 'ₛ', t: 'ₜ', a: 'ₐ', e: 'ₑ' };
const FUNCS = ['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arg', 'dim', 'ker', 'arcsin', 'arccos', 'arctan',
  'ln', 'log', 'lg', 'exp', 'lim', 'max', 'min', 'sup', 'inf', 'det', 'gcd'];

function matchBrace(s, i) {           // s[i] === '{'，返回配对 '}' 的位置
  let d = 0;
  for (let k = i; k < s.length; k++) {
    if (s[k] === '{') d++;
    else if (s[k] === '}') { d--; if (!d) return k; }
  }
  return -1;
}

function latexToText(src) {
  let s = String(src == null ? '' : src);
  /* 先把 \mathrm{} \text{} 这类字体命令剥掉，好让 _r ^\theta 变成 _r ^θ */
  for (let g = 0; g < 5; g++) {
    const before = s;
    s = s.replace(/\\(?:math(?:rm|bf|it|sf|cal)|text|mathrm|operatorname)\s*\{([^{}]*)\}/g, '$1');
    if (s === before) break;
  }
  /* 两轮：先 \frac 与 \sqrt（含嵌套），再把剩下的符号换掉 */
  for (let guard = 0; guard < 6; guard++) {
    const i = s.search(/\\[dt]?frac\s*\{/);
    if (i < 0) break;
    const b1 = s.indexOf('{', i);
    const e1 = matchBrace(s, b1);
    if (e1 < 0) break;
    const b2 = s.indexOf('{', e1);
    if (b2 < 0) break;
    const e2 = matchBrace(s, b2);
    if (e2 < 0) break;
    const num = latexToText(s.slice(b1 + 1, e1));
    const den = latexToText(s.slice(b2 + 1, e2));
    const started = /\\dfrac|\\tfrac/.test(s.slice(i, i + 7));
    const plain = started || (num.length <= 2 && den.length <= 2 && /^[\w.]+$/.test(num + den));
    const wrap = (x) => (/[\s+\-−]/.test(x) || x.length > 3 ? '(' + x + ')' : x);
    const repl = plain ? num + '/' + den : wrap(num) + '/' + wrap(den);
    s = s.slice(0, i) + repl + s.slice(e2 + 1);
  }
  for (let guard = 0; guard < 6; guard++) {
    const i = s.indexOf('\\sqrt');
    if (i < 0) break;
    let j = i + 5;
    let deg = '';
    if (s[j] === '[') { const k = s.indexOf(']', j); if (k > 0) { deg = s.slice(j + 1, k); j = k + 1; } }
    while (s[j] === ' ') j++;
    if (s[j] !== '{') { s = s.slice(0, i) + '√' + s.slice(j); continue; }
    const e = matchBrace(s, j);
    if (e < 0) break;
    const inner = latexToText(s.slice(j + 1, e));
    const supDeg = deg ? toScript(deg, SUP) : '';
    const body = /[\s+\-]/.test(inner) ? '√(' + inner + ')' : '√' + inner;
    s = s.slice(0, i) + (supDeg ? supDeg + body : body) + s.slice(e + 1);
  }
  /* \xrightarrow{...} / \xleftarrow{...}：标签丢掉，只留箭头 */
  for (let g = 0; g < 4; g++) {
    const m = s.match(/\\x(?:right|left)arrow\s*\{[^{}]*\}/);
    if (!m) break;
    s = s.replace(m[0], m[0].indexOf('left') > 0 ? '←' : '→');
  }
  /* 上标 / 下标 */
  /* 上标转不了就用 ^1.31；下标转不了用 (x→0)——lim_(x→0) 直接写成 lim(x→0) 更好读 */
  s = s.replace(/\^\{([^{}]*)\}/g, (m, g) => toScript(g, SUP, '^' + g));
  s = s.replace(/\^(\w|[-+])/g, (m, g) => toScript(g, SUP, m));
  s = s.replace(/_\{([^{}]*)\}/g, (m, g) => (toScript(g, SUB, null) === String(g) ? '(' + g + ')' : toScript(g, SUB, m)));
  s = s.replace(/_(\w|[-+])/g, (m, g) => toScript(g, SUB, m));
  /* 命令与符号 */
  s = s.replace(/\\([a-zA-Z]+)/g, (m, name) => {
    if (SYMBOL[name] !== undefined) return SYMBOL[name];
    if (FUNCS.indexOf(name) >= 0) return name;
    if (name === 'text' || name === 'mathrm' || name === 'mathbf' || name === 'operatorname') return '';
    return name;
  });
  s = s.replace(/\\[,;:! ]/g, ' ');
  s = s.replace(/[{}]/g, '');
  s = s.replace(/\\/g, '');
  /* 剥掉没配成上下标的 ^ 与 _，免得印出 Δ_rH_m^θ */
  s = s.replace(/[\^_]/g, '');
  return s.replace(/\s{2,}/g, ' ').trim();
}

function toScript(text, map, fallback) {
  const out = Array.from(String(text)).map((ch) => (map[ch] !== undefined ? map[ch] : null));
  if (out.some((x) => x === null)) return fallback != null ? fallback : text;
  return out.join('');
}

/* LaTeX → runs（真上下标，Word 里 K_sp、x^{2}、A^{n+} 都对）
 * 返回 [{t, sup, sub, up}]：up=true = 正体（数字、单位、函数名），否则按变量排斜体
 */
function texSegs(src) {
  const s = String(src == null ? '' : src);
  let i = 0;
  const out = [];
  const push = (t, f) => {
    if (t === '' || t == null) return;
    const last = out[out.length - 1];
    if (last && !!last.sup === !!(f && f.sup) && !!last.sub === !!(f && f.sub) && !!last.up === !!(f && f.up)) {
      last.t += t;
    } else {
      out.push({ t: String(t), sup: !!(f && f.sup), sub: !!(f && f.sub), up: !!(f && f.up) });
    }
  };
  const readGroup = () => {
    while (s[i] === ' ') i++;
    if (s[i] === '{') {
      const e = matchBrace(s, i);
      if (e < 0) { const rest = s.slice(i + 1); i = s.length; return rest; }
      const body = s.slice(i + 1, e);
      i = e + 1;
      return body;
    }
    if (s[i] === '\\') {                    // 单字符命令：^\theta、_\varphi 要把命令名整个读进来
      const st = i;
      i++;
      if (/[a-zA-Z]/.test(s[i] || '')) { while (i < s.length && /[a-zA-Z]/.test(s[i])) i++; }
      else i++;
      return s.slice(st, i);
    }
    const ch = s[i] == null ? '' : s[i];
    i++;
    return ch;
  };
  while (i < s.length) {
    const ch = s[i];
    if (ch === '\\') {
      i++;
      const nx = s[i];
      if (nx === '\\' || nx === ',' || nx === ' ' || nx === ';' || nx === ':') { i++; push(' '); continue; }
      if (nx === '!' || nx === '&' || nx === '%' || nx === '$' || nx === '#' || nx === '_') { i++; push(nx); continue; }
      if (nx === '{' || nx === '}') { i++; push(nx); continue; }
      let name = '';
      if (/[a-zA-Z]/.test(s[i] || '')) {
        const st = i;
        while (i < s.length && /[a-zA-Z]/.test(s[i])) i++;
        name = s.slice(st, i);
      }
      if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
        const a = texSegs(readGroup());
        const b = texSegs(readGroup());
        const at = a.map((x) => x.t).join('');
        const bt = b.map((x) => x.t).join('');
        const simple = a.length === 1 && b.length === 1 && /^[\w.]{1,3}$/.test(at + bt);
        const maybeWrap = (segs) => {
          const t = segs.map((x) => x.t).join('');
          const need = /[\s+\-−/]/.test(t) || t.length > 6;
          if (!need) return segs;
          return [{ t: '(' }].concat(segs, [{ t: ')' }]);
        };
        (simple ? a : maybeWrap(a)).forEach((x) => push(x.t, x));
        push('/');
        (simple ? b : maybeWrap(b)).forEach((x) => push(x.t, x));
        continue;
      }
      if (name === 'sqrt') {
        while (s[i] === ' ') i++;
        let deg = '';
        if (s[i] === '[') {
          const k = s.indexOf(']', i);
          deg = s.slice(i + 1, k < 0 ? s.length : k);
          i = (k < 0 ? s.length : k + 1);
        }
        const body = texSegs(readGroup());
        if (deg) push(deg, { sup: true });
        push('√', { up: true });
        const t = body.map((x) => x.t).join('');
        if (body.length > 1 || /[\s+\-−·×/]/.test(t)) {
          push('(');
          body.forEach((x) => push(x.t, x));
          push(')');
        } else body.forEach((x) => push(x.t, x));
        continue;
      }
      if (name === 'mathrm' || name === 'text' || name === 'operatorname' || name === 'mathbf' || name === 'mathit') {
        const body = texSegs(readGroup());
        body.forEach((x) => push(x.t, { sup: x.sup, sub: x.sub, up: true }));
        continue;
      }
      if (name === 'bar' || name === 'overline' || name === 'underline') {
        const body = texSegs(readGroup());
        body.forEach((x) => push(x.t, x));
        push(name === 'underline' ? '\u0332' : '\u0304', { up: true });
        continue;
      }
      if (name === 'xrightarrow' || name === 'xleftarrow' || name === 'xlongequal' || name === 'overrightarrow' ||
          name === 'overleftarrow') {
        readGroup();
        push(name === 'xleftarrow' || name === 'overleftarrow' ? '←' : (name === 'xlongequal' ? '=' : '→'), { up: true });
        continue;
      }
      if (name === 'left' || name === 'right' || name === 'bigl' || name === 'bigr' || name === 'big' || name === 'Big' ||
          name === 'Bigl' || name === 'Bigr') {
        continue;
      }
      if (SYMBOL[name] !== undefined) { push(SYMBOL[name], { up: true }); continue; }
      if (FUNCS.indexOf(name) >= 0) {
        const last = out[out.length - 1];
        if (last && !/\s$/.test(last.t) && /[\w)⁾]$/.test(last.t)) push(' ');
        push(name, { up: true });
        continue;
      }
      push(name, { up: true });
      continue;
    }
    if (ch === '^' || ch === '_') {
      i++;
      const flag = ch === '^' ? { sup: true } : { sub: true };
      const body = texSegs(readGroup());
      body.forEach((x) => push(x.t, { sup: x.sup || flag.sup, sub: x.sub || flag.sub, up: x.up }));
      continue;
    }
    if (ch === '{' || ch === '}') {
      if (ch === '{') {
        const body = texSegs(readGroup());
        body.forEach((x) => push(x.t, x));
      } else i++;
      continue;
    }
    if (ch === ' ') { i++; push(' '); continue; }
    if (/[0-9]/.test(ch)) {
      let d = '';
      while (i < s.length && /[0-9.]/.test(s[i])) { d += s[i]; i++; }
      push(d, { up: true });
      continue;
    }
    if (/[A-Za-z]/.test(ch)) { i++; push(ch); continue; }
    i++;
    push(ch === '-' ? '−' : ch, { up: true });
  }
  return out;
}

function latexRuns(src, base) {
  base = base || {};
  const segs = texSegs(src);
  const runs = [];
  segs.forEach((x) => {
    const o = Object.assign({}, base);
    if (x.up) o.italic = false; else o.italic = true;
    if (x.sup) { o.sup = 1; o.italic = false; }
    if (x.sub) { o.sub = 1; o.italic = false; }
    const r = run(x.t, o);
    if (r) runs.push(r);
  });
  if (!runs.length) runs.push(run(' ', Object.assign({}, base, { italic: false })));
  return runs;
}


/* ---------------- LaTeX → OMML（Word 原生公式） ----------------
 * 目标：Word 里看到的是真正的分式、根式、上下标，而不是拆平的 a/b。
 * 覆盖复习资料用到的子集：runs / \frac / \sqrt[n]{} / ^{} _{} / \mathrm{} / 常用符号与函数名。
 * 认不出的命令一律降级成纯文本，绝不抛错（抛错回退到 latexRuns 的上标写法）。
 */
function texAst(src) {
  const s = String(src == null ? '' : src);
  let i = 0;
  const group = () => {
    while (s[i] === ' ') i++;
    if (s[i] === '{') {
      const e = matchBrace(s, i);
      const body = s.slice(i + 1, e < 0 ? s.length : e);
      i = e < 0 ? s.length : e + 1;
      return texAst(body);
    }
    if (s[i] === '\\') {
      const st = i;
      i++;
      if (/[a-zA-Z]/.test(s[i] || '')) { while (i < s.length && /[a-zA-Z]/.test(s[i])) i++; }
      else i++;
      return texAst(s.slice(st, i));
    }
    const ch = s[i] == null ? '' : s[i];
    i++;
    return ch ? [{ t: 'r', s: ch, up: true }] : [];
  };
  const out = [];
  const takeLast = () => (out.length ? [out.pop()] : []);
  while (i < s.length) {
    const ch = s[i];
    if (ch === ' ') { i++; out.push({ t: 'r', s: ' ', up: true }); continue; }
    if (ch === '^' || ch === '_') {
      i++;
      const arg = group();
      const base = out.length ? out[out.length - 1] : null;
      if (ch === '^') {
        if (base && base.t === 'sub') { out.pop(); out.push({ t: 'subsup', base: base.base, sub: base.sub, sup: arg }); }
        else out.push({ t: 'sup', base: takeLast(), sup: arg });
      } else {
        if (base && base.t === 'sup') { out.pop(); out.push({ t: 'subsup', base: base.base, sub: arg, sup: base.sup }); }
        else out.push({ t: 'sub', base: takeLast(), sub: arg });
      }
      continue;
    }
    if (ch === '{') {
      const e = matchBrace(s, i);
      const body = texAst(s.slice(i + 1, e < 0 ? s.length : e));
      i = e < 0 ? s.length : e + 1;
      out.push({ t: 'grp', body });
      continue;
    }
    if (ch === '}') { i++; continue; }
    if (ch === '\\') {
      i++;
      const nx = s[i];
      if (nx === '\\' || nx === ',' || nx === ';' || nx === ':' || nx === ' ') { i++; out.push({ t: 'r', s: ' ', up: true }); continue; }
      if (nx === '!' || nx === '&' || nx === '%' || nx === '#') { i++; continue; }
      if (nx === '{' || nx === '}') { i++; out.push({ t: 'r', s: nx, up: true }); continue; }
      let name = '';
      const st = i;
      if (/[a-zA-Z]/.test(s[i] || '')) { while (i < s.length && /[a-zA-Z]/.test(s[i])) i++; name = s.slice(st, i); }
      if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
        out.push({ t: 'frac', num: group(), den: group() });
        continue;
      }
      if (name === 'sqrt') {
        while (s[i] === ' ') i++;
        let deg = null;
        if (s[i] === '[') {
          const k = s.indexOf(']', i);
          deg = texAst(s.slice(i + 1, k < 0 ? s.length : k));
          i = k < 0 ? s.length : k + 1;
        }
        out.push({ t: 'rad', deg: deg, body: group() });
        continue;
      }
      if (name === 'mathrm' || name === 'text' || name === 'operatorname' || name === 'mathbf' || name === 'mathit') {
        const body = group().map((x) => (x.t === 'r' ? { t: 'r', s: x.s, up: true } : x));
        out.push({ t: 'grp', body: body });
        continue;
      }
      if (name === 'left' || name === 'right' || name === 'bigl' || name === 'bigr' || name === 'big' ||
          name === 'Big' || name === 'Bigl' || name === 'Bigr' || name === 'mid') { continue; }
      if (name === 'xrightarrow' || name === 'xleftarrow' || name === 'xlongequal') {
        group();
        out.push({ t: 'r', s: name === 'xleftarrow' ? '←' : (name === 'xlongequal' ? '=' : '→'), up: true });
        continue;
      }
      if (name === 'bar' || name === 'overline') {
        out.push({ t: 'bar', body: group() });
        continue;
      }
      if (SYMBOL[name] !== undefined) { out.push({ t: 'r', s: SYMBOL[name], up: true }); continue; }
      if (FUNCS.indexOf(name) >= 0) { out.push({ t: 'fun', s: name }); continue; }
      out.push({ t: 'r', s: name, up: true });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let d = '';
      while (i < s.length && /[0-9.]/.test(s[i])) { d += s[i]; i++; }
      out.push({ t: 'r', s: d, up: true });
      continue;
    }
    i++;
    out.push({ t: 'r', s: ch === '-' ? '−' : ch, up: !/[a-zA-Z]/.test(ch) });
  }
  return out;
}

const M_FONT = '<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/>' +
  '<w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr>';

function mRun(text, up) {
  if (text == null || text === '') return '';
  const sty = '';   /* 正体标记会让部分渲染器（LibreOffice）插占位符 ¿，统一不加 */
  return '<m:r>' + sty + M_FONT + '<m:t xml:space="preserve">' + xmlEsc(text) + '</m:t></m:r>';
}

function ommlNodes(nodes, opts) {
  opts = opts || {};
  const body = nodes.map((n) => ommlNode(n)).join('');
  return body || mRun(' ', true);
}

function ommlNode(n) {
  if (!n) return '';
  switch (n.t) {
    case 'r': return mRun(n.s, n.up);
    case 'fun': return mRun(n.s, true);
    case 'grp': return ommlNodes(n.body || []);
    case 'frac':
      return '<m:f><m:fPr><m:ctrlPr>' + M_FONT + '</m:ctrlPr></m:fPr><m:num>' +
        ommlNodes(n.num || []) + '</m:num><m:den>' + ommlNodes(n.den || []) + '</m:den></m:f>';
    case 'rad':
      return '<m:rad>' + (n.deg
        ? '<m:radPr/><m:deg>' + ommlNodes(n.deg) + '</m:deg>'
        : '<m:radPr><m:degHide m:val="1"/><m:ctrlPr>' + M_FONT + '</m:ctrlPr></m:radPr><m:deg/>') +
        '<m:e>' + ommlNodes(n.body || []) + '</m:e></m:rad>';
    case 'sup':
      return '<m:sSup><m:sSupPr><m:ctrlPr>' + M_FONT + '</m:ctrlPr></m:sSupPr><m:e>' +
        ommlNodes(n.base || []) + '</m:e><m:sup>' + ommlNodes(n.sup || []) + '</m:sup></m:sSup>';
    case 'sub':
      return '<m:sSub><m:sSubPr><m:ctrlPr>' + M_FONT + '</m:ctrlPr></m:sSubPr><m:e>' +
        ommlNodes(n.base || []) + '</m:e><m:sub>' + ommlNodes(n.sub || []) + '</m:sub></m:sSub>';
    case 'subsup':
      return '<m:sSubSup><m:sSubSupPr><m:ctrlPr>' + M_FONT + '</m:ctrlPr></m:sSubSupPr><m:e>' +
        ommlNodes(n.base || []) + '</m:e><m:sub>' + ommlNodes(n.sub || []) + '</m:sub><m:sup>' +
        ommlNodes(n.sup || []) + '</m:sup></m:sSubSup>';
    case 'bar':
      return '<m:bar><m:barPr><m:pos m:val="top"/><m:ctrlPr>' + M_FONT +
        '</m:ctrlPr></m:barPr><m:e>' + ommlNodes(n.body || []) + '</m:e></m:bar>';
    default: return '';
  }
}

/* 行内公式：$…$ → <m:oMath>；失败就退回 Unicode 上标写法 */
function ommlInline(src) {
  try {
    /* 公式以运算符开头时（$=M/(c+v)$），Word 正常、LibreOffice/WPS 会把首字符 '=' 画成缺字形：
       统一在前面垫一个空格（公式里不可见），渲染器就不会把 '=' 当成单独一个 italic run 处理 */
    const lead = /^\s*[=<>+\-×÷]/.test(String(src)) ? ' ' : '';
    const xml = '<m:oMath>' + ommlNodes(texAst(lead + src)) + '</m:oMath>';
    return xml;
  } catch (e) {
    return null;
  }
}

/* 居中公式：$$…$$ → 单独的 oMathPara 段落 */
function ommlPara(src, spacing) {
  const inner = ommlInline(src);
  if (!inner) return null;
  return '<w:p><w:pPr><w:spacing w:before="' + spacing.before + '" w:after="' + spacing.after +
    '" w:line="' + spacing.line + '" w:lineRule="auto"/><w:jc w:val="center"/></w:pPr>' +
    '<m:oMathPara><m:oMathParaPr><m:jc m:val="center"/></m:oMathParaPr>' + inner + '</m:oMathPara></w:p>';
}

/* ---------------- 迷你 OOXML 写入 ---------------- */
const xmlEsc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
/* 控制字符（含 0x0B 等）会让 Word 报文件损坏，统一清掉 */
const clean = (s) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

const CJK = '宋体';
const CJK_HEAD = '微软雅黑';
const LATIN = 'Times New Roman';

function rPr(o) {
  o = o || {};
  const f = o.font || LATIN;
  const ea = o.ea || CJK;
  const p = ['<w:rFonts w:ascii="' + f + '" w:hAnsi="' + f + '" w:eastAsia="' + ea + '" w:cs="' + f + '"/>'];
  if (o.bold) p.push('<w:b/><w:bCs/>');
  if (o.italic) p.push('<w:i/>');
  if (o.color) p.push('<w:color w:val="' + o.color + '"/>');
  if (o.size) p.push('<w:sz w:val="' + Math.round(o.size * 2) + '"/><w:szCs w:val="' + Math.round(o.size * 2) + '"/>');
  if (o.underline) p.push('<w:u w:val="single"/>');
  if (o.shade) p.push('<w:shd w:val="clear" w:color="auto" w:fill="' + o.shade + '"/>');
  // 真上下标：K_sp、x^{2}、^{n+} 不用再退化成 Unicode 小字
  if (o.sup) p.push('<w:vertAlign w:val="superscript"/>');
  else if (o.sub) p.push('<w:vertAlign w:val="subscript"/>');
  return '<w:rPr>' + p.join('') + '</w:rPr>';
}

function run(text, o) {
  const t = clean(text);
  if (!t) return '';
  const space = /^\s|\s$/.test(t) ? ' xml:space="preserve"' : '';
  return '<w:r>' + rPr(o) + '<w:t' + space + '>' + xmlEsc(t) + '</w:t></w:r>';
}

function para(runs, o) {
  o = o || {};
  const p = [];
  if (o.align) p.push('<w:jc w:val="' + o.align + '"/>');
  if (o.indent) p.push('<w:ind w:left="' + o.indent + '" w:firstLine="' + (o.firstLine || 0) + '"/>');
  else if (o.firstLine) p.push('<w:ind w:firstLine="' + o.firstLine + '"/>');
  if (o.spacing) p.push('<w:spacing w:before="' + (o.spacing.before || 0) + '" w:after="' + (o.spacing.after || 0) + '" w:line="' + (o.spacing.line || 300) + '" w:lineRule="auto"/>');
  if (o.fill) p.push('<w:shd w:val="clear" w:color="auto" w:fill="' + o.fill + '"/>');
  p.push('<w:rPr><w:rFonts w:ascii="' + LATIN + '" w:hAnsi="' + LATIN + '" w:eastAsia="' + CJK + '"/></w:rPr>');
  const body = Array.isArray(runs) ? runs.join('') : String(runs || '');
  return '<w:p><w:pPr>' + p.join('') + '</w:pPr>' + body + '</w:p>';
}

/* 按 | 切单元格，但 $…$ 里的 | （如 $\ln|x|$）不算分隔符 */
function splitCells(row) {
  const s = String(row).trim().replace(/^\|/, '');
  const cells = [];
  let cur = '';
  let inMath = false;
  for (let k = 0; k < s.length; k++) {
    const ch = s[k];
    if (ch === '$' && s[k - 1] !== '\\') inMath = !inMath;
    if (ch === '|' && !inMath) { cells.push(cur); cur = ''; continue; }
    cur += ch;
  }
  cells.push(cur);
  if (cells.length && cells[cells.length - 1].trim() === '') cells.pop();
  return cells.map((c) => c.trim());
}

function table(rows) {
  const cols = Math.max.apply(null, rows.map((r) => r.length));
  const width = Math.floor(9200 / cols);
  const border = '<w:tblBorders>' +
    ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
      .map((k) => '<w:' + k + ' w:val="single" w:sz="4" w:space="0" w:color="C9CDD4"/>').join('') +
    '</w:tblBorders>';
  const out = ['<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>' + border +
    '<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="80" w:type="dxa"/>' +
    '<w:bottom w:w="40" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr>',
  '<w:tblGrid>' + Array.from({ length: cols }, () => '<w:gridCol w:w="' + width + '"/>').join('') + '</w:tblGrid>'];
  rows.forEach((cells, ri) => {
    out.push('<w:tr>');
    if (ri === 0) out.push('<w:trPr><w:tblHeader/></w:trPr>');
    for (let ci = 0; ci < cols; ci++) {
      const cell = cells[ci] == null ? '' : String(cells[ci]);
      const isHead = ri === 0;
      out.push('<w:tc><w:tcPr><w:tcW w:w="' + width + '" w:type="dxa"/>' +
        (isHead ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF2F8"/>' : '') +
        '<w:vAlign w:val="center"/></w:tcPr>' +
        para(inlineRuns(cell, isHead ? { bold: true } : {}), { spacing: { before: 20, after: 20, line: 260 } }) +
        '</w:tc>');
    }
    out.push('</w:tr>');
  });
  out.push('</w:tbl>');
  return out.join('');
}

/* 行内：**加粗** ==红== ~~橙~~ $公式$ `代码` */
function inlineRuns(text, base) {
  base = base || {};
  const src = String(text == null ? '' : text);
  const runs = [];
  const re = /(\*\*[^*]+\*\*|==[^=]+==|~~[^~]+~~|\$[^$]+\$|`[^`]+`)/g;
  let last = 0;
  let m;
  const push = (t, o) => { if (t) runs.push(run(t, Object.assign({}, base, o || {}))); };
  while ((m = re.exec(src))) {
    push(src.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('**')) push(tok.slice(2, -2), { bold: true });
    else if (tok.startsWith('==')) push(tok.slice(2, -2), { bold: true, color: 'C00000' });
    else if (tok.startsWith('~~')) push(tok.slice(2, -2), { bold: true, color: 'B25A00' });
    else if (tok.startsWith('`')) push(tok.slice(1, -1), { font: 'Consolas', size: (base.size || 10.5) - 1, color: '444444' });
    else {
      /* 行内公式走 Word 原生公式（真分式/上下标），认不出再用 Unicode 写法；
         \lim_{...} 在部分渲染器里会出占位符，改写文本 lim(...) 更稳 */
      const inner = tok.slice(1, -1);
      const om = /\\lim\b/.test(inner) ? null : ommlInline(inner);
      if (om) runs.push(om);
      else runs.push.apply(runs, latexRuns(inner, { font: 'Cambria Math', color: '1F57C3' }));
    }
    last = m.index + tok.length;
  }
  push(src.slice(last));
  if (!runs.length) runs.push(run(' ', base));
  return runs;
}

/* 段首标记 → 颜色 */
const MARKS = [
  ['【重点】', '1F57C3'], ['【易错】', 'B25A00'], ['【易混】', 'C00000'],
  ['【记忆】', '6A3FBF'], ['【答题模板】', '14803C'], ['【例题】', '1F57C3'],
  ['【答案】', '14803C'], ['【解】', '1B1F24']
];

function markedRuns(line) {
  for (const [tag, color] of MARKS) {
    if (line.startsWith(tag)) {
      const runs = [run(tag, { bold: true, color, ea: CJK_HEAD })];
      return runs.concat(inlineRuns(line.slice(tag.length).trim(), { color: tag === '【解】' ? '1B1F24' : undefined }));
    }
  }
  if (line.indexOf('【') === 0 || line.indexOf('【') > 0) {
    /* 段中出现标记也上色 */
    const runs = [];
    const re = /【(重点|易错|易混|记忆|答题模板|例题|答案|解)】/g;
    let last = 0, m;
    while ((m = re.exec(line))) {
      runs.push.apply(runs, inlineRuns(line.slice(last, m.index)));
      const color = (MARKS.filter((x) => x[0] === '【' + m[1] + '】')[0] || [, '1B1F24'])[1];
      runs.push(run(m[0], { bold: true, color, ea: CJK_HEAD }));
      last = m.index + m[0].length;
    }
    runs.push.apply(runs, inlineRuns(line.slice(last)));
    return runs;
  }
  return inlineRuns(line);
}

/* ---------------- Markdown → blocks ---------------- */
function mdToBlocks(md, opts) {
  opts = opts || {};
  const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) { i++; continue; }

    if (/^```/.test(line.trim())) {                 // 代码块原样保留
      i++;
      const buf = [];
      while (i < lines.length && !/^```/.test(lines[i].trim())) { buf.push(lines[i]); i++; }
      i++;
      buf.forEach((t) => out.push(para([run(t || ' ', { font: 'Consolas', size: 9.5 })],
        { indent: 240, fill: 'F5F6F8', spacing: { before: 0, after: 0, line: 240 } })));
      continue;
    }

    if (/^\$\$/.test(line.trim())) {                 // 居中公式
      let body = line.trim().replace(/^\$\$/, '').replace(/\$\$$/, '').trim();
      if (!body) {
        i++;
        const buf = [];
        while (i < lines.length && !/\$\$/.test(lines[i])) { buf.push(lines[i]); i++; }
        body = buf.join(' ');
        i++;
      } else {
        i++;                                          // 单行 $$…$$ 也要前进，否则原地打转
      }
      const omBlk = ommlPara(body, { before: 60, after: 60, line: 280 });
      if (omBlk) out.push(omBlk);
      else out.push(para(latexRuns(body, { font: 'Cambria Math', size: 12, color: '1F57C3' }),
        { align: 'center', spacing: { before: 60, after: 60, line: 280 } }));
      continue;
    }

    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const lv = h[1].length;
      const size = lv === 1 ? 19 : lv === 2 ? 15 : lv === 3 ? 12.5 : 11.5;
      const color = lv === 1 ? '1B1F24' : lv === 2 ? '1F57C3' : lv === 3 ? '1B1F24' : '444A54';
      out.push(para(inlineRuns(h[2], { bold: true, size, color, ea: CJK_HEAD }),
        { spacing: { before: lv <= 2 ? 240 : 140, after: 60, line: 300 } }));
      i++;
      continue;
    }

    if (/^\|/.test(line)) {                          // 表格
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) {
        const cells = splitCells(lines[i]);
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c) || c === '')) rows.push(cells);
        i++;
      }
      if (rows.length) out.push(table(rows));
      out.push(para('', { spacing: { before: 0, after: 60, line: 160 } }));
      continue;
    }

    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {          // 列表
      const m = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
      const depth = Math.floor(m[1].length / 2);
      const ordered = /\d/.test(m[2]);
      out.push(para([run(ordered ? m[2] + ' ' : '· ', { bold: ordered, color: '1F57C3' })]
        .concat(markedRuns(m[3])), { indent: 300 + depth * 260, spacing: { before: 20, after: 20, line: 300 } }));
      i++;
      continue;
    }

    if (/^>\s?/.test(line)) {                          // 引用
      out.push(para(inlineRuns(line.replace(/^>\s?/, ''), { color: '444A54' }),
        { indent: 240, fill: 'F5F6F8', spacing: { before: 40, after: 40, line: 280 } }));
      i++;
      continue;
    }

    if (/^---+$/.test(line.trim())) {                  // 分隔线
      out.push(para([run('──────────────────────────────', { color: 'C9CDD4' })],
        { align: 'center', spacing: { before: 60, after: 60, line: 240 } }));
      i++;
      continue;
    }

    /* 行内公式里有分式/根式/积分时把行距放大，否则上下两行会叠在一起 */
    const tall = /\\(?:[dt]?frac|sqrt|int|oint|sum|lim)\b/.test(line);
    out.push(para(markedRuns(line), {
      firstLine: opts.firstLine === false ? 0 : 420,
      spacing: { before: 30, after: 30, line: tall ? 340 : 320 }
    }));
    i++;
  }
  return out;
}

/* ---------------- docx 组装 ---------------- */
function buildDocx(blocks, meta) {
  meta = meta || {};
  const header = meta.header
    ? '<w:p><w:pPr><w:jc w:val="right"/></w:pPr>' + run(meta.header, { size: 9, color: '8B95A3' }) + '</w:p>'
    : '';
  /* 页脚：左边一句说明，右边「第 N 页」——页码用 PAGE 域，Word 打开自动算 */
  const pageField = '<w:r><w:rPr><w:sz w:val="18"/><w:color w:val="8B95A3"/></w:rPr>' +
    '<w:fldChar w:fldCharType="begin"/></w:r>' +
    '<w:r><w:rPr><w:sz w:val="18"/><w:color w:val="8B95A3"/></w:rPr>' +
    '<w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>' +
    '<w:r><w:rPr><w:sz w:val="18"/><w:color w:val="8B95A3"/></w:rPr>' +
    '<w:fldChar w:fldCharType="separate"/></w:r>' +
    '<w:r><w:rPr><w:sz w:val="18"/><w:color w:val="8B95A3"/></w:rPr><w:t>1</w:t></w:r>' +
    '<w:r><w:rPr><w:sz w:val="18"/><w:color w:val="8B95A3"/></w:rPr>' +
    '<w:fldChar w:fldCharType="end"/></w:r>';
  const footer = '<w:p><w:pPr><w:tabs><w:tab w:val="right" w:pos="9070"/></w:tabs></w:pPr>' +
    run(meta.footer || '', { size: 9, color: '8B95A3' }) +
    '<w:r><w:tab/></w:r>' + run('第 ', { size: 9, color: '8B95A3' }) + pageField +
    run(' 页', { size: 9, color: '8B95A3' }) + '</w:p>';

  const sectPr = '<w:sectPr>' +
    '<w:headerReference w:type="default" r:id="rIdH"/>' +
    '<w:footerReference w:type="default" r:id="rIdF"/>' +
    '<w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar w:top="1418" w:right="1418" w:bottom="1418" w:left="1418" w:header="720" w:footer="720" w:gutter="0"/>' +
    '<w:docGrid w:linePitch="312"/></w:sectPr>';

  const document = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">' +
    '<w:body>' + blocks.join('') + sectPr + '</w:body></w:document>';

  const ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' +
    '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '</Types>';

  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  const docRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rIdH" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>' +
    '<Relationship Id="rIdF" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>' +
    '<Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';

  const headerXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' + header + '</w:hdr>';
  const footerXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' + footer + '</w:ftr>';

  const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:docDefaults><w:rPrDefault><w:rPr>' +
    '<w:rFonts w:ascii="' + LATIN + '" w:hAnsi="' + LATIN + '" w:eastAsia="' + CJK + '" w:cs="' + LATIN + '"/>' +
    '<w:sz w:val="21"/><w:szCs w:val="21"/>' +
    '</w:rPr></w:rPrDefault>' +
    '<w:pPrDefault><w:pPr><w:spacing w:line="320" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
    '</w:styles>';

  const enc = new TextEncoder();
  const files = [
    { name: '[Content_Types].xml', data: enc.encode(ct) },
    { name: '_rels/.rels', data: enc.encode(rels) },
    { name: 'word/document.xml', data: enc.encode(document) },
    { name: 'word/_rels/document.xml.rels', data: enc.encode(docRels) },
    { name: 'word/header1.xml', data: enc.encode(headerXml) },
    { name: 'word/footer1.xml', data: enc.encode(footerXml) },
    { name: 'word/styles.xml', data: enc.encode(styles) }
  ];
  return globalThis.CXZ_ZIP.make(files);
}

/* ---------------- 题库 → 试卷式 blocks ---------------- */
function answerText(q) {
  if (q.type === 'judge') return q.answer === 'T' ? '正确（√）' : q.answer === 'F' ? '错误（×）' : '（缺）';
  if (q.type === 'single' || q.type === 'multiple') {
    const a = Array.isArray(q.answer) ? q.answer : C.splitKeys(q.answer);
    return a.length ? a.join('') : '（缺）';
  }
  if (q.type === 'blank') {
    const g = C.answerOf(q);
    return g.map((x, i) => '第' + (i + 1) + '空：' + x.join(' / ')).join('；') || '（缺）';
  }
  const a = Array.isArray(q.answer) ? q.answer : [q.answer];
  return a.filter(Boolean).join('；') || '（缺）';
}

function bankToBlocks(bank, opts) {
  opts = opts || {};
  const blocks = [];
  blocks.push(para([run(bank.name || '题库', { bold: true, size: 19, ea: CJK_HEAD })],
    { align: 'center', spacing: { before: 0, after: 80, line: 340 } }));
  const total = bank.questions.length;
  const counts = C.countTypes(bank.questions);
  const info = [bank.subject || '', '共 ' + total + ' 题',
    C.TYPE_ORDER.filter((k) => counts[k]).map((k) => C.TYPES[k].label.replace('题', '') + ' ' + counts[k]).join(' · ')]
    .filter(Boolean).join('　|　');
  blocks.push(para([run(info, { size: 9.5, color: '8B95A3' })],
    { align: 'center', spacing: { before: 0, after: 120, line: 260 } }));

  const onlyQ = opts.withoutAnswers;
  let part = 0;
  C.TYPE_ORDER.forEach((type) => {
    const list = bank.questions.filter((q) => q.type === type);
    if (!list.length) return;
    part++;
    blocks.push(para([run('第 ' + part + ' 部分　' + C.TYPES[type].label + '（共 ' + list.length + ' 题）',
      { bold: true, size: 13, color: '1F57C3', ea: CJK_HEAD })],
      { spacing: { before: 240, after: 100, line: 320 } }));
    list.forEach((q, i) => {
      blocks.push(para([run((i + 1) + '. ', { bold: true })].concat(markedRuns(q.stem || '')),
        { spacing: { before: 120, after: 40, line: 320 } }));
      if (q.latex && q.latex.length) {
        blocks.push(para([run('LaTeX：' + q.latex.join('　'), { size: 8.5, color: '8B95A3', font: 'Consolas' })],
          { indent: 240, spacing: { before: 0, after: 40, line: 260 } }));
      }
      (q.options || []).forEach((o) => {
        blocks.push(para([run(o.key + '. ', { bold: true })].concat(markedRuns(o.text || '')),
          { indent: 480, spacing: { before: 0, after: 0, line: 300 } }));
      });
      if (type === 'blank') {
        blocks.push(para([run('（　　　　　　）', { color: '8B95A3' })], { indent: 480, spacing: { before: 0, after: 0, line: 280 } }));
      }
      if (!onlyQ) {
        blocks.push(para([run('题型：' + C.TYPES[type].label, { size: 8.5, color: '8B95A3' })],
          { indent: 240, spacing: { before: 40, after: 0, line: 240 } }));
        blocks.push(para([run('答案：', { bold: true, color: '14803C' }), run(answerText(q), { color: '14803C' })],
          { indent: 240, spacing: { before: 40, after: 0, line: 300 } }));
        if (q.analysis) {
          blocks.push(para([run('解析：', { bold: true, color: '444A54' })].concat(inlineRuns(q.analysis, { color: '444A54' })),
            { indent: 240, spacing: { before: 0, after: 60, line: 300 } }));
        }
      }
    });
  });
  return blocks;
}

/* ---------------- docx → 纯文本 ---------------- */
function readZip(file) {
  const buf = fs.readFileSync(file);
  const files = new Map();
  /* 先扫本地文件头；Word 一般会在本地头里写对大小 */
  let p = 0;
  while (p + 30 <= buf.length && buf.readUInt32LE(p) === 0x04034b50) {
    const flag = buf.readUInt16LE(p + 6);
    const method = buf.readUInt16LE(p + 8);
    let compSize = buf.readUInt32LE(p + 18);
    const nameLen = buf.readUInt16LE(p + 26);
    const extraLen = buf.readUInt16LE(p + 28);
    const name = buf.slice(p + 30, p + 30 + nameLen).toString('utf8');
    const dataStart = p + 30 + nameLen + extraLen;
    if (!compSize || (flag & 0x08)) {                 // 大小写在 data descriptor 里 → 退到中央目录
      return readZipCentral(buf);
    }
    const raw = buf.slice(dataStart, dataStart + compSize);
    files.set(name, method === 0 ? raw : zlib.inflateRawSync(raw));
    p = dataStart + compSize;
    if (name === 'word/document.xml') break;
  }
  if (!files.has('word/document.xml')) return readZipCentral(buf);
  return files;
}

function readZipCentral(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 70000; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是 zip/docx（找不到中央目录）');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const cmtLen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    const lNameLen = buf.readUInt16LE(lho + 26);
    const lExtraLen = buf.readUInt16LE(lho + 28);
    const start = lho + 30 + lNameLen + lExtraLen;
    const raw = buf.slice(start, start + compSize);
    if (/^word\/(document|header\d*|footer\d*)\.xml$/.test(name)) {
      files.set(name, method === 0 ? raw : zlib.inflateRawSync(raw));
    }
    p += 46 + nameLen + extraLen + cmtLen;
  }
  return files;
}

function docxToText(file) {
  const files = readZip(file);
  const xml = files.get('word/document.xml');
  if (!xml) throw new Error('docx 里没有 word/document.xml');
  let s = xml.toString('utf8');
  s = s.replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>/g, '\n');
  s = s.replace(/<\/w:p>/g, '\n');
  s = s.replace(/<w:tc[ >]/g, '\u0001<w:tc ');          // 单元格之间用 \t
  s = s.replace(/<\/w:tc>/g, '\t');
  s = s.replace(/<[^>]+>/g, '');
  s = s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  s = s.replace(/\u0001/g, '').replace(/[ \t]+\t/g, '\t').replace(/\t{2,}/g, '\t');
  return s.replace(/\n{3,}/g, '\n\n').trim();
}

/* ---------------- 子命令 ---------------- */
function ensureDir(p) { fs.mkdirSync(path.dirname(p), { recursive: true }); }

function writeDocx(out, blocks, meta) {
  const bytes = buildDocx(blocks, meta);
  ensureDir(out);
  fs.writeFileSync(out, Buffer.from(bytes));
  return bytes.length;
}

function cmdReview(src, out) {
  const md = fs.readFileSync(src, 'utf8');
  const title = (md.match(/^#\s+(.+)$/m) || [, path.basename(src, '.md')])[1];
  out = out || path.join(path.dirname(src), path.basename(src, '.md') + '.docx');
  const blocks = mdToBlocks(md);
  const n = writeDocx(out, blocks, {
    header: title,
    footer: '刷题宝典 · 期末复习资料'
  });
  const chars = md.replace(/\s/g, '').length;
  console.log('OK  ' + out + '  ' + n + ' bytes  约 ' + chars + ' 字');
}

function cmdBank(src, out) {
  const bank = C.normalizeBank(C.parseJSONLoose(fs.readFileSync(src, 'utf8')), path.basename(src, '.json'));
  out = out || path.join(path.dirname(src), path.basename(src, '.json') + '.docx');
  const n = writeDocx(out, bankToBlocks(bank), {
    header: bank.name,
    footer: '刷题宝典 · 共 ' + bank.questions.length + ' 题'
  });
  console.log('OK  ' + out + '  ' + n + ' bytes  ' + bank.questions.length + ' 题');
}

function cmdDocx2Bank(src, out, name) {
  const text = docxToText(src);
  const parsed = C.parseText(text, name || path.basename(src, '.docx'));
  const bank = C.normalizeBank(parsed, name || path.basename(src, '.docx'));
  if (!bank.questions.length) throw new Error('没从这份 docx 里认出题目（需要有「1. 题干」「答案：A」这类行）');
  fs.writeFileSync(out, JSON.stringify(bank, null, 2), 'utf8');
  console.log('OK  ' + out + '  ' + bank.questions.length + ' 题');
  if (parsed.warnings && parsed.warnings.length) {
    console.log('提示：' + parsed.warnings.slice(0, 5).join(' / '));
  }
}

function cmdCheck() {
  const dir = path.join(ROOT, 'banks');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  let bad = 0;
  files.forEach((f) => {
    try {
      const raw = fs.readFileSync(path.join(dir, f), 'utf8');
      const bank = C.normalizeBank(C.parseJSONLoose(raw), f);
      /* 判据只有一份：app/assets/bank-core.js 的 validateBank（应用里「题库体检」用的也是它） */
      const r = C.validateBank(bank);
      const counts = r.stats.types;
      const dupStem = new Map();
      let dupN = 0;
      bank.questions.forEach((q) => {
        const k = String(q.stem || '').trim() + '|' + q.type;
        if (dupStem.has(k)) dupN++;
        dupStem.set(k, 1);
      });
      console.log((r.ok ? 'OK   ' : 'BAD  ') + f + '  ' + r.stats.total + ' 题  ' +
        C.TYPE_ORDER.filter((k) => counts[k]).map((k) => k + ':' + counts[k]).join(' ') +
        (dupN ? '  同题干 ' + dupN : '') +
        (r.errors.length ? '  错误 ' + r.errors.length : '') +
        (r.warnings.length ? '  提醒 ' + r.warnings.length : ''));
      r.errors.slice(0, 5).forEach((x) => console.log('       · ' + x));
      if (r.errors.length > 5) console.log('       · ……还有 ' + (r.errors.length - 5) + ' 条');
      if (!r.ok || dupN) bad++;
    } catch (e) {
      bad++;
      console.log('BAD  ' + f + '  ' + e.message);
    }
  });
  if (bad) { console.log('有 ' + bad + ' 份需要修'); process.exitCode = 1; }
  else console.log('全部 ' + files.length + ' 份通过');
}

function cmdAll() {
  const reviewDir = path.join(ROOT, 'docs', 'review');
  if (fs.existsSync(reviewDir)) {
    fs.readdirSync(reviewDir).filter((f) => f.endsWith('.md')).forEach((f) => {
      cmdReview(path.join(reviewDir, f), path.join(reviewDir, f.replace(/\.md$/, '.docx')));
    });
  }
  const bankDir = path.join(ROOT, 'banks');
  if (fs.existsSync(bankDir)) {
    fs.readdirSync(bankDir).filter((f) => f.endsWith('.json') && !f.startsWith('_')).forEach((f) => {
      cmdBank(path.join(bankDir, f), path.join(bankDir, f.replace(/\.json$/, '.docx')));
    });
  }
  cmdCheck();
}

/* ---------------- 入口 ---------------- */
const argv = process.argv.slice(2);
const cmd = argv[0];
try {
  if (cmd === 'review') {
    if (!argv[1]) throw new Error('用法：review <讲义.md> [输出.docx]');
    cmdReview(path.resolve(argv[1]), argv[2] && path.resolve(argv[2]));
  } else if (cmd === 'bank') {
    if (!argv[1]) throw new Error('用法：bank <题库.json> [输出.docx]');
    cmdBank(path.resolve(argv[1]), argv[2] && path.resolve(argv[2]));
  } else if (cmd === 'docx2bank') {
    if (!argv[1] || !argv[2]) throw new Error('用法：docx2bank <输入.docx> <输出.json> [题库名]');
    cmdDocx2Bank(path.resolve(argv[1]), path.resolve(argv[2]), argv[3]);
  } else if (cmd === 'check') {
    cmdCheck();
  } else if (cmd === 'all') {
    cmdAll();
  } else if (cmd === 'latex') {
    console.log(latexToText(argv.slice(1).join(' ')));
  } else {
    console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^\/\*/, ''));
  }
} catch (e) {
  console.error('ERROR ' + e.message);
  process.exitCode = 1;
}
