/* 题库体检 + 知识点归堆：单测。
 * 跑法：node tools/test-validate.js
 * 用 banks/ 下五份真题库当"好题库"基准，另造几份坏题库，确认每一类问题都报在正确的位置。
 */
const path = require('path');
const fs = require('fs');
const C = require('../app/assets/bank-core.js');

let pass = 0;
const fails = [];

function ok(name, cond, extra) {
  if (cond) pass++;
  else fails.push(name + (extra ? '  →  ' + extra : ''));
}

function eq(name, got, want) {
  ok(name, JSON.stringify(got) === JSON.stringify(want), 'got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want));
}

/* ---------- 一、真题库应当全绿 ---------- */
const dir = path.join(__dirname, '..', 'banks');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
ok('找到题库文件', files.length >= 5, files.join(','));
files.forEach((f) => {
  const bank = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const r = C.validateBank(bank);
  ok('真题库 ' + f + ' 无阻断错误', r.ok, r.errors.slice(0, 3).join(' | '));
  ok('真题库 ' + f + ' 统计题数一致', r.stats.total === bank.questions.length);
});

/* ---------- 二、坏题库：每类问题都要报 ---------- */
const bad = {
  name: '坏题库',
  questions: [
    { id: 'q1', type: 'single', stem: '单选只给一个选项', options: [{ key: 'A', text: 'x' }], answer: 'A' },
    { id: 'q2', type: 'single', stem: '答案不在选项里', options: [{ key: 'A', text: 'x' }, { key: 'B', text: 'y' }], answer: 'C' },
    { id: 'q3', type: 'multiple', stem: '多选给了两个答案', options: [{ key: 'A', text: 'x' }, { key: 'B', text: 'y' }], answer: 'A,B' },
    { id: 'q4', type: 'judge', stem: '判断题答案看不懂', answer: '大概吧' },
    { id: 'q5', type: 'blank', stem: '填空题答案空白', answer: '  ' },
    { id: 'q6', type: 'weird', stem: '题型不认识', answer: 'A' },
    { id: 'q6', type: 'single', stem: '这个 id 重复了', options: [{ key: 'A', text: 'x' }, { key: 'B', text: 'y' }], answer: 'A' },
    { id: 'q7', type: 'single', stem: '', options: [{ key: 'A', text: 'x' }, { key: 'B', text: 'y' }], answer: 'A' },
    { id: 'q8', type: 'single', stem: '分值写错', options: [{ key: 'A', text: 'x' }, { key: 'B', text: 'y' }], answer: 'A', score: -2 },
    { id: 'q9', type: 'single', stem: '单选题给了两个答案', options: [{ key: 'A', text: 'x' }, { key: 'B', text: 'y' }], answer: 'A,B' },
    { id: 'q10', type: 'multiple', stem: '多选只有一个答案', options: [{ key: 'A', text: 'x' }, { key: 'B', text: 'y' }], answer: 'A', tags: ['知识点甲'] }
  ]
};
const rb = C.validateBank(bad);
ok('坏题库被判为不通过', rb.ok === false);
const has = (list, word) => list.some((x) => x.indexOf(word) >= 0);
ok('报「选择题至少 2 个选项」', has(rb.errors, '至少要有 2 个选项'));
ok('报「答案不在选项里」', has(rb.errors, '不在选项里'));
ok('报「判断题答案认不出来」', has(rb.errors, '判断题的答案认不出来'));
ok('报「填空题答案只有空白」', has(rb.errors, '只有空白'));
ok('报「题型不认识」', has(rb.errors, '不认识'));
ok('报「题干是空的」', has(rb.errors, '题干是空的'));
ok('报「单选题给了两个答案」', has(rb.errors, '单选题给了'));
ok('id 重复进提醒不进阻断', has(rb.warnings, 'id 与前面的题重复') && !has(rb.errors, '重复'));
ok('分值负数进提醒', has(rb.warnings, '不是正数'));
ok('多选题只给一个答案进提醒', has(rb.warnings, '多选题只给了 1 个答案'));
ok('错误条目都带题号', rb.errors.every((x) => /^第 \d+ 题/.test(x)), rb.errors.find((x) => !/^第 \d+ 题/.test(x)));

/* ---------- 三、空题库 ---------- */
const empty = C.validateBank({ name: '空', questions: [] });
ok('空题库报「一道题都没有」', has(empty.errors, '一道题都没有'), JSON.stringify(empty.errors));

/* ---------- 四、tagPool：按知识点归堆 ---------- */
const qs = [
  { id: 'a', type: 'single', tags: ['极限', '导数'] },
  { id: 'b', type: 'single', tags: ['极限'] },
  { id: 'c', type: 'single', tags: [] },
  { id: 'd', type: 'single' }
];
const pool = C.tagPool(qs);
eq('归堆：知识点按题数降序', pool.list.map((x) => x.tag), ['极限', '导数']);
eq('归堆：极限 2 题', pool.list[0].n, 2);
eq('归堆：导数带出的题目 id', pool.list[1].ids, ['a']);
eq('归堆：没打标签的题单独计数', pool.untagged, 2);

const sub = C.tagPool(qs, ['a', 'c']);
/* 指定题里「极限」「导数」各 1 题，并列时按名字排 —— 这里只比集合，不钉具体先后 */
eq('归堆：只统计指定的题', sub.list.map((x) => x.tag).sort(), ['导数', '极限'].sort());
eq('归堆：指定题里每个知识点各 1 题', sub.list.map((x) => x.n), [1, 1]);
eq('归堆：指定题里没标签的计数', sub.untagged, 1);

/* ---------- 五、不误伤：正常题库不该出现任何一条 ---------- */
const clean = {
  name: '干净',
  questions: [
    { id: 'x1', type: 'single', stem: '1+1=?', options: [{ key: 'A', text: '2' }, { key: 'B', text: '3' }], answer: 'A', tags: ['算术'] },
    { id: 'x2', type: 'judge', stem: '天是蓝的', answer: '对' },
    { id: 'x3', type: 'blank', stem: '中国的首都', answer: '北京' },
    { id: 'x4', type: 'multiple', stem: '哪些是偶数', options: [{ key: 'A', text: '2' }, { key: 'B', text: '3' }, { key: 'C', text: '4' }], answer: 'A,C' }
  ]
};
const rc = C.validateBank(clean);
ok('干净题库 0 错误 0 提醒', rc.ok && rc.errors.length === 0 && rc.warnings.length === 0,
  JSON.stringify({ e: rc.errors, w: rc.warnings }));
eq('干净题库统计：打了标签 1 题', rc.stats.tagged, 1);

console.log(pass + ' 通过' + (fails.length ? '，' + fails.length + ' 失败' : ''));
fails.forEach((f) => console.log('  ✗ ' + f));
process.exit(fails.length ? 1 : 0);
