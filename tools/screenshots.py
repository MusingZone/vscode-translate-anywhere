"""Renders the README screenshots and demo GIF with the real UI runtime (src/ui.js) in headless Chrome.

The pages are VS Code-styled demo pages and the bridge is mocked with canned translations, so the
images are reproducible and contain no personal data. Output: docs/images/<lang>/*.png|gif.

The README gallery tiles (docs/images/<lang>/gallery/) are built from the scene shots. GitHub and the
Marketplace strip README CSS, so the gap, rounded corners and caption are drawn into each tile.

Usage: py -3.13 tools/screenshots.py [--scenes-only | --gallery-only]  (needs node on PATH for the sidebar shot)
"""
import io
import json
import os
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
ORIGIN = "http://imt.test"
W, H = 880, 540
AI_SOURCE = "AI · GPT-6 Luna"

STYLE = """
html{--vscode-font-family:'Segoe UI',system-ui,sans-serif;--vscode-editorWidget-background:#202020;--vscode-widget-border:#454545;
 --vscode-editorWidget-foreground:#cccccc;--vscode-textLink-foreground:#4daafc;--vscode-descriptionForeground:#9d9d9d}
body{margin:0;background:#1f1f1f;color:#cccccc;font:14px/1.65 'Segoe UI',system-ui,sans-serif}
.tabs{display:flex;height:35px;background:#181818;border-bottom:1px solid #2b2b2b}
.tab{padding:0 14px;line-height:35px;font-size:13px;color:#9d9d9d;border-right:1px solid #2b2b2b}
.tab.on{background:#1f1f1f;color:#fff;border-top:1px solid #0078d4}
main{padding:14px 44px 40px;max-width:760px}
h1{font-size:26px;font-weight:600;margin:12px 0 4px;color:#e7e7e7}
h2{font-size:18px;font-weight:600;margin:20px 0 6px;color:#e7e7e7;border-bottom:1px solid #2b2b2b;padding-bottom:4px}
p,li{margin:6px 0}
code{font-family:Consolas,monospace;background:#2b2b2b;padding:1px 5px;border-radius:4px;color:#d7ba7d}
a{color:#4daafc;text-decoration:none}
.muted{color:#9d9d9d;font-size:13px}
::selection{background:#264f78}
#cursor{position:fixed;left:0;top:0;width:18px;height:24px;pointer-events:none;z-index:2147483647;transform:translate(-2px,-2px)}
.chat{display:grid;grid-template-columns:1fr 360px;height:100vh}
.chat .editor{background:#1f1f1f;border-right:1px solid #2b2b2b;padding:14px 20px;font:13px/1.6 Consolas,monospace;color:#9cdcfe}
.chat .pane{background:#181818;padding:10px 14px;overflow:hidden}
.interactive-item-container{padding:10px 0;border-bottom:1px solid #2b2b2b}
.who{font-weight:600;font-size:13px;color:#e7e7e7;margin-bottom:4px}
.rendered-markdown p,.rendered-markdown li{font-size:13px}
"""

CURSOR = ('<svg id="cursor" viewBox="0 0 18 24"><path d="M1 1v19l5-4.5 3.4 7.3 3-1.4-3.3-7.1H16z" '
          'fill="#fff" stroke="#000" stroke-width="1.3" stroke-linejoin="round"/></svg>')
CURSOR_JS = """addEventListener('mousemove', e => { const c = document.getElementById('cursor');
  c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; document.body.appendChild(c); }, true);"""

KEYCAST = ('<svg id="keycast" viewBox="0 0 120 44" width="120" height="44" style="position:fixed;left:50%;bottom:26px;'
           'margin-left:-60px;display:none;z-index:2147483646;pointer-events:none"><rect x="1" y="1" width="118" height="42" rx="8" '
           'fill="#2b2b2b" stroke="#6b6b6b" stroke-width="1.5"/><text x="60" y="29" text-anchor="middle" fill="#ffffff" '
           'font-family="Segoe UI,sans-serif" font-size="19" font-weight="600"></text></svg>')
KEYCAST_JS = """window.__key = label => { const k = document.getElementById('keycast');
  k.querySelector('text').textContent = label || ''; k.style.display = label ? 'block' : 'none'; document.body.appendChild(k); };"""

# Every step of the demo translates the sentence that explains that step.
TOUR = f"""<!doctype html><html><head><meta charset="utf-8"><style>{STYLE}</style></head><body>
<div id="vscode-markdown-preview-data"></div>
<div class="tabs"><div class="tab">extension.ts</div><div class="tab on">Preview TOUR.md</div><div class="tab">settings.json</div></div>
<main>
<h1 id="title">A quick tour of Translate Anywhere</h1>
<p id="intro" class="muted">Each step below translates the sentence that explains it.</p>
<h2 id="h-word">Look up a word</h2>
<p id="p1">Select a single word, such as vocabulary, and point at the red dot: the offline dictionary explains it instantly.</p>
<h2 id="h-sentence">Translate a sentence</h2>
<p id="p2">Select a whole sentence and point at the red dot, and the AI engine translates it in context.</p>
<h2 id="h-paragraph">Translate a paragraph</h2>
<p id="p3">Point at a paragraph and press the paragraph key: the translation appears in place, and pressing the key again restores the original.</p>
<h2 id="h-page">Translate the whole page</h2>
<p id="p4">Press the full-page key to translate everything you are reading, including content that appears later.</p>
<ul><li id="li1">Links, code and buttons keep working.</li><li id="li2">Press the key again to switch back to the original.</li></ul>
</main>{CURSOR}{KEYCAST}<script>{CURSOR_JS}{KEYCAST_JS}</script></body></html>"""

CHAT = f"""<!doctype html><html><head><meta charset="utf-8"><style>{STYLE}</style></head><body>
<div class="chat"><div class="editor">
<div>{{</div><div>&nbsp;&nbsp;"translateAnywhere.targetLanguage": "zh-CN",</div>
<div>&nbsp;&nbsp;"translateAnywhere.fullPage.mode": "bilingual"</div><div>}}</div></div>
<div class="pane interactive-session"><div class="monaco-list">
 <div class="interactive-item-container"><div class="who">You</div><div class="rendered-markdown"><p>How do I translate an answer in Chat?</p></div></div>
 <div class="interactive-item-container"><div class="who">Copilot</div><div class="rendered-markdown">
  <p id="c1">Select any sentence in this answer and point at the red dot; the translation appears without leaving Chat.</p>
  <p id="c2">To translate the whole conversation, point at it and press the full-page key. Code blocks stay exactly as they are.</p>
 </div></div></div></div></div>{CURSOR}<script>{CURSOR_JS}</script></body></html>"""

SCENE_STYLE = """
body{background:#1f1f1f}
.scene-tabs{height:36px;background:#181818;border-bottom:1px solid #333;display:flex;align-items:stretch}
.scene-tab{padding:7px 18px;background:#1f1f1f;border-top:2px solid #3794ff;font-size:13px;color:#ddd}
.toolbar{height:39px;background:#252526;border-bottom:1px solid #383838;display:flex;align-items:center;
 gap:16px;padding:0 20px;color:#bbb;font-size:13px}
.toolbar .address{background:#181818;border:1px solid #454545;border-radius:4px;padding:3px 12px;flex:1;color:#ccc}
.pdf-bg{height:calc(100% - 76px);box-sizing:border-box;background:#33363b;padding-top:16px;overflow:hidden}
.pdf-page{position:relative;width:610px;height:400px;margin:auto;background:#fff;color:#212121;overflow:hidden;
 box-shadow:0 3px 14px #0007}
.pdf-page canvas{position:absolute;inset:0}
.pdf-page .text-layer{position:absolute;inset:0}
.pdf-page .text-layer span{position:absolute;color:transparent;white-space:pre;font:17px Georgia,serif}
.pdf-page .text-layer span::selection{background:rgba(40,110,210,.45)}
.window-title{height:30px;box-sizing:border-box;display:flex;align-items:center;padding:0 12px;
 background:#181818;border-bottom:1px solid #303030;color:#939393;font-size:12px}
.window-title .brand{color:#61b6f7;font-size:17px;margin-right:12px}
.window-title .title{flex:1;text-align:center}
.window-title .window-controls{letter-spacing:8px;margin-left:20px}
.shell{display:flex;height:calc(100vh - 30px)}
.activity{width:46px;flex:none;background:#181818;border-right:1px solid #303030;display:flex;
 flex-direction:column;align-items:center;gap:22px;padding-top:15px;box-sizing:border-box;color:#858585;font-size:19px}
.activity .active{color:#e5e5e5}
.rail{width:160px;flex:none;background:#181818;border-right:1px solid #303030;padding:15px 12px;box-sizing:border-box;color:#aaa}
.rail-title{font-size:11px;letter-spacing:.07em;color:#bbb;margin-bottom:19px}
.rail-label{font-size:11px;color:#777;margin:20px 0 7px}
.rail-item{font-size:12px;padding:7px 8px;border-radius:4px;line-height:1.35}
.rail-item.selected{background:#303031;color:#eee}
.workspace{flex:1;min-width:0;background:#1f1f1f}
.workspace .scene-tabs{height:36px}
.chat-header{height:46px;box-sizing:border-box;border-bottom:1px solid #303030;display:flex;
 align-items:center;padding:0 24px;font-size:13px;font-weight:600;color:#ddd}
.chat-header .right{margin-left:auto;color:#999;font-weight:400}
.conversation{padding:18px 30px;max-width:640px;margin:auto}
.user-message{background:#303030;border-radius:9px;padding:10px 14px;margin:0 0 18px;font-size:14px;color:#eee}
.assistant-label{display:flex;align-items:center;gap:9px;color:#ddd;font-size:13px;font-weight:600}
.assistant-icon{width:22px;height:22px;border-radius:6px;background:#584b9d;color:white;text-align:center;line-height:22px}
.answer{font-size:15px;line-height:1.65;color:#ddd}
.answer p{margin:9px 0}
.answer ul{margin:6px 0;padding-left:22px}
.answer li{margin:3px 0}
.composer{margin-top:22px;border:1px solid #535353;border-radius:8px;background:#262626;padding:10px 13px;
 color:#919191;font-size:12px}
.composer-footer{display:flex;justify-content:space-between;margin-top:12px;color:#aaa}
.preview{padding:25px 38px;max-width:690px}
.preview .eyebrow{font-size:11px;letter-spacing:.1em;color:#83baff;font-weight:600}
.preview h1{font-size:27px;margin:5px 0 8px}
.preview h2{font-size:18px;margin:22px 0 7px}
.preview p{font-size:15px;line-height:1.7;margin:8px 0}
.preview .lead{color:#b6b6b6}
.preview .codebox{padding:10px 14px;background:#181818;border:1px solid #333;border-radius:6px;
 font:13px/1.6 Consolas,monospace;color:#d4d4d4}
.preview .codebox span{color:#a6d189}
.browser-workspace{display:flex;flex-direction:column}
.browser-page{flex:1;background:#f7f8fa;color:#293449;overflow:hidden}
.site-nav{height:44px;display:flex;align-items:center;padding:0 38px;border-bottom:1px solid #e3e7ed;
 background:#fff;font-size:12px;color:#687489}
.site-nav strong{color:#283b59;font-size:14px;letter-spacing:.02em}
.site-nav .links{margin-left:auto;word-spacing:20px}
.article{padding:20px 50px;max-width:670px}
.article .eyebrow{font-size:11px;font-weight:700;letter-spacing:.1em;color:#456cab}
.article h1{font-size:27px;line-height:1.2;color:#23324a;margin:8px 0}
.article .byline{font-size:12px;color:#7a8698;margin:0 0 12px}
.article p{font-size:15px;line-height:1.7;color:#3d4b5e;margin:9px 0}
.article h2{font-size:17px;color:#283952;border:0;margin:12px 0 5px;padding:0}
.article .rule{height:3px;width:32px;background:#7297d5;border-radius:3px}
.article ::selection{background:#b3d4ff;color:#20334f}
"""

SCENES = {
    "/scene-chat": f"""<div class="window-title"><span class="brand">◈</span>File &nbsp; Edit &nbsp; View &nbsp; Go
<span class="title">Agents</span><span class="window-controls">− □ ×</span></div>
<div class="shell"><div class="activity"><span class="active">▤</span><span>⌕</span><span>⑂</span><span>▦</span></div>
<aside class="rail"><div class="rail-title">AGENTS</div><div class="rail-item selected">＋ &nbsp; New session</div>
<div class="rail-label">RECENT</div><div class="rail-item">Review a pull request</div>
<div class="rail-item">Getting started</div></aside>
<div class="workspace"><div class="chat-header">Review a pull request <span class="right">↗ &nbsp; ⋯</span></div>
<div class="conversation interactive-session"><div class="monaco-list">
<div class="interactive-item-container"><div class="user-message">What should I check before approving this change?</div></div>
<div class="interactive-item-container"><div class="assistant-label"><span class="assistant-icon">✦</span> Assistant</div>
<div class="rendered-markdown answer"><p>Here are a few things worth checking:</p>
<ul><li>Understand the purpose and scope of the change.</li>
<li id="scene-text">Review the tests and look for edge cases.</li>
<li>Leave clear, actionable feedback for the author.</li></ul>
<p>Once those look good, you can approve the pull request.</p></div></div></div>
<div class="composer">Ask a follow-up question<div class="composer-footer"><span>Agent &nbsp; · &nbsp; Auto</span><span>↑</span></div></div>
</div></div></div>""",
    "/scene-markdown": f"""<div id="vscode-markdown-preview-data"></div>
<div class="window-title"><span class="brand">◈</span>File &nbsp; Edit &nbsp; View &nbsp; Go
<span class="title">reading-notes — Visual Studio Code</span><span class="window-controls">− □ ×</span></div>
<div class="shell"><div class="activity"><span class="active">▤</span><span>⌕</span><span>⑂</span><span>▦</span></div>
<aside class="rail"><div class="rail-title">EXPLORER</div><div class="rail-label">⌄ &nbsp; READING-NOTES</div>
<div class="rail-item selected">▤ &nbsp; README.md</div><div class="rail-item">▤ &nbsp; guide.md</div>
<div class="rail-label">OUTLINE</div><div class="rail-item">Getting started</div><div class="rail-item">Before you begin</div></aside>
<div class="workspace"><div class="scene-tabs"><div class="scene-tab">▤ &nbsp; Preview README.md</div></div>
<div class="preview"><div class="eyebrow">PROJECT GUIDE</div><h1>Getting started</h1>
<p class="lead">Everything you need to make your first contribution.</p>
<h2>Before you begin</h2>
<p id="scene-text">Read the contribution guide and run the tests before submitting your changes.</p>
<h2>Run the project</h2><div class="codebox"><span>$</span> npm install<br><span>$</span> npm test</div>
<p class="lead">Questions? Open an issue and we'll be happy to help.</p></div></div></div>""",
    "/scene-browser": f"""<div class="window-title"><span class="brand">◈</span>File &nbsp; Edit &nbsp; View &nbsp; Go
<span class="title">reading-notes — Visual Studio Code</span><span class="window-controls">− □ ×</span></div>
<div class="shell"><div class="activity"><span>▤</span><span>⌕</span><span>⑂</span><span>▦</span></div>
<div class="workspace browser-workspace"><div class="scene-tabs"><div class="scene-tab">◎ &nbsp; Reading guide</div></div>
<div class="toolbar">‹ &nbsp; › &nbsp; ↻ <div class="address">file:///workspace/reading-guide.html</div> ⋯</div>
<div class="browser-page"><div class="site-nav"><strong>◈ &nbsp; FIELD NOTES</strong><span class="links">Guides &nbsp; Resources &nbsp; About</span></div>
<article class="article"><div class="eyebrow">DESIGN &nbsp; / &nbsp; ACCESSIBILITY</div>
<h1>Designing for everyone</h1><p class="byline">A practical guide &nbsp; · &nbsp; 5 min read</p><div class="rule"></div>
<p>Thoughtful documentation helps people understand and use what you build.</p>
<h2>Make the page easy to navigate</h2>
<p id="scene-text">Clear headings help readers find their way.</p>
<p>Small improvements can make the reading experience better for everyone.</p></article></div></div></div>""",
    "/scene-pdf": f"""<div class="window-title"><span class="brand">◈</span>File &nbsp; Edit &nbsp; View &nbsp; Go
<span class="title">reading-notes — Visual Studio Code</span><span class="window-controls">− □ ×</span></div>
<div class="shell"><div class="activity"><span>▤</span><span>⌕</span><span>⑂</span><span>▦</span></div>
<div class="workspace"><div class="scene-tabs"><div class="scene-tab">▤ &nbsp; reading-notes.pdf</div></div>
<div class="toolbar">PDF Viewer <span style="margin:auto">‹ &nbsp; 1 / 3 &nbsp; › &nbsp;&nbsp; − &nbsp; 100% &nbsp; ＋</span> ⋯</div>
<div class="pdf-bg"><div class="pdf-page"><canvas width="1220" height="840" style="width:610px;height:420px"></canvas>
<div class="text-layer"><span id="scene-text" style="left:72px;top:201px">vocabulary</span></div></div></div></div></div>
<script>
const ctx = document.querySelector('canvas').getContext('2d');
ctx.scale(2, 2);
ctx.fillStyle = '#20252b'; ctx.font = 'bold 25px Georgia'; ctx.fillText('A guide to reading well', 72, 85);
ctx.fillStyle = '#68717d'; ctx.font = '13px Segoe UI'; ctx.fillText('READING NOTES  /  01', 72, 120);
ctx.fillStyle = '#29313a'; ctx.font = '17px Georgia';
ctx.fillText('Reading regularly helps you discover new ideas.', 72, 177);
ctx.fillText('vocabulary grows when you meet words in context.', 72, 216);
ctx.fillText('Take notes and revisit the passages that matter.', 72, 255);
ctx.fillStyle = '#999'; ctx.font = '12px Segoe UI'; ctx.fillText('1', 302, 388);
</script>""",
}

for route, content in SCENES.items():
    SCENES[route] = (f'<!doctype html><html><head><meta charset="utf-8"><style>{STYLE}{SCENE_STYLE}</style>'
                     f'</head><body>{content}{CURSOR}<script>{CURSOR_JS}</script></body></html>')
SCENES["/scene-pdf-container"] = ('<!doctype html><html><body style="margin:0">'
                                  '<iframe id="active-frame" src="/scene-pdf" '
                                  'style="border:0;width:100vw;height:100vh"></iframe></body></html>')

DICT = {
    "vocabulary": {"phonetic": "vəˈkæbjələri", "translation": "n. 词汇；词汇量；词汇表"},
}
AI = {
    "extension.ts": "extension.ts", "Preview TOUR.md": "预览 TOUR.md", "settings.json": "settings.json",
    "A quick tour of Translate Anywhere": "Translate Anywhere 快速导览",
    "Each step below translates the sentence that explains it.": "下面每一步都会翻译讲解这一步的那句话。",
    "Look up a word": "查单词",
    "Select a single word, such as vocabulary, and point at the red dot: the offline dictionary explains it instantly.":
        "选中一个单词（例如 vocabulary），再指向小红点：离线词典会立即给出释义。",
    "Translate a sentence": "翻译句子",
    "Select a whole sentence and point at the red dot, and the AI engine translates it in context.":
        "选中一整句话再指向小红点，AI 引擎会结合上下文翻译它。",
    "Translate a paragraph": "翻译段落",
    "Point at a paragraph and press the paragraph key: the translation appears in place, and pressing the key again restores the original.":
        "指向一个段落并按下段落快捷键：译文直接显示在原处，再按一次即恢复原文。",
    "Translate the whole page": "翻译整页",
    "Press the full-page key to translate everything you are reading, including content that appears later.":
        "按下全文快捷键即可翻译正在阅读的全部内容，之后新出现的内容也会翻译。",
    "Links, code and buttons keep working.": "链接、代码和按钮照常可用。",
    "Press the key again to switch back to the original.": "再按一次即可切回原文。",
    "Select any sentence in this answer and point at the red dot; the translation appears without leaving Chat.":
        "选中这条回答中的任意一句再指向小红点，无需离开 Chat 就能看到译文。",
    "To translate the whole conversation, point at it and press the full-page key. Code blocks stay exactly as they are.":
        "要翻译整个对话，把鼠标移到对话上并按下全文快捷键。代码块保持原样。",
    "Review the tests and look for edge cases before approving the change.":
        "批准更改前，请检查测试并留意边界情况。",
    "Review the tests and look for edge cases.":
        "检查测试并留意边界情况。",
    "Read the contribution guide and run the tests before submitting your changes.":
        "提交更改前，请阅读贡献指南并运行测试。",
    "Clear headings help readers find their way.":
        "清晰的标题能帮助读者找到所需内容。",
}


def handler(lang):
    def handle(route):
        url = route.request.url[len(ORIGIN):]
        if url in SCENES:
            return route.fulfill(status=200, content_type="text/html", body=SCENES[url])
        if url in ("/tour", "/chat"):
            return route.fulfill(status=200, content_type="text/html", body=TOUR if url == "/tour" else CHAT)
        body = json.loads(route.request.post_data or "{}")
        text = " ".join((body.get("text") or "").split())
        if url == "/status":
            data = {"service": "immersive-translate-vscode", "enabled": True, "version": "0.3.0",
                    "settings": {"uiLanguage": lang, "fullPageMode": "translationOnly", "autoAI": True}}
        elif url == "/lookup":
            hit = DICT.get(text.lower())
            data = {"found": bool(hit), "word": text, "phonetic": hit["phonetic"] if hit else "",
                    "translation": hit["translation"] if hit else "", "source": "ECDICT"}
        elif url == "/ai":
            translation = AI.get(text, AI.get(text.rstrip(".")))
            if translation is None:
                print("screenshots.py: no canned translation for", repr(text), file=sys.stderr)
            data = {"translation": translation or "（译文）", "source": AI_SOURCE}
        elif url == "/vocab":
            data = {"saved": False}
        else:
            return route.fulfill(status=404, body="{}")
        route.fulfill(status=200, content_type="application/json", body=json.dumps(data, ensure_ascii=False))
    return handle


class Recorder:
    """Collects GIF frames at the page's device pixel ratio; each frame keeps its own display duration."""

    FRAME = 30  # ms; browsers slow down GIF frames shorter than 20 ms

    def __init__(self, page):
        self.page, self.frames, self.pos = page, [], (0, 0)

    def snap(self, ms=FRAME):
        self.frames.append((Image.open(io.BytesIO(self.page.screenshot())).convert("RGB"), ms))

    def hold(self, ms):
        self.snap(ms)

    def move(self, x1, y1, ms=None, frames=None):
        """Eased pointer movement; the number of frames follows the distance so speed stays even."""
        x0, y0 = self.pos
        dist = ((x1 - x0) ** 2 + (y1 - y0) ** 2) ** 0.5
        n = frames or max(4, min(22, round(dist / 28)))
        for i in range(1, n + 1):
            k = i / n
            k = k * k * (3 - 2 * k)
            self.page.mouse.move(x0 + (x1 - x0) * k, y0 + (y1 - y0) * k)
            self.snap(ms or self.FRAME)
        self.pos = (x1, y1)

    def key(self, combo, wait=None):
        """Shows the pressed key in an on-screen badge while the page reacts."""
        self.page.evaluate("k => window.__key(k)", combo)
        self.hold(350)
        self.page.keyboard.press(combo)
        if wait:
            self.page.wait_for_function(wait)
        self.page.wait_for_timeout(120)
        self.hold(250)
        self.page.evaluate("window.__key('')")

    def save(self, path):
        # One shared palette from a sample of frames keeps colors stable from frame to frame (no flicker).
        sample = [f for f, _ in self.frames[::max(1, len(self.frames) // 12)]]
        w, h = sample[0].size
        sheet = Image.new("RGB", (w, h * len(sample)))
        for i, f in enumerate(sample):
            sheet.paste(f, (0, h * i))
        palette = sheet.quantize(colors=255, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
        frames = [f.quantize(palette=palette, dither=Image.Dither.NONE) for f, _ in self.frames]
        frames[0].save(path, save_all=True, append_images=frames[1:], duration=[d for _, d in self.frames], loop=0, optimize=True)


def word_box(page, element_id, word):
    return page.evaluate("""([id, word]) => {
      const el = document.getElementById(id); const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node; while (node = walker.nextNode()) { const i = node.textContent.indexOf(word);
        if (i >= 0) { const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + word.length);
          const rects = [...r.getClientRects()]; const a = rects[0], b = rects[rects.length - 1];
          return {x0: a.left + 1, y0: a.top + a.height / 2, x1: b.right - 1, y1: b.top + b.height / 2}; } }
      return null; }""", [element_id, word])


def dot_center(page):
    page.locator(".imt-dot").wait_for(state="visible", timeout=3000)
    box = page.locator(".imt-dot").bounding_box()
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def drag_select(rec, page, box):
    rec.move(box["x0"], box["y0"])
    page.mouse.down()
    dist = abs(box["x1"] - box["x0"]) + abs(box["y1"] - box["y0"]) * 4
    rec.move(box["x1"], box["y1"], frames=max(5, min(26, round(dist / 30))))
    page.mouse.up()
    page.wait_for_timeout(150)
    rec.hold(250)


def open_page(browser, lang, path, workbench=False, scale=1, browser_scope=False):
    page = browser.new_page(viewport={"width": W, "height": H}, device_scale_factor=scale)
    page.route(ORIGIN + "/**", handler(lang))
    page.goto(ORIGIN + path)
    ui = (ROOT / "src" / "ui.js").read_text(encoding="utf-8")
    ui = ui[:ui.rindex("if (typeof module")]
    if workbench:
        ui = ui.replace("location.protocol === 'vscode-file:'", "true")
    config = {"endpoint": ORIGIN, "token": "t"}
    if browser_scope:
        config["browser"] = True
    page.add_script_tag(content=f"({ui})({json.dumps(config)});")
    page.wait_for_timeout(300)
    page.mouse.move(W - 60, H - 40)
    return page


def still(page, path):
    """README stills: rendered at the GIF's 2x scale, stored at 1x for small files."""
    img = Image.open(io.BytesIO(page.screenshot())).convert("RGB")
    img.resize((W, H), Image.Resampling.LANCZOS).save(path, optimize=True)


def popup(page, text):
    page.wait_for_function(f"document.querySelector('.imt-panel:not([hidden])')?.textContent.includes({json.dumps(text)})")
    page.wait_for_timeout(100)


def dismiss(rec, page):
    page.keyboard.press("Escape")
    page.mouse.click(*rec.pos)
    page.wait_for_timeout(100)
    rec.hold(200)


def render(browser, lang, out):
    out.mkdir(parents=True, exist_ok=True)
    # The tour page: word -> dictionary, sentence -> AI, paragraph key, full-page key. Recorded as the demo GIF.
    page = open_page(browser, lang, "/tour", scale=2)
    rec = Recorder(page)
    rec.pos = (W - 60, H - 40)
    rec.hold(700)

    drag_select(rec, page, word_box(page, "p1", "vocabulary"))
    rec.move(*dot_center(page))
    popup(page, "词汇")
    rec.hold(1700)
    dismiss(rec, page)

    drag_select(rec, page, word_box(page, "p2", "Select a whole sentence and point at the red dot, and the AI engine translates it in context."))
    rec.move(*dot_center(page))
    popup(page, "上下文")
    rec.hold(2000)
    dismiss(rec, page)

    p3 = word_box(page, "p3", "the translation appears")
    rec.move(p3["x0"], p3["y0"])
    rec.hold(250)
    rec.key("Alt+Z", "document.querySelector('#p3 .imt-trans')?.textContent.includes('原处')")
    rec.hold(1900)
    rec.key("Alt+Z")
    rec.hold(400)

    rec.key("Alt+W", "document.getElementById('title').textContent.includes('导览')")
    page.wait_for_timeout(300)
    rec.hold(2600)
    rec.key("Alt+W")
    rec.hold(900)
    rec.save(out / "demo.gif")
    page.close()

    if lang == "en":
        # The website and its social preview use this separate Chat screenshot.
        page = open_page(browser, lang, "/chat", workbench=True, scale=2)
        box = word_box(page, "c1", "Select any sentence in this answer and point at the red dot; the translation appears without leaving Chat.")
        page.mouse.move(box["x0"], box["y0"])
        page.mouse.down()
        page.mouse.move(box["x1"], box["y1"], steps=12)
        page.mouse.up()
        page.mouse.move(*dot_center(page), steps=5)
        popup(page, "Chat")
        page.wait_for_timeout(150)
        still(page, out / "chat.png")
        page.close()


def render_scenes(browser, lang, out):
    out.mkdir(parents=True, exist_ok=True)
    scenes = [
        ("chat-agents", "/scene-chat", "Review the tests and look for edge cases.", "边界情况", True),
        ("markdown-preview", "/scene-markdown", None, "贡献指南", False),
        ("integrated-browser", "/scene-browser", "Clear headings help readers find their way.", "清晰的标题", False),
        ("pdf-viewer", "/scene-pdf-container", "vocabulary", "词汇", False),
    ]
    for name, route, selection, expected, workbench in scenes:
        page = open_page(browser, lang, route, workbench=workbench, scale=2, browser_scope=name == "integrated-browser")
        document = page.frame(url=ORIGIN + "/scene-pdf") if name == "pdf-viewer" else page
        if selection:
            box = word_box(document, "scene-text", selection)
            page.mouse.move(box["x0"], box["y0"])
            page.mouse.down()
            page.mouse.move(box["x1"], box["y1"], steps=12)
            page.mouse.up()
            page.mouse.move(*dot_center(document), steps=5)
            popup(document, expected)
            if name != "pdf-viewer":
                assert AI_SOURCE in document.locator(".imt-panel:not([hidden])").inner_text(), name
        else:
            box = word_box(page, "scene-text", "contribution guide")
            page.mouse.move(box["x0"], box["y0"])
            page.keyboard.press("Alt+Z")
            page.wait_for_function(
                "expected => document.querySelector('#scene-text .imt-trans')?.textContent.includes(expected)", arg=expected)
        still(page, out / f"scene-{name}.png")
        page.close()


GALLERY_CAPTIONS = {
    "en": {"chat-agents": "Chat & Agents", "markdown-preview": "Markdown preview",
           "integrated-browser": "Integrated browser", "pdf-viewer": "PDF viewer"},
    "zh-cn": {"chat-agents": "Chat 与 Agents", "markdown-preview": "Markdown 预览",
              "integrated-browser": "内嵌浏览器", "pdf-viewer": "PDF 查看器"},
}


def gallery_tiles(lang, out):
    fonts = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
    font = ImageFont.truetype(str(fonts / ("msyhbd.ttc" if lang.startswith("zh") else "seguisb.ttf")), 28)
    pad, radius, supersample = 18, 14, 3
    (out / "gallery").mkdir(exist_ok=True)
    for name, caption in GALLERY_CAPTIONS[lang].items():
        shot = Image.open(out / f"scene-{name}.png").convert("RGBA")
        w, h = shot.size
        mask = Image.new("L", (w * supersample, h * supersample), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, mask.width - 1, mask.height - 1], radius * supersample, fill=255)
        shot.putalpha(mask.resize(shot.size, Image.LANCZOS))
        # Transparent side padding becomes the gap between two tiles; the mid-grey caption and outline
        # stay readable on both GitHub's light and dark themes.
        tile = Image.new("RGBA", (w + 2 * pad, h + 52), (0, 0, 0, 0))
        tile.alpha_composite(shot, (pad, 0))
        draw = ImageDraw.Draw(tile)
        draw.rounded_rectangle([pad, 0, pad + w - 1, h - 1], radius, outline=(128, 140, 152, 110), width=2)
        draw.text((pad + 4, h + 12), caption, font=font, fill=(118, 131, 144, 255))
        tile.save(out / "gallery" / f"scene-{name}.png", optimize=True)


def sidebar(lang, out):
    args = [sys.executable, str(ROOT / "tools" / "panel-test.py"), "--screenshot", str(out / "sidebar.png")]
    if lang.startswith("zh"):
        args.append("--zh")
    subprocess.run(args, check=True, env=os.environ)
    img = Image.open(out / "sidebar.png")
    # panel-test.py lays the sections out in three columns; this only guards against a runaway height.
    img.crop((0, 0, img.width, min(img.height, 3200))).save(out / "sidebar.png", optimize=True)


def main():
    args = sys.argv[1:]
    if len(args) > 1 or any(arg not in ("--scenes-only", "--gallery-only") for arg in args):
        raise SystemExit("Usage: screenshots.py [--scenes-only | --gallery-only]")
    scenes_only = "--scenes-only" in args
    targets = [("en", ROOT / "docs" / "images" / "en"), ("zh-cn", ROOT / "docs" / "images" / "zh-CN")]
    if "--gallery-only" in args:
        for lang, out in targets:
            gallery_tiles(lang, out)
        return
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True)
        for lang, out in targets:
            if not scenes_only:
                render(browser, lang, out)
            render_scenes(browser, lang, out)
            gallery_tiles(lang, out)
        browser.close()
    if not scenes_only:
        for lang, out in targets:
            sidebar(lang, out)
    for _, out in targets:
        for f in sorted(p for p in out.rglob("*") if p.is_file()):
            print(f"{f.relative_to(ROOT)}  {f.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
