# 刷题宝典（tiku）

题库自己传、记录只留本机的刷题站。一个 `index.html` 打开就能用，不联网也能跑；数据全在浏览器的
`localStorage` 里，没有账号、没有服务器。

在线版：<https://XxxGBRCxxX.github.io/tiku/>｜源码仓库：<https://github.com/XxxGBRCxxX/tiku>（`app/` 是应用本体，`banks/` 是五科题库，`docs/` 是使用说明与复习讲义）
本地版：双击 `app/index.html`

![题库页](docs/screenshots/01-bank.png)

## 有什么

- **题库**：导入 `.json` / 粘贴 JSON / 直接选 `.docx`（浏览器里解 zip 抽 XML），导入后可命名、改名、删除、重新导入覆盖。
- **抽题**：先按章节 / 知识点筛范围（都可多选），再按题型分别设数量（单选 10、判断 5、多选 3……），也可以整份顺序刷；种子填同一串就是同一套题。题量用 `− / 数字 / ＋` 调，**每类都卡在题库现存题数以内**（填多了自动压回去并提示上限），下方实时显示「符合条件 N 题 · 已选合计 K 题」，一道没选时「开始」是灰的；快捷键「各一题」「按题量填满」「四类随机」「清空」；每行题量右边还有一颗**骰子**，按一下就在 `0 ~ 该题型上限` 之间随机取一个数（四类随机 = 四行各摇一次）。
- **作答**：单选 / 多选 / 判断 / 填空 / 简答五种；多选支持 1/4 半分与部分给分，填空按空判、支持同义候选。
- **两种判分时机**：练习模式选完立刻判对错；考试模式交卷后统一出分，可设限时。
- **背题**：先看题，答案折叠着，点开才出。
- **错题 / 收藏**：自动记账，可单独刷错题。
- **统计**：练习次数、累计题数、平均分、正确率，按题库分组 + 最近 20 次明细。
- **编辑器**：增删改题、改选项、设置正确选项与分值、写解析。
- **公式**：题库里写 LaTeX（`$\frac{\sin 3x}{2x}$`），页面上直接显示成真分式、根号、上下标。
- **Word 互转**：题库导出成排好版的 Word；Word 也能直接导入成题库。
- **章节 / 知识点**：每道题可标章节与多个知识点，抽题时按章节、按知识点**多选**，两边都选取交集。
- **随机种子**：填一串种子就复现同一套题（顺序也一样），结果页可复制种子、一键「同种子再来一套」。
- **内置题库**：五科期末复习题库打包在应用里，首页直接排成和本机题库一样的卡片（题型分布、章数与知识点数都在卡上），按「开始练习 / 背题 / 模拟考」自动载入并开练；载入后这张卡换成可编辑的本机卡，不会出现两份。
- **下载 / 导出**：题库卡上直接给 `JSON`（本应用格式，可再导入）与 `Word`（排好版，含题型行，导回来还原题型）；文档书架和阅读页都有 `.md` 源文件下载，阅读工具条的 `PNG` 会把整本**按页导出成图片**（2× 分辨率、带页眉与页码）并打成 zip。
- **文档标注**：读讲义时选中任意一段字，弹出「重点 / 拓展 / 证明 / 公式 / 清除」，着色底纹存在本机，翻页、重开都还在。
- **文档阅读**：内置五科复习讲义（`docs/review/` 生成），像电子书一样**按页翻**，目录按「章 → 知识点」两级列，支持搜章节名直接跳；字号可调，进度自动记住。能导入自己的 Word（`.docx`）/ Markdown（`.md`）/ 讲义 JSON，存在本机、可改名可删除。
- **讲义排版**：正文认 Markdown（标题、列表、有序列表、引用、表格、`**粗体**`、`==高亮==`、行内代码、分隔线），公式照旧走 LaTeX；讲义里写 `【重点】【易错】【易混】【记忆】【拓展】【考点】` 会自动染成对应颜色的标签，整段还会带同色左边条；`【例题】【解】` 另有标记色。
- **课程包**：一个 `.zip` 里放同名讲义（`.md` / `.docx`）加题库 `.json`，导入时讲义进阅读器、题库进题库列表，一次到位。
- **顶部宣传位**：首页最上面一排「项目主页 / QQ 群 / GitHub」，方便从站里跳回源码与项目介绍。
- **图标**：底部标签、收藏星、骰子全是内联 SVG，不引图标字体、不依赖 emoji。

## 目录

```
app/index.html            应用本体（单页）
app/assets/app.js         题库管理、导入导出、提示词、统计
app/assets/practice.js    练习 / 考试 / 背题 / 结果页 / 题库编辑器
app/assets/bank-core.js   纯逻辑：解析、判分、抽题、统计、LaTeX 渲染（无 DOM，可单独跑）
app/assets/zip.js         最小 zip 写出器（导出 docx 用）
app/assets/unzip.js       最小 zip 读入（导入 docx 用，DEFLATE 走 DecompressionStream）
app/assets/docx.js        最小 docx 读写（导出 Word、题库 ↔ Word）
app/assets/docxread.js    读 .docx 成「块」（标题级别按样式 + 字号兜底），再切成章/节
app/assets/reader.js      文档阅读器：分页、目录跳转、字号、进度记忆、导入（含 zip 课程包）
app/assets/builtin/       内置题库（builtin.js 一份打包 + 每科 .json + manifest）
app/data/docs/            内置讲义（index.json + 每科一份，由 tools/md2doc.py 生成）
app/assets/style.css      样式（浅色/深色两套）
app/test/selftest.html    自检台，浏览器打开就跑
banks/*.json              五科期末复习题库（见 docs/复习资料索引.md）
docs/review/*.md|*.docx   五科复习资料
tools/tiku-cli.js         命令行：md↔docx、json↔docx、校验题库
tools/md2doc.py           docs/review/*.md → app/data/docs/*.json（阅读器数据）
```

## 题库格式

一个题库一个 JSON 文件，最小可用形态：

```json
{
  "schema": "tiku.bank/1",
  "name": "高等数学B · 期末冲刺",
  "subject": "数学",
  "questions": [
    { "type": "single", "stem": "当 $x\\to 0$ 时，$\\lim\\frac{\\sin 3x}{2x}$ 等于（ ）。",
      "options": [{"key":"A","text":"0"},{"key":"B","text":"1"},{"key":"C","text":"3/2"},{"key":"D","text":"不存在"}],
      "answer": "C", "analysis": "等价无穷小 $\\sin 3x\\sim 3x$，故极限为 $3/2$。", "score": 3 }
  ]
}
```

完整字段与判分规则见 [docs/题库格式.md](docs/题库格式.md)。

## 和超星导出助手配合

`tools/07-chaoxing-exporter`（v1.6.0 起）能直接把学习通的整页题目导成**同一套**题库 JSON：
`读取本页 → 队列与设置 → 格式选「题库 JSON」→ 导出`，得到的文件在本站「导入 / 新建题库」里一拖就能刷。

## 复习资料

五科复习资料（数学 / 化学 / 英语 / 思政 / 人工智能）在 `docs/review/`，每科一份 Markdown + 一份排好版的
Word；重点用【重点】、易错用【易错】、易混用【易混】标出，化学与数学每章带例题。索引见
[docs/复习资料索引.md](docs/复习资料索引.md)。

同一份讲义也进了应用：底部「阅读」页里按章、按知识点翻页看，离线可用。改了 `docs/review/*.md` 之后跑一次

```
python tools/md2doc.py      # 重新生成 app/data/docs/*.json
```

## 自检

浏览器打开 `app/test/selftest.html`，全绿为过（当前 78 项：解析、判分、抽题、题量上限、统计、LaTeX 渲染、docx 往返）。自检页开头会先 `localStorage.clear()`，用着应用的时候跑也不会被已有记录干扰。
命令行侧：

```
node tools/tiku-cli.js check banks/math.json      # 题库校验
node tools/tiku-cli.js all                        # md → docx、json → docx 全量重出
node tools/tiku-cli.js docx2bank docs/review/x.docx  # Word → 题库
```

## 隐私

没有后端。题库、作答记录、错题、收藏、统计全部在 `localStorage`（键 `tiku.state.v1`），
清浏览器数据就没了；想换设备就自己把 JSON 搬过去。
