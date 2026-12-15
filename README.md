# Translate Anywhere - VS Code Translator for Chat & Markdown

**English** | [简体中文](README.zh-CN.md)

**Read in VS Code. Translate right where you are.**

Select text and hover the red dot, or use a shortcut to translate a paragraph or the whole page. It works in **Chat and Agents**, **Markdown preview**, the **integrated browser** (including local HTML), other built-in pages, and extension views such as **PDF viewers**.

- **Words:** look up English and German words in the offline Chinese dictionaries.
- **Sentences and pages:** use an AI model or a free online service. Bring your own API key, use a VS Code model such as GitHub Copilot, or use a service without a personal key. Offline-only mode looks up words without sending text.
- **Your editor stays untouched:** nothing happens while you write code.

[Get started](#how-the-integration-works) · [See it in context](#see-it-in-context) · [Choose an engine](#translation-engines)

<picture><img src="docs/images/en/demo.gif" alt="Look up a word, translate a sentence, a paragraph and the whole page" width="100%"></picture>

> Inspired by the reading experience of the [Immersive Translate](https://chromewebstore.google.com/detail/immersive-translate-ai-we/bpoadfkcbjbfhfodiogcnhhhpibjhbnh) browser extension. Not affiliated with or endorsed by it. Images use the extension's real UI on simulated pages with example translations, not screenshots of actual VS Code windows.

## Features

- **Select & hover:** select text, then hover the red dot. Words use the offline dictionary when available; other text uses the selected engine. Click ☆ to save an entry to your vocabulary book.
- **Paragraph translation:** point at a paragraph and press **Alt+Z**; press again to remove the translation.
- **Full-page translation:** press **Alt+W** to translate the conversation, preview or page you are reading; press again to restore it. Show the translation only or both languages.
- **Other extensions too:** translate extension webviews, including dashboards, sidebar views and custom editors. Selectable PDF text can be looked up; invisible text layers are not translated in place.
- **Your choice of engine:** use AI, a free online service or the offline dictionary only. See [Translation engines](#translation-engines).
- **Markdown as preview:** make `.md` files open as a rendered preview with one click in the sidebar; click again to undo.
- **Your languages:** translate into 20 languages. The interface follows VS Code and is available in English, Simplified Chinese and German.

Both shortcuts are defaults and can be changed in the [sidebar](#settings-sidebar).

<details>
<summary><b>Where it works</b></summary>

Turn any surface off under **Where to translate…** in the sidebar footer.

| Surface | Includes |
| --- | --- |
| Markdown preview | The built-in preview. |
| Release Notes | Including the **In this update** contents. |
| Chat | Chat and the separate Agents window: welcome and empty states, responses, agent questions and their options, tool confirmations, banners and input notices. |
| Settings | Settings and Keyboard Shortcuts editors. |
| Extension pages | Extension details pages, and panels, sidebar views and custom editors of any extension that uses a webview. Invisible text layers (like the selectable text over a PDF page) can be looked up but are not translated in place. |
| Integrated browser | Local HTML and web pages opened in VS Code's integrated browser, including their frames. Click inside the intended frame before using a shortcut. |
| Welcome | Welcome page and walkthroughs. |
| Workbench UI | Chat Customizations (including Migrations), notifications, dialogs, hover cards, the Workspace Trust page and view messages. |

</details>

<details>
<summary><b>Shortcuts and full-page translation</b> (both shortcuts are customizable)</summary>

| Default | Action |
| --- | --- |
| **Alt+Z** | Translate or restore the paragraph under the mouse. |
| **Alt+W** | Translate or restore the whole page you are working in. |

- **Change them in the sidebar:** click a key under **Shortcuts & how to use** and press a new combination, such as `Ctrl+Shift+Y` or `F8`; Backspace turns a shortcut off. They are handled inside the page, so VS Code's *Keyboard Shortcuts* editor does not list them.
- **Alt+Z** acts on the paragraph under the mouse; full-page translation is triggered by its in-page shortcut (**Alt+W** by default, not a Command Palette command) and acts only on the single pane you most recently clicked or focused, leaving other editor groups, sidebars and webviews untouched. For workbench panes, moving focus to external command UI (the Command Palette, a menu, or a window/header toolbar) retains that last workbench pane for **Alt+W**, while clicking a toolbar or tab inside a different pane switches the target to that pane. Cross-origin webviews (Markdown preview, Release Notes, extension webviews) handle **Alt+W** inside their own frame and cannot be toggled remotely while focus is in workbench command UI—click back inside the webview first. Elsewhere the keys keep their VS Code meaning (`Alt+Z` still toggles word wrap in an editor). On macOS, Option works as Alt.
- They need the AI or online engine; offline-only mode looks up single words.
- **Translation only** replaces text in place, keeping links, inline code, icons and buttons as the page's own working elements. **Bilingual** adds a translated copy under each paragraph.
- Code blocks, inputs and text already in the target language are left alone. Paragraphs are translated as they scroll into view, including content that appears later.

</details>

## See it in context

From a Chat answer to a PDF, translation appears right where you are reading. Select an image to open it full size.

### Chat & Agents

Select a sentence to see its translation alongside the conversation.

[![Example Chat answer with a selected sentence and translation popup](docs/images/en/scene-chat-agents.png)](docs/images/en/scene-chat-agents.png)

### Markdown preview

Translate a paragraph in place while keeping the original visible.

[![Example Markdown preview with a translated paragraph](docs/images/en/scene-markdown-preview.png)](docs/images/en/scene-markdown-preview.png)

### Integrated browser

Read and translate local HTML pages and websites without leaving VS Code.

[![Example local HTML page in the integrated browser with a translation popup](docs/images/en/scene-integrated-browser.png)](docs/images/en/scene-integrated-browser.png)

### PDF viewer

Look up selectable text; invisible text layers are not translated in place.

[![Example PDF viewer with a selected word and dictionary popup](docs/images/en/scene-pdf-viewer.png)](docs/images/en/scene-pdf-viewer.png)

## Settings sidebar

Click the **文A** icon in the Activity Bar. Everything is in one panel:

<picture><img src="docs/images/en/sidebar.png" alt="Settings sidebar" width="100%"></picture>

- **Integration**: status, **Enable / Repair** and **Disable & Restore**.
- **Shortcuts & how to use**: record new shortcuts, **Try it on a sample page**, open Markdown as a preview by default. Click the red dot to change its size, color, border and shape, or use your own image.
- **Translation** and **AI engine** (or **Online translation**): engine, target language, full-page mode, provider, public/community model and optional MyMemory contact email.
- **Vocabulary** and **Offline dictionary**: saved entries with CSV export; dictionary status and a local file option.
- **Update notices**: patch releases stay silent. Major/minor feature releases show one concise bottom-right summary of the most important intervening patches, which can be dismissed with **Don't show again** and re-enabled from the sidebar footer; the same summary also appears quietly in the sidebar.

Every option except Secret Storage values (API keys and the optional MyMemory contact email) and online-service permissions is an ordinary VS Code setting that syncs with Settings Sync. All settings and commands are listed on the extension's **Features** tab in VS Code.

## Translation engines

Words found in the offline dictionary are always answered locally. Everything else goes to the one engine you choose under **Translation**; a failing engine never falls back to another service.

| Engine | Text goes to | You need | Choose it when |
| --- | --- | --- | --- |
| **AI** | A VS Code language model, or an AI provider you add a key for | GitHub Copilot or another VS Code model, or an API key | You want the best quality for sentences and pages. |
| **Online** *(default for new users; existing settings and prior default behavior are preserved)* | AI Horde (free community AI), Google Translate (experimental) or MyMemory | No personal API key; allow the service once | You want hosted translation without using your VS Code/personal AI account. |
| **Offline only** | Nowhere | Nothing | You only look up words, or must not send text anywhere. |

<details>
<summary><b>AI: VS Code models and API providers</b></summary>

**VS Code language models** (for example GitHub Copilot) need no key. Pick a model in the sidebar; the list matches the Chat model picker you use. The first translation asks for permission to use the model; if you dismissed that prompt, click **Allow access**. Until you pick a model, each request borrows a small, fast one and labels the result as temporary. **Test speed** times your models and marks those suited to translation as **Recommended**; requests to premium models count toward your Copilot premium-request quota.

With multiple VS Code windows, the authenticated bridge is focus-independent. If its owner exits, freezes or becomes an older build, another window checks the whole three-port owner ladder, verifies the candidate with an HMAC challenge, and takes over after the safety cooldown. Timeouts select a verified replacement for later requests; only read-only work or an explicit `503 moved` response is replayed. The old owner steps down when it resumes.

**API providers:** [OpenAI](https://platform.openai.com/api-keys), [Anthropic Claude](https://console.anthropic.com/settings/keys), [Google Gemini](https://aistudio.google.com/apikey), [DeepSeek](https://platform.deepseek.com/api_keys), [Alibaba Qwen](https://bailian.console.aliyun.com/?apiKey=1), [Moonshot Kimi](https://platform.moonshot.cn/console/api-keys), [Zhipu GLM](https://open.bigmodel.cn/usercenter/apikeys), [SiliconFlow](https://cloud.siliconflow.cn/account/ak), [OpenRouter](https://openrouter.ai/keys), [Groq](https://console.groq.com/keys), [Mistral AI](https://console.mistral.ai/api-keys), Ollama (local, no key) and **Custom** for any OpenAI-compatible endpoint (LM Studio, vLLM, a company gateway…).

- Set up everything inline in the sidebar: save or clear a password-style API key, show/hide it while editing, and see only a last-four masked hint after saving. Enter also saves. Keys are cleared from the webview immediately and remain only in VS Code's encrypted [Secret Storage](https://code.visualstudio.com/api/references/vscode-api#SecretStorage).
- Each provider remembers its own model and base URL. Switching providers restores those values; **Reset to default** removes an override.
- The sidebar fetches the provider's model catalog automatically at most once per provider per session (and on **Refresh**); you may still type any model ID. **Test connection** translates a tiny sample with a 15-second timeout and reports key, URL/model or network errors without echoing the key.
- **Codex, Claude Code and other agent extensions cannot be selected here** unless they register a VS Code `vscode.lm` chat-language-model provider. Agent/chat-session registrations are not callable language-model providers. Direct HTTP keys and models exposed through `vscode.lm` (for example GitHub Copilot or an LM-provider extension) work.

</details>

<details>
<summary><b>Online: AI Horde, Google Translate and MyMemory</b></summary>

- **AI Horde (free community AI)** is best for short selections. It uses an anonymous public API and a live catalog of translation-suited models, with **Best available** as the simple default. Volunteer workers receive the text; queues may exceed the 60-second total timeout, and long-passage quality can vary. Do not use it for confidential text or source code. It does not use your personal model, Copilot quota or API key.
- **Google Translate (experimental)** uses an unofficial endpoint that may stop working; corporate proxies often block it.
- **MyMemory** is a documented anonymous API with 5,000 characters per day; an optional contact email, stored only in VS Code Secret Storage, raises its documented allowance to 50,000.
- Each service needs one explicit local permission, which you can revoke. The popup and an inline paragraph now show **Allow & translate**; after that click, the original translation retries automatically and **Other engines?** opens the sidebar. Consent is shared across windows on the same machine.
- Details, privacy and limits: [docs/ONLINE-TRANSLATION.md](docs/ONLINE-TRANSLATION.md).

</details>

<details>
<summary><b>Offline dictionaries</b></summary>

- **English → Chinese:** [ECDICT](https://github.com/skywind3000/ECDICT), about 770,000 entries (15 MB).
- **German → Chinese:** derived from [HanDeDict](https://handedict.zydeo.net/), about 130,000 entries (3 MB), downloaded on the first German lookup.
- Dictionaries give Chinese definitions only; other target languages use the selected engine.
- They download once on first use and are verified with SHA-256. Without network access, install the `vscode-translate-anywhere-offline-<version>.vsix` package from [GitHub Releases](https://github.com/MusingZone/vscode-translate-anywhere/releases), or click **Choose file…** in the sidebar to use a local `dictionary.json.gz`. Behind a firewall, set `translateAnywhere.dictionary.downloadUrl` to an internal mirror.
- If a dictionary is still loading, an open offline/manual popup updates automatically when it is ready. Automatic Online/AI fallback still uses the selected engine and its existing permission.

</details>

## How the integration works

VS Code gives extensions no API to read selections or draw popups inside Chat, Release Notes, Settings or the built-in Markdown preview. So, **after you consent**, the extension adds a small script to VS Code's own UI files. Click **Enable / Repair** in the sidebar or **Enable…** in the welcome notification. Applying is safe and user-controlled:

1. **Recommended:** choose **Reload now** after any active Chat/Agent turn finishes. That activates every supported surface in the current window. The prompt warns that an active turn can be interrupted by a reload.
2. **If you need to keep working:** choose **Use a new window**. The same workspace opens with a fresh renderer while the current Chat stays untouched.
3. **Or postpone:** choose **Not now**. Newly opened webviews already use the updated files; Chat, Settings and Agents need a later reload or a fresh window.

- **Files changed:** `workbench.desktop.main.js` and `workbench.html`, the Agents window's `sessions.desktop.main.js` and `sessions.html` (where present), and the shared webview `index.html`. `product.json` is kept byte-for-byte pristine so old and new renderer windows can safely coexist. Integrated-browser translation uses VS Code's existing BrowserView/CDP service from the renderer and runs in a unique isolated world. The new integration never modifies `mainImpl.js` or `preload-browserView.js`; an upgrade restores any legacy patch in those files.
- **Reversible:** originals are backed up byte for byte, patches are applied atomically, and files changed by anyone else are never overwritten. **Disable & Restore** makes the integration inactive immediately and restores the disk. Newly opened webviews/windows are pristine; an already-loaded renderer can wait until its Chat/Agent turn is idle before reloading to unload the inactive code. No full application exit is required for the current architecture.
- **Sidebar resilience:** while integration is enabled, this extension's self-contained sidebar uses VS Code's worker-free webview mode. Other webviews (Markdown preview, Release Notes and other extensions) keep VS Code's own loading path and styles untouched.
- **Last reload for UI-only changes:** 1.1 installs a stable loader and therefore needs one final renderer reload. Later renderer updates are downloaded from the authenticated local bridge, HMAC-signature checked, imported from a Blob URL and hot-swapped while the UI is idle; the embedded runtime remains as the fallback. If Blob import is blocked, the extension reports `hotSwap: false` and requests a reload only for that case. VS Code's own extension-host restart still follows its normal **Restart Extensions** mechanism.
- **Automatic restart tip:** VS Code versions that expose `extensions.autoRestart` may enable it from the 1.1 notice; the extension never changes that setting silently. Otherwise set it manually if desired.
- **Survives VS Code updates:** the stable stub is reapplied automatically after VS Code replaces its installation files. Integrated-browser pages are discovered by the renderer, including later navigations and frames.
- **Administrator rights only when needed:** if you cannot write to the installation folder, each change asks once for confirmation (UAC, the macOS password dialog or polkit). No service or background elevated process is created.
- **Uninstalling** restores the files in VS Code's uninstall hook. New windows/webviews use the originals; reload an affected existing window later when its work is idle. If enabling needed administrator confirmation, click **Disable & Restore** before uninstalling.

<details>
<summary><b>Requirements</b></summary>

- Desktop VS Code 1.100 or newer on Windows, macOS or Linux. Not available in VS Code for the Web; in remote windows (SSH, WSL, containers) it runs locally.
- **macOS:** run VS Code from */Applications*; a copy started from *Downloads* or a disk image is read-only.
- **Linux:** Snap and Flatpak installations are read-only; use the `.deb`, `.rpm` or `.tar.gz` build.
- The local bridge uses port `17865`; if several users of one computer run VS Code at once, only the first one gets translations.

</details>

## Privacy and security

- **No telemetry.** The extension collects and sends no usage data.
- **Dictionary lookups are local.** The only dictionary network access is the one-time download.
- **AI translation** sends the selected text, or the paragraph or page being translated, only to the provider you chose. **Online translation** sends text only after you allow the service on this computer. AI Horde distributes the prompt to a volunteer worker; MyMemory may retain text and share it with translation partners. Do not send confidential text, source code or credentials to either service.
- Page translation sends visible text with short markers such as `<g1>…</g1>` in place of links and other inline elements. Link targets, code and setting IDs are not sent.
- Workbench and webview UI talk to the extension over `127.0.0.1:17865`, protected by a random per-installation token and an origin check. Integrated-browser requests are relayed by the trusted workbench through VS Code's existing BrowserView/CDP service. Page JavaScript runs outside the isolated world and receives neither Electron IPC, the bridge token nor the random relay capability; CDP requests are additionally checked against their isolated execution context, route and size.
- **Vocabulary** is saved on this computer and, when VS Code Settings Sync is on (with **Extensions** included), synced through your Settings Sync account to your other computers. It is never sent anywhere else.
- **Report Issue on errors** opens the existing sidebar Feedback card with a sanitized local error summary. You decide whether to **Open**, **Copy** or **Post** it; nothing is sent automatically. Unexpected errors of the extension itself during the current session are shown as a count of distinct unseen problems; opening the sidebar view takes you to the Feedback notice and clears the matching badges once you have seen it. The notice retains the problems until **Add to report** or **Ignore**. They stay in memory only; network outages, AI quota limits and cancellations are not counted. Use **Don't show badge** in the notice (or the `translateAnywhere.feedback.problemBadge` setting) to make the prompt passive, and **Turn on** in Feedback to restore it.

Details: [SECURITY.md](SECURITY.md) and [docs/ONLINE-TRANSLATION.md](docs/ONLINE-TRANSLATION.md).

## Troubleshooting

Start with the sidebar: the **Integration** status shows whether the integration is active, and errors appear right in the popup or under the paragraph.

| Symptom | Cause and fix |
| --- | --- |
| No red dot after selecting text | If the status is not **Active**, click **Enable / Repair**. Then choose **Reload now (recommended)** when the current Chat is idle, or **Use a new window** if the Chat must keep running. A webview can also be closed and reopened. If the status is active, the page type may be switched off under **Where to translate…**. Code editors are never covered, by design. |
| The popup shows an error | *Not authorized*: click **Allow access** under **AI engine**. Quota, model or network errors: choose another model or switch to the online engine. For API providers, check the key and **Base URL**. **Show log** has the details. |
| A shortcut does nothing | Point at a paragraph for **Alt+Z**, or click inside the pane you want to translate for **Alt+W** (full-page translation uses its in-page shortcut rather than a Command Palette command; code editors are ignored by design, and webviews need focus inside the webview frame). Check the key in the sidebar (empty means off). Offline-only mode translates single words only. |
| Translation is slow | Use a lightweight model: **Test speed** marks the fast ones suited to translation as **Recommended**. |
| Online translation fails | Google's endpoint is often unreachable in mainland China and behind some corporate proxies: switch to MyMemory or AI Horde. MyMemory allows 5,000 anonymous characters a day, or 50,000 with a contact email. AI Horde depends on volunteer workers; if it is slow or a long paragraph comes back untranslated, try again or pick another model. |
| A paragraph shows both languages in "translation only" mode | The engine dropped the paragraph's format markers, so it is shown bilingually to keep its links. Try another model or service. |
| Translation stopped after a VS Code update | The update replaced the integrated files. The extension reapplies them automatically; reopen affected webviews and load Chat/Settings in a new or reloaded window. If it reports *Installation changed outside this extension*, close windows still running an older version of the extension and click **Enable / Repair**. |
| Integrated browser translation cannot connect | Reload the affected browser page first. If it still fails, reload the VS Code window, run **Translate Anywhere: Show Status**, and check that integration is enabled. The renderer-only relay does not modify or require restarting VS Code's resident main process. |
| VS Code reports a corrupt installation | Run **Show Status** first. Since 1.0.0, patches keep `product.json` pristine, so an older Chat window can coexist with a new patched renderer. `overall: "patched"` plus `effectiveChecksumsMatch: true` is the expected applied state. If the status is `changed-outside` or `invalid`, use **Disable & Restore** or reinstall; do not dismiss it as a stale cache. |
| Markdown preview images, Release Notes or other webviews fail with `Could not register service worker` / `InvalidStateError` | VS Code's own webview cache in this profile is damaged; the extension does not alter those webviews. Quit VS Code completely (all windows, including the Agents window), rename or delete the `Service Worker` folder in the VS Code user-data folder that contains `User`, then start VS Code again. Do not delete settings or extension storage. |
| Enabling fails on macOS or Linux | That VS Code copy is read-only: on macOS, move it to */Applications*; for Snap or Flatpak, use the `.deb`, `.rpm` or `.tar.gz` build instead. |

Still need help? Open **Feedback** in the sidebar, or run **Translate Anywhere: Send Feedback** from the Command Palette.

## Feedback and support

- The **Feedback** section in the sidebar is collapsed until you open it. If an unseen extension problem exists, opening the sidebar view expands the section and scrolls to a localized problem notice once. First-time Enable reveals this sidebar once so you can see the AI/Online/Offline and dictionary state; it does not add a separate model-choice notification. Choose a type and, optionally, where it happened. **A few words are optional: choosing the items alone is fine.** You can review the attached diagnostics before anything leaves VS Code.
- **Open on GitHub** (default) opens a prefilled issue in your browser for you to review and submit. **Copy** puts the same text on the clipboard and sends nothing.
- A screenshot alone is fine too: open on GitHub, then paste or drop it into the issue. Check it for private information first; the extension neither reads your clipboard nor uploads images.
- If you are already signed in to GitHub in VS Code, **Post as &lt;account&gt;** can create the issue directly after a confirmation step. It reuses the session scopes VS Code already holds for GitHub Copilot, so no new permission is introduced; the token is used for that single request and never stored or logged.
- Attached diagnostics contain only version, platform, UI language, enabled surfaces, engine category and integrity state. No translated text, API keys, bridge tokens, workspace paths, model IDs, custom URLs or log contents. **Copy Sanitized Diagnostics for Feedback** copies the same summary.
- Detailed reports can still use the structured [bug and feature forms](https://github.com/MusingZone/vscode-translate-anywhere/issues/new/choose). Please do not include confidential text or secrets.
- For vulnerabilities, do not open a public issue; use [private vulnerability reporting](https://github.com/MusingZone/vscode-translate-anywhere/security/advisories/new).

## Contributing

Issues and pull requests are welcome at [github.com/MusingZone/vscode-translate-anywhere](https://github.com/MusingZone/vscode-translate-anywhere). See [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup, tests (`npm test`, plus headless UI tests in `tools/`) and how to add an interface language. Release history: [CHANGELOG.md](CHANGELOG.md).

If the extension helps you, a rating on the [Marketplace](https://marketplace.visualstudio.com/items?itemName=MusingZone.vscode-translate-anywhere&ssr=false#review-details) helps others find it.

## Credits

- English → Chinese dictionary: [ECDICT](https://github.com/skywind3000/ECDICT) by skywind3000, MIT License.
- German → Chinese dictionary: derived from [HanDeDict](https://handedict.zydeo.net/), CC BY-SA 3.0.
- See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## License

Extension code: [MIT](LICENSE.txt). The German–Chinese dictionary data (`data/dictionary-de.json.gz`) is licensed under [CC BY-SA 3.0](data/HanDeDict-LICENSE.txt).
