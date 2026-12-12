# -*- coding: utf-8 -*-
"""docs/review/*.md → app/data/docs/<id>.json + index.json（阅读器内置讲义）

用法（在本目录的上级，即 projects/11-tiku 下）：python tools/md2doc.py
规则：`# ` 文档标题、`## ` 章、`### ` 节（知识点），其余正文按原行保留；
正文里的 `$...$` 交给前端的 mixHtml 渲染，表格行原样保留由前端画成等宽块。
"""
import io, json, os, re, sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(BASE, 'docs', 'review')
OUT = os.path.join(BASE, 'app', 'data', 'docs')

SUBJ = {'math': '数学', 'english': '英语', 'chem': '化学', 'politics': '思政', 'ai': '人工智能', 'marxpe': '政治经济学'}
ORDER = ['math', 'english', 'chem', 'politics', 'ai', 'marxpe']


def parse(path):
    title = ''
    chapters = []
    ch = None
    sec = None
    for raw in io.open(path, encoding='utf-8').read().split('\n'):
        line = raw.rstrip()
        if line.startswith('### '):
            head = line[4:].strip()
            # 例题不是知识点：挂进上一节正文，只当一个加粗小标题，免得目录被例题塞满
            if re.match(r'^例题', head) and ch is not None and ch['sections']:
                sec = ch['sections'][-1]
                sec['text'].extend(['', '**' + head + '**'])
                continue
            sec = {'title': head, 'text': []}
            if ch is None:
                ch = {'title': '前言', 'sections': []}
                chapters.append(ch)
            ch['sections'].append(sec)
            continue
        if line.startswith('## '):
            ch = {'title': line[3:].strip(), 'sections': []}
            chapters.append(ch)
            sec = None
            continue
        if line.startswith('# ') and not title:
            title = line[2:].strip()
            continue
        if line.strip() == '---':
            continue
        if sec is None:
            # 章首导语：挂成「导语」小节
            if ch is None:
                ch = {'title': '前言', 'sections': []}
                chapters.append(ch)
            if not ch['sections'] or ch['sections'][-1]['title'] != '导语':
                ch['sections'].append({'title': '导语', 'text': []})
            sec = ch['sections'][-1]
        sec['text'].append(line)
    for c in chapters:
        for s in c['sections']:
            s['text'] = '\n'.join(s['text']).strip('\n')
        c['sections'] = [s for s in c['sections'] if s['text'].strip()]
    return title, [c for c in chapters if c['sections']]


def main():
    os.makedirs(OUT, exist_ok=True)
    index = []
    for sid in ORDER:
        md = os.path.join(SRC, sid + '.md')
        if not os.path.exists(md):
            print('skip', sid)
            continue
        title, chapters = parse(md)
        doc = {'id': sid, 'name': title, 'subject': SUBJ.get(sid, sid),
               'builtin': True, 'chapters': chapters}
        fp = os.path.join(OUT, sid + '.json')
        io.open(fp, 'w', encoding='utf-8', newline='\n').write(
            json.dumps(doc, ensure_ascii=False, separators=(',', ':')))
        nsec = sum(len(c['sections']) for c in chapters)
        nchar = sum(len(s['text']) for c in chapters for s in c['sections'])
        index.append({'id': sid, 'name': title, 'subject': doc['subject'],
                      'chapters': len(chapters), 'sections': nsec, 'chars': nchar,
                      'file': sid + '.json'})
        print('%-9s %2d 章 / %3d 节 / %6d 字 -> %s' % (sid, len(chapters), nsec, nchar, os.path.basename(fp)))
    io.open(os.path.join(OUT, 'index.json'), 'w', encoding='utf-8', newline='\n').write(
        json.dumps(index, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    main()
