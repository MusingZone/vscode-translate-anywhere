"""Headless check of the sidebar webview (src/panel.js): renders under its CSP, reflects state and posts the right messages.

Usage: py -3.13 tools/panel-test.py [--screenshot OUT.png] [--zh | --de]
"""
import json
import subprocess
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]

DUMP = r"""
const m = require('module'); const load = m._load;
m._load = (r, ...a) => r === 'vscode' ? {} : load(r, ...a);
const { SettingsPanel, STRINGS } = require(process.argv[1]);
const initial = process.argv[3] ? JSON.parse(process.argv[3]) : undefined;
process.stdout.write(SettingsPanel.prototype.html.call({}, STRINGS[process.argv[2]], initial));
"""

# A VS Code-like dark theme so the page renders as it does in the sidebar.
THEME = """
--vscode-font-family: 'Segoe UI', sans-serif; --vscode-font-size: 13px;
--vscode-foreground: #cccccc; --vscode-descriptionForeground: #9d9d9d; --vscode-errorForeground: #f85149;
--vscode-sideBar-background: #181818; --vscode-input-background: #313131; --vscode-input-foreground: #cccccc;
--vscode-input-border: #3c3c3c; --vscode-dropdown-background: #313131; --vscode-dropdown-foreground: #cccccc;
--vscode-dropdown-border: #3c3c3c; --vscode-button-background: #0078d4; --vscode-button-foreground: #ffffff;
--vscode-button-hoverBackground: #026ec1; --vscode-button-secondaryBackground: #313131;
--vscode-button-secondaryForeground: #cccccc; --vscode-button-secondaryHoverBackground: #3c3c3c;
--vscode-focusBorder: #0078d4; --vscode-textLink-foreground: #4daafc; --vscode-checkbox-background: #313131;
--vscode-checkbox-border: #3c3c3c; --vscode-sideBarSectionHeader-border: #2b2b2b; --vscode-panel-border: #2b2b2b;
--vscode-testing-iconPassed: #73c991; --vscode-charts-green: #89d185;
"""

INIT = """
window.__posted = [];
window.acquireVsCodeApi = () => ({ postMessage: m => window.__posted.push(m), getState() {}, setState() {} });
document.addEventListener('DOMContentLoaded', () => {
  // VS Code injects theme variables through CSSOM, which the panel CSP allows (unlike a style attribute).
  for (const decl of %s.split(';')) {
    const at = decl.indexOf(':');
    if (at > 0) document.documentElement.style.setProperty(decl.slice(0, at).trim(), decl.slice(at + 1).trim());
  }
  document.body.style.setProperty('background', 'var(--vscode-sideBar-background)');
});
""" % json.dumps(THEME)


def state(provider="vscode", lang="en"):
    from_providers = subprocess.run([node(), "-e", "const p=require(process.argv[1]).PROVIDERS;process.stdout.write(JSON.stringify(p))",
                                     str(ROOT / "src" / "providers.js")], capture_output=True, text=True, encoding="utf-8", check=True)
    presets = json.loads(from_providers.stdout)
    preset = presets.get(provider)
    return {
        "version": "0.3.0", "uiLanguage": lang, "problemBadgeEnabled": True,
        "integration": {"enabled": True, "status": "Active (VS Code 1.144.1)"},
        "targetLanguage": "zh-CN",
        "languages": [{"code": "zh-CN", "label": "简体中文"}, {"code": "zh-TW", "label": "繁體中文"}, {"code": "ja", "label": "日本語"}, {"code": "en", "label": "English"}],
        "fullPageMode": "translationOnly", "autoAI": True,
        "releaseLine": True,
        "releaseLineText": {
            "zh": "版本 1.2：侧边栏更快，红点悬停翻译更稳定。",
            "de": "Version 1.2: Schnellere Seitenleiste und zuverlässiger Rotpunkt-Hover.",
        }.get(lang, "Version 1.2: Faster sidebar and reliable red-dot hover."),
        "translationEngine": "ai", "releaseNotifications": True, "onlineProvider": "google", "onlineModelId": "", "onlineModels": [],
        "onlineModelsError": "", "hasMyMemoryEmail": False, "onlineSourceLanguage": "auto", "onlineAuthorized": False,
        "provider": provider,
        "providers": [{"id": "vscode", "label": {"zh": "VS Code 语言模型（Copilot 等）", "de": "VS Code-Sprachmodelle (Copilot…)"}.get(lang, "VS Code language models (Copilot…)")}]
        + [{"id": k, "label": v["label"]} for k, v in presets.items()],
        "vscodeModels": [
            {"id": "gpt-5-mini", "name": "GPT-5 mini", "detail": "copilot · gpt-5-mini", "timing": None, "recommended": True},
            {"id": "claude-haiku-4.5", "name": "Claude Haiku 4.5", "detail": "copilot · claude-haiku-4.5", "timing": None, "recommended": True},
            {"id": "claude-opus-4.8", "name": "Claude Opus 4.8", "detail": "copilot · claude-opus-4.8", "timing": None},
        ],
        "modelId": "", "modelAuthorized": None, "apiModel": "", "baseUrl": "", "benchmark": None,
        "providerDefaults": None if not preset else {"model": preset.get("model", ""), "baseUrl": preset.get("baseUrl", ""),
                                                      "keyUrl": preset.get("keyUrl", ""), "keyOptional": bool(preset.get("keyOptional"))},
        "hasKey": provider == "deepseek", "keyHint": "\u2022\u2022\u2022\u20221234" if provider == "deepseek" else "",
        "apiModels": ["deepseek-chat", "deepseek-reasoner"] if provider == "deepseek" else [], "apiModelsError": "",
        "dictionary": {"status": "ready", "entries": 770238, "kind": "downloaded", "path": "", "owner": True},
        "germanDictionary": {"status": "idle", "enabled": True},
        "surfaces": {"markdownPreview": True, "releaseNotes": True, "chat": True, "settings": True, "extensionPages": True, "welcome": True, "workbenchUI": True},
        "shortcuts": {"paragraph": "Alt+Z", "fullPage": "Alt+W"},
        "vocabularyCount": 12,
        "vocabularyRecent": [{"text": "serendipity", "phonetic": "ˌserənˈdɪpəti", "translation": "n. 意外发现珍奇事物的本领"},
                             {"text": "ephemeral", "phonetic": "ɪˈfemərəl", "translation": "adj. 短暂的"}]
        + [{"text": w, "phonetic": "", "translation": t} for w, t in [
            ("ubiquitous", "adj. 无处不在的"), ("meticulous", "adj. 一丝不苟的"), ("resilient", "adj. 有弹性的；能复原的"),
            ("pragmatic", "adj. 务实的"), ("ambiguous", "adj. 模棱两可的"), ("concise", "adj. 简明的"),
            ("idempotent", "adj. 幂等的"), ("latency", "n. 延迟"), ("deprecate", "v. 弃用"), ("throttle", "v. 节流")]],
        "markdownPreviewDefault": False,
        "dot": {"size": 7, "color": "#e5484d", "borderWidth": 1, "borderColor": "#ffffff", "opacity": 0.85, "shape": "circle", "hoverThreshold": 3, "icon": "", "iconName": ""},
    }


def node():
    import os, shutil
    found = os.environ.get("NODE") or shutil.which("node")
    if not found:
        raise SystemExit("node not found: put it on PATH or set NODE")
    return found


def html(lang, initial=None):
    args = [node(), "-e", DUMP, str(ROOT / "src" / "panel.js"), lang]
    if initial is not None:
        args.append(json.dumps(initial, ensure_ascii=False))
    out = subprocess.run(args, capture_output=True, text=True, encoding="utf-8", check=True)
    return out.stdout


def strings():
    code = "const m=require('module');const l=m._load;m._load=(r,...a)=>r==='vscode'?{}:l(r,...a);process.stdout.write(JSON.stringify(require(process.argv[1]).STRINGS))"
    out = subprocess.run([node(), "-e", code, str(ROOT / "src" / "panel.js")], capture_output=True, text=True, encoding="utf-8", check=True)
    return json.loads(out.stdout)


def main():
    args = sys.argv[1:]
    shot = args[args.index("--screenshot") + 1] if "--screenshot" in args else None
    lang = "zh" if "--zh" in args else "de" if "--de" in args else "en"
    page_html = html(lang)
    STRINGS = strings()
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True)
        page = browser.new_page(viewport={"width": 320, "height": 1180}, device_scale_factor=2 if shot else 1)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.add_init_script(INIT)
        page.route("https://panel.test/", lambda route: route.fulfill(status=200, content_type="text/html; charset=utf-8", body=page_html))
        page.goto("https://panel.test/", wait_until="domcontentloaded")
        post = lambda message: page.evaluate("m => window.postMessage(m, '*')", message)
        posted = lambda: page.evaluate("window.__posted.splice(0)")

        def wait(expression, timeout=5000):
            # Polled from here: Playwright's wait_for_function polls with eval, which the panel CSP blocks.
            for _ in range(timeout // 50):
                if page.evaluate(expression):
                    return
                page.wait_for_timeout(50)
            raise AssertionError("timed out waiting for " + expression + ("; page errors: " + repr(errors) if errors else ""))

        wait("window.__posted.some(function (m) { return m.type === 'ready'; })")
        assert page.is_visible("#initialLoading")
        assert page.locator(".loading-section").count() == 3
        assert page.inner_text(".loading-mark") == "文A"

        post({"type": "state", "state": state("vscode", lang)})
        wait("document.getElementById('version').textContent === 'v0.3.0'")
        posted()
        assert not page.is_visible("#initialLoading")
        assert page.is_visible("#releaseLine")
        assert page.locator("#releaseFeedback").count() == 0, "release notes must not hijack the user's next action"
        assert page.is_visible("#releaseClose")
        assert page.evaluate("document.getElementById('releaseLine').scrollWidth <= document.getElementById('releaseLine').clientWidth"), "release note must not overflow a narrow sidebar"
        page.uncheck("#showReleaseNotes")
        assert posted() == [{"type": "update", "key": "notifications.releaseNotes", "value": False}]
        assert not page.is_visible("#feedbackText")
        first_prefill = {"kind": "bug", "area": "browser", "text": "Error: ai-failed - demo failure\nWhat I was doing: "}
        post({"type": "state", "state": state("vscode", lang), "focus": "feedbackText", "prefill": first_prefill})
        wait("!document.getElementById('feedbackText').hidden && document.getElementById('feedbackSec').open")
        assert page.input_value("#feedbackText") == first_prefill["text"]
        assert page.input_value("#fbArea") == "browser"
        assert page.get_attribute("[data-kind='bug']", "aria-checked") == "true"
        assert page.inner_text("#fbStatus") == STRINGS[lang].get("fbPrefilled", STRINGS["en"]["fbPrefilled"])
        assert any(m.get("type") == "feedbackPrefilled" for m in posted())
        page.fill("#feedbackText", "Keep this user draft")
        post({"type": "state", "state": state("vscode", lang), "prefill": {"kind": "bug", "area": "selection", "text": "Error: lookup-failed - second failure\nWhat I was doing: "}})
        wait("document.getElementById('feedbackText').value.includes('second failure')")
        assert page.input_value("#feedbackText") == "Keep this user draft\nError: lookup-failed - second failure"
        posted()
        page.fill("#feedbackText", "")
        page.click("#feedbackSec > summary")
        page.click("#feedbackSec > summary")
        wait("window.__posted.some(m => m.type === 'feedbackInfo')")
        posted()
        page.click("[data-kind='praise']")
        page.select_option("#fbArea", "browser")
        assert page.input_value("#feedbackText") == ""
        assert not page.is_visible("#fbPost")
        page.click("#fbOpen")
        assert posted() == [{"type": "feedback", "action": "open", "kind": "praise", "area": "browser", "text": ""}]
        post({"type": "feedbackDone", "action": "open", "ok": True})
        wait("!document.getElementById('fbOpen').disabled")
        post({"type": "feedbackInfo", "diagnostics": "{}", "account": "example"})
        wait("!document.getElementById('fbPost').hidden")
        assert page.get_attribute("#fbPost", "class") == "primary"
        assert page.eval_on_selector("#fbButtons", "e => [...e.children].map(x => x.id)[0]") == "fbPost"
        page.click("#fbPost")
        assert posted() == [], "posting requires the inline public-issue confirmation"
        assert page.is_visible("#fbConfirm")
        page.click("#fbConfirmNo")
        assert not page.is_visible("#fbConfirm")
        problem_state = state("vscode", lang)
        problem_state["problems"] = {"count": 2, "total": 2, "unseenThrough": 7,
            "latest": {"code": "extension-error", "detail": "TypeError: x is undefined", "count": 3}}
        post({"type": "state", "state": problem_state})
        wait("!document.getElementById('fbProblems').hidden")
        assert page.inner_text("#fbBadge") == "2"
        friendly = STRINGS[lang].get("problemLabels", STRINGS["en"]["problemLabels"])["extension-error"]
        assert friendly in page.inner_text("#fbProblemsText") and "?3" in page.inner_text("#fbProblemsText")
        assert "extension-error" not in page.inner_text("#fbProblemsText")
        assert "extension-error - TypeError: x is undefined" == page.get_attribute("#fbProblemsText", "title")
        assert not page.is_visible("#fbBadgeOffLine")
        posted()
        page.focus("#fbProblemsUse")
        page.keyboard.press("Enter")
        assert posted() == [{"type": "reportProblem"}]
        page.click("#fbProblemsDisable")
        assert posted() == [{"type": "setProblemBadge", "enabled": False}]
        assert not page.is_visible("#fbBadge") and page.is_visible("#fbBadgeOffLine")
        off_state = state("vscode", lang)
        off_state["problemBadgeEnabled"] = False
        off_state["problems"] = {**problem_state["problems"], "count": 0}
        post({"type": "state", "state": off_state})
        wait("!document.getElementById('fbBadgeOffLine').hidden")
        assert page.is_visible("#fbProblems") and not page.is_visible("#fbBadge")
        page.click("#fbProblemsEnable")
        assert posted() == [{"type": "setProblemBadge", "enabled": True}]
        seen_state = state("vscode", lang)
        seen_state["problems"] = {**problem_state["problems"], "count": 0, "unseenThrough": 0}
        post({"type": "state", "state": seen_state})
        wait("document.getElementById('fbBadge').hidden")
        assert page.is_visible("#fbProblems") and not page.is_visible("#fbBadgeOffLine")
        page.click("#fbProblemsIgnore")
        assert posted() == [{"type": "dismissProblems"}]
        assert not page.is_visible("#fbProblems") and not page.is_visible("#fbBadge")
        post({"type": "state", "state": state("vscode", lang)})
        page.click("#feedbackSec > summary")
        posted()
        assert page.is_visible("#vscodeAI") and not page.is_visible("#httpAI")
        # Placeholder (no model chosen yet), two recommended, one other; there is no Auto choice.
        assert page.eval_on_selector("#modelId", "s => [...s.options].map(o => o.value)") == ["", "gpt-5-mini", "claude-haiku-4.5", "claude-opus-4.8"]
        assert page.eval_on_selector("#modelId", "s => s.value") == ""
        assert page.eval_on_selector_all("#modelId optgroup", "g => g.length") == 2
        assert page.is_visible("#chooseHint") and not page.is_visible("#accessInfo")
        no_model = state("vscode", lang)
        no_model["vscodeModels"] = []
        post({"type": "state", "state": no_model})
        wait("!document.getElementById('noModels').hidden")
        assert page.inner_text("#noModels") == STRINGS[lang].get("noModels", STRINGS["en"]["noModels"])
        post({"type": "state", "state": state("vscode", lang)})
        assert page.is_visible("#tryBtn") and page.is_visible("#mdSet") and not page.is_visible("#mdUndo")
        # Vocabulary: five shown, the rest folded inline; the full-list link only when the host sent fewer than exist.
        assert page.eval_on_selector_all("#vocabList li", "l => l.length") == 5 and "serendipity" in page.inner_text("#vocabList")
        assert page.is_visible("#vocabToggle") and "7" in page.inner_text("#vocabToggle") and not page.is_visible("#vocabMore")
        assert page.inner_text("#vocabBadge") == "12"
        page.click("#vocabToggle")
        assert page.eval_on_selector_all("#vocabList li", "l => l.length") == 12 and not page.is_visible("#vocabMore")
        assert page.inner_text("#vocabToggle") == STRINGS[lang].get("vocabShowLess", STRINGS["en"]["vocabShowLess"])
        many = state("vscode", lang)
        many["vocabularyCount"] = 130
        post({"type": "state", "state": many})
        wait("document.getElementById('vocabBadge').textContent === '130'")
        assert page.is_visible("#vocabMore") and "118" in page.inner_text("#vocabMore")
        page.click("#vocabMore")
        assert any(m.get("command") == "translateAnywhere.openVocabulary" for m in posted())
        page.click("#vocabToggle")
        assert page.eval_on_selector_all("#vocabList li", "l => l.length") == 5 and not page.is_visible("#vocabMore")
        post({"type": "state", "state": state("vscode", lang)})
        wait("document.getElementById('vocabBadge').textContent === '12'")
        # Shortcuts come before the AI engine, the vocabulary before the dictionary.
        order = page.eval_on_selector_all("details.sec", "d => d.map(x => x.dataset.sec)")
        assert order.index("shortcuts") < order.index("ai") < order.index("vocabulary") < order.index("dictionary"), order
        assert not page.query_selector("[data-key^='surfaces.']") and not page.query_selector("#testBtn")
        assert page.eval_on_selector("#scParagraph", "i => i.value") == "Alt+Z"
        assert "770" in page.inner_text("#dictText")
        assert page.is_visible("#deBox") == (lang == "de"), "German dictionary block shows only for a German UI"
        assert not page.is_visible("#speedInfo")
        if shot:
            # A configured, speed-tested model. The sections flow into three columns so the README picture is wide, not a tall strip.
            pretty = state("vscode", lang)
            pretty["version"] = "0.6.6"
            pretty["vscodeModels"][0].update(id="gpt-6-luna", name="GPT-6 Luna", detail="copilot · gpt-6-luna")
            pretty["modelId"] = "gpt-6-luna"
            pretty["modelAuthorized"] = True
            for model, ms in zip(pretty["vscodeModels"], (820, 1150, 3900)):
                model["timing"] = {"status": "ok", "median": ms, "first": ms // 2}
            post({"type": "state", "state": pretty})
            wait("document.getElementById('modelId').value === 'gpt-6-luna' && document.getElementById('version').textContent === 'v0.6.6'")
            page.set_viewport_size({"width": 3 * 320 + 2 * 32, "height": 1180})
            page.evaluate("""() => {
                const s = document.body.style;
                s.columnCount = '3'; s.columnGap = '32px'; s.columnRule = '1px solid rgba(128, 128, 128, 0.25)';
                for (const e of document.querySelectorAll('body > *')) { e.style.breakInside = 'avoid'; }
                const top = document.querySelector('details.sec').getBoundingClientRect().top;
                for (const e of document.querySelectorAll('body > *')) { if (Math.abs(e.getBoundingClientRect().top - top) < 4) e.style.borderTop = 'none'; }
            }""")
            page.mouse.move(0, 0)
            page.wait_for_timeout(200)
            bottom = page.evaluate("Math.max(...[...document.querySelectorAll('body > *')].map(e => e.getBoundingClientRect().bottom + window.scrollY))")
            page.screenshot(path=shot, clip={"x": 0, "y": 0, "width": 3 * 320 + 2 * 32, "height": bottom + 12}, full_page=True)
            page.evaluate("""() => {
                document.body.removeAttribute('style');
                for (const e of document.querySelectorAll('body > *')) { e.style.breakInside = ''; e.style.borderTop = ''; }
            }""")
            page.set_viewport_size({"width": 320, "height": 1180})
            post({"type": "state", "state": state("vscode", lang)})
            wait("document.getElementById('modelId').value === ''")
        posted()

        # Speed test: progress on the button, then the fastest model first with a one-click switch.
        page.click("#speedBtn")
        assert posted() == [{"type": "benchmark"}]
        s = state("vscode", lang)
        s["benchmark"] = {"done": 1, "total": 2}
        post({"type": "state", "state": s})
        wait("document.getElementById('speedBtn').textContent.includes('50%')")
        assert page.is_disabled("#speedBtn") and page.is_visible("#speedInfo")
        s["benchmark"] = {"done": 1, "total": 1, "phase": "advice"}
        post({"type": "state", "state": s})
        wait("document.getElementById('speedBtn').textContent.indexOf('%') < 0")
        assert page.inner_text("#speedBtn") == STRINGS[lang]["advising"]
        assert page.is_disabled("#speedBtn")
        s = state("vscode", lang)
        s["vscodeModels"] = [dict(s["vscodeModels"][1], timing={"status": "ok", "median": 820, "first": 410}),
                             dict(s["vscodeModels"][0], timing={"status": "unauthorized"}), s["vscodeModels"][2]]
        post({"type": "state", "state": s})
        wait("!document.getElementById('speedBtn').disabled")
        assert page.eval_on_selector("#modelId", "s => s.options[1].textContent").startswith("0.8s · Claude Haiku 4.5")
        assert "0.4s" in page.inner_text("#speedInfo"), "time to first words is shown"
        assert "Claude Haiku 4.5" in page.inner_text("#speedInfo") and page.eval_on_selector_all("#speedInfo div", "d => d.length") == 2
        page.click("#speedInfo [data-use]")
        assert posted() == [{"type": "update", "key": "ai.modelId", "value": "claude-haiku-4.5"}]
        assert STRINGS[lang]["recommendedPick"].split("{0}")[0] in page.inner_text("#speedInfo")
        # Without advice there is no "Recommended" group, just the models in VS Code's order.
        s = state("vscode", lang)
        s["vscodeModels"] = [dict(m, recommended=False) for m in s["vscodeModels"]]
        post({"type": "state", "state": s})
        wait("document.querySelectorAll('#modelId optgroup').length === 1")
        assert page.eval_on_selector("#modelId optgroup", "g => g.label") == STRINGS[lang]["model"]

        # Selection dot: the dot in the shortcuts list opens an editor with a live preview.
        assert not page.is_visible("#dotEditor")
        assert page.eval_on_selector("#dotPreview", "e => getComputedStyle(e).width") == "7px"
        page.click("#dotBtn")
        assert page.is_visible("#dotEditor") and page.get_attribute("#dotBtn", "aria-expanded") == "true"
        page.eval_on_selector("#dotSize", "e => { e.value = 20; e.dispatchEvent(new Event('input', {bubbles: true})); }")
        assert page.eval_on_selector("#dotStage", "e => getComputedStyle(e).width") == "20px", "preview follows the slider live"
        assert posted() == []
        page.eval_on_selector("#dotSize", "e => e.dispatchEvent(new Event('change', {bubbles: true}))")
        assert posted() == [{"type": "update", "key": "dot.size", "value": "20"}]
        page.eval_on_selector("#dotHoverThreshold", "e => { e.value = 6; e.dispatchEvent(new Event('input', {bubbles: true})); }")
        assert page.inner_text("#dotHoverThresholdOut") == "6 px"
        assert posted() == []
        page.eval_on_selector("#dotHoverThreshold", "e => e.dispatchEvent(new Event('change', {bubbles: true}))")
        assert posted() == [{"type": "update", "key": "dot.hoverThreshold", "value": "6"}]
        page.click(".swatch[data-color='#0090ff']")
        assert posted() == [{"type": "update", "key": "dot.color", "value": "#0090ff"}]
        page.select_option("#dotShape", "rounded")
        assert posted() == [{"type": "update", "key": "dot.shape", "value": "rounded"}]
        page.click("#dotPick")
        assert posted() == [{"type": "pickDotIcon"}]
        # A large image comes back to be scaled down to 64×64 here, then is saved.
        svg = "data:image/svg+xml;base64," + __import__("base64").b64encode(
            b'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="150"><rect width="300" height="150" fill="#0a0"/></svg>').decode()
        post({"type": "resizeIcon", "data": svg, "name": "logo.svg"})
        wait("window.__posted.length > 0")
        msg = posted()[0]
        assert msg["type"] == "setDotIcon" and msg["name"] == "logo.svg" and msg["data"].startswith("data:image/png;base64,"), msg
        s = state("vscode", lang)
        s["dot"] = dict(s["dot"], size=16, borderWidth=0, opacity=1, icon=msg["data"], iconName="logo.svg")
        post({"type": "state", "state": s})
        wait("!document.getElementById('dotRemove').hidden")
        assert page.is_visible("#dotThumb") and page.is_disabled("#dotShape")
        assert "url(" in page.eval_on_selector("#dotPreview", "e => getComputedStyle(e).backgroundImage")
        assert page.eval_on_selector("#dotPreview", "e => getComputedStyle(e).borderRadius") == "0px", "images are not clipped to a circle"
        page.click("#dotRemove")
        assert posted() == [{"type": "removeDotIcon"}]
        page.click("#dotReset")
        assert posted() == [{"type": "resetDot"}]
        page.click("#dotDone")
        assert not page.is_visible("#dotEditor")
        # The "Customize selection dot" command opens the editor through focus().
        post({"type": "state", "state": s, "focus": "dotEditor"})
        wait("!document.getElementById('dotEditor').hidden")
        posted()
        page.click("#dotDone")

        # Errors from commands appear in a dismissible banner at the top.
        post({"type": "error", "message": "Something failed"})
        wait("!document.getElementById('banner').hidden")
        page.click("#bannerClose")
        assert not page.is_visible("#banner")

        # Collapsing a section is remembered in the webview state.
        page.click("details[data-sec='shortcuts'] > summary")
        assert page.evaluate("document.querySelector(\"details[data-sec='shortcuts']\").open") is False
        page.click("details[data-sec='shortcuts'] > summary")
        posted()

        # A chosen but unauthorized model offers "Allow access"; Markdown preview already on offers the undo link.
        s = state("vscode", lang)
        s.update(modelId="claude-haiku-4.5", modelAuthorized=False, markdownPreviewDefault=True)
        post({"type": "state", "state": s})
        wait("!document.getElementById('accessInfo').hidden")
        assert page.eval_on_selector("#modelId", "s => s.options[0].value") == "gpt-5-mini", "no placeholder once a model is chosen"
        assert not page.is_visible("#chooseHint") and not page.is_visible("#mdSet") and page.is_visible("#mdUndo")
        page.click("#accessInfo a")
        assert posted() == [{"type": "command", "command": "translateAnywhere.authorizeAI"}]
        page.click("#mdUndo")
        assert posted() == [{"type": "command", "command": "translateAnywhere.openMarkdownAsText"}]
        page.click("#tryBtn")
        assert posted() == [{"type": "command", "command": "translateAnywhere.tryIt"}]
        page.click("footer [data-command='translateAnywhere.openSurfaceSettings']")
        assert posted() == [{"type": "command", "command": "translateAnywhere.openSurfaceSettings"}]

        # The extension can ask the panel to reveal the model picker (no matching default model).
        page.click("details[data-sec='ai'] > summary")
        posted()
        post({"type": "state", "state": state("vscode", lang), "focus": "modelId"})
        wait("document.activeElement && document.activeElement.id === 'modelId'")
        assert page.evaluate("document.querySelector(\"details[data-sec='ai']\").open")
        assert {"type": "focused", "target": "modelId"} in posted()

        # The German block also appears once a German word has been looked up.
        s = state("vscode", lang)
        s["germanDictionary"] = {"status": "ready", "entries": 133000, "kind": "downloaded", "enabled": True}
        post({"type": "state", "state": s})
        wait("!document.getElementById('deBox').hidden")

        page.select_option("#provider", "deepseek")
        assert posted() == [{"type": "update", "key": "ai.provider", "value": "deepseek"}]
        post({"type": "state", "state": state("deepseek", lang)})
        wait("!document.getElementById('httpAI').hidden")
        assert not page.is_visible("#vscodeAI")
        assert page.get_attribute("#apiModel", "placeholder") == "deepseek-chat"
        assert page.is_visible("#keyLink")

        page.fill("#apiModel", "deepseek-reasoner")
        page.press("#apiModel", "Tab")
        assert {"type": "update", "key": "ai.apiModel", "value": "deepseek-reasoner"} in posted()

        page.click("#fetchBtn")
        assert posted() == [{"type": "listModels"}]
        post({"type": "models", "models": ["deepseek-chat", "deepseek-reasoner"]})
        wait("document.querySelectorAll('#modelList option').length === 2")

        post({"type": "models", "error": "DeepSeek HTTP 401: invalid key"})
        wait("!document.getElementById('aiError').hidden")

        page.click("#keyLink")
        msgs = posted()
        assert msgs and msgs[0]["type"] == "external" and msgs[0]["url"].startswith("https://"), msgs

        page.fill("#apiKeyInput", "secret-1234")
        page.click("#saveKey")
        assert posted() == [{"type": "setKey", "provider": "deepseek", "key": "secret-1234"}]
        assert page.input_value("#apiKeyInput") == ""
        page.click("#keyEye")
        assert page.get_attribute("#apiKeyInput", "type") == "text"
        page.click("#clearKey")
        assert posted() == [{"type": "clearKey", "provider": "deepseek"}]
        assert page.inner_text("#keyState").endswith("1234")

        page.focus("#scParagraph")
        page.keyboard.press("Control+Shift+Y")
        assert posted() == [{"type": "update", "key": "shortcuts.paragraph", "value": "Ctrl+Shift+Y"}]
        page.keyboard.press("Backspace")
        assert posted() == [{"type": "update", "key": "shortcuts.paragraph", "value": ""}]
        page.keyboard.press("Alt+Backquote")
        assert posted() == [{"type": "update", "key": "shortcuts.paragraph", "value": "Alt+`"}]

        page.select_option("#fullPageMode", "bilingual")
        assert posted() == [{"type": "update", "key": "fullPage.mode", "value": "bilingual"}]

        s = state("deepseek", lang)
        s["dictionary"] = {"status": "downloading", "percent": 42, "received": 0, "path": "", "owner": True}
        post({"type": "state", "state": s})
        wait("document.getElementById('dictText').textContent.includes('42%')")
        assert not page.is_visible("#dictDownload")

        assert page.eval_on_selector("#translationEngine", "s => [...s.options].map(o => o.value)") == ["online", "ai", "offline"]
        page.select_option("#translationEngine", "online")
        assert posted() == [{"type": "update", "key": "translation.engine", "value": "online"}]
        s["translationEngine"] = "online"
        post({"type": "state", "state": s})
        wait("!document.getElementById('onlineSection').hidden")
        assert not page.is_visible("#aiSection")
        # The service and its permission sit directly under the engine picker, not in a later section.
        assert page.evaluate("""() => {
            const engine = document.getElementById('translationEngine'), box = document.getElementById('onlineSection');
            return box.closest('details') === engine.closest('details') && engine.nextElementSibling === box;
        }""")
        assert page.is_visible("#onlineAllow") and not page.is_visible("#onlineRevoke")
        assert page.eval_on_selector("#onlinePermission", "e => e.classList.contains('error')")
        assert page.evaluate("document.getElementById('onlineHint').compareDocumentPosition(document.getElementById('onlinePermission')) & Node.DOCUMENT_POSITION_FOLLOWING")
        assert page.locator("#onlineSection input[type=password]").count() == 0
        s["onlineProvider"] = "aihorde"
        s["onlineModels"] = [
            {"id": "Qwen/Qwen4-35B-A3B", "name": "Qwen/Qwen4-35B-A3B", "maxTokens": 16384},
            {"id": "Qwen/Qwen3.8-Flash-Next", "name": "Qwen/Qwen3.8-Flash-Next", "maxTokens": 3584},
        ]
        post({"type": "state", "state": s})
        wait("!document.getElementById('onlineModelBox').hidden")
        assert not page.is_visible("#onlineSourceBox")
        assert page.eval_on_selector("#onlineModelId", "s => [...s.options].map(o => o.value)") == [
            "", "Qwen/Qwen4-35B-A3B", "Qwen/Qwen3.8-Flash-Next"]
        page.click("#refreshOnlineModels")
        assert posted() == [{"type": "refreshOnlineModels"}]
        post({"type": "onlineModels", "models": [{"id": "Qwen/Qwen4-35B-A3B", "name": "Qwen/Qwen4-35B-A3B"}]})
        wait("!document.getElementById('refreshOnlineModels').disabled")
        page.select_option("#onlineModelId", "Qwen/Qwen4-35B-A3B")
        assert {"type": "update", "key": "online.modelId", "value": "Qwen/Qwen4-35B-A3B"} in posted()
        page.select_option("#onlineProvider", "mymemory")
        assert posted() == [{"type": "update", "key": "online.provider", "value": "mymemory"}]
        s["onlineProvider"] = "mymemory"
        s["onlineSourceLanguage"] = "en"
        post({"type": "state", "state": s})
        wait("document.getElementById('onlineSourceLanguage').value === 'en'")
        assert not page.eval_on_selector("#onlineSourceLanguage", "s => s.options[0].disabled"), "MyMemory supports auto detection"
        quota = "5.000" if lang == "de" else "5,000"
        assert page.is_visible("#myMemoryEmailBox") and quota in page.inner_text("#myMemoryEmailState")
        assert "50,000" in page.inner_text("#myMemoryEmailState") or "50.000" in page.inner_text("#myMemoryEmailState")
        assert "10" in page.inner_text("#setMyMemoryEmail")
        page.click("#setMyMemoryEmail")
        assert posted() == [{"type": "command", "command": "translateAnywhere.setMyMemoryEmail"}]
        s["hasMyMemoryEmail"] = True
        post({"type": "state", "state": s})
        wait("document.getElementById('setMyMemoryEmail').textContent.includes('Manage') || document.getElementById('setMyMemoryEmail').textContent.includes('管理') || document.getElementById('setMyMemoryEmail').textContent.includes('verwalten')")
        assert page.inner_text("#onlineAllow").startswith(STRINGS[lang].get("allowService", STRINGS["en"]["allowService"]).split("{0}")[0])
        page.click("#onlineAllow")
        assert posted() == [{"type": "command", "command": "translateAnywhere.authorizeOnline"}]
        s["onlineAuthorized"] = True
        post({"type": "state", "state": s})
        wait("!document.getElementById('onlineRevoke').hidden")
        assert page.eval_on_selector("#onlinePermission", "e => e.classList.contains('ok')")
        page.click("#onlineRevoke")
        assert posted() == [{"type": "command", "command": "translateAnywhere.revokeOnline"}]
        assert not page.is_visible("#staleCard")
        s["staleBridge"] = "0.6.5"
        post({"type": "state", "state": s})
        wait("!document.getElementById('staleCard').hidden")
        assert "0.6.5" in page.text_content("#staleCard")
        s["staleBridge"] = ""
        s["translationEngine"] = "offline"
        post({"type": "state", "state": s})
        wait("document.getElementById('autoAI').disabled")
        assert page.is_checked("#speechEnabled") and page.is_enabled("#speechEnabled")
        page.uncheck("#speechEnabled")
        assert posted() == [{"type": "update", "key": "speech.enabled", "value": False}]
        s["speechEnabled"] = False
        post({"type": "state", "state": s})
        wait("!document.getElementById('speechEnabled').checked")
        page.check("#speechEnabled")
        assert posted() == [{"type": "update", "key": "speech.enabled", "value": True}]
        assert not page.is_visible("#onlineSection") and not page.is_visible("#aiSection")

        cached_html = html(lang, state("vscode", lang))
        cached = browser.new_page(viewport={"width": 320, "height": 600})
        cached.on("pageerror", lambda e: errors.append(str(e)))
        cached.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        cached.add_init_script(INIT)
        cached.route("https://panel-cached.test/", lambda route: route.fulfill(status=200, content_type="text/html; charset=utf-8", body=cached_html))
        cached.goto("https://panel-cached.test/", wait_until="domcontentloaded")
        assert not cached.is_visible("#initialLoading"), "the embedded snapshot must render without waiting for the host"
        assert cached.inner_text("#version") == "v0.3.0"
        cached.close()
        browser.close()
    assert not errors, errors
    print("PANEL TEST PASSED", lang)


if __name__ == "__main__":
    main()
