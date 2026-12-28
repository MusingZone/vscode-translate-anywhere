# Changelog

All notable changes to this extension are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [1.3.0] - 2026-12-28

### Added
- Read the original text or translation aloud from the selection popup using local voices. The buttons are visible by default. Turn off `translateAnywhere.speech.enabled` in the sidebar or VS Code settings to stop playback and hide both buttons. Thanks to @dnffabs for PR #5.
- The original text is read in its detected language. The language comes from the translation engine when it reports one (Google, MyMemory), with a local script and keyword check as the fallback, so Latin-script text is not read by a system voice for another language. Playback stops when the popup hands over or the runtime steps down. These follow-up changes were made on the same PR.

## [1.2.2] - 2026-12-27

### Fixed
- The VS Code UI integration now recognizes integrity checks in newer and forked VS Code 1.107 bundles that use formatted declarations or nullish coalescing. Enabling or repairing no longer fails with an unsupported-layout error, and the original files remain unchanged if a layout is unsupported. Addresses issue #1, reported by @Hch0324; issue #2 was a duplicate. The fix was submitted in PR #4 by @MusingZone.
- **Test connection** now uses the same sample, output limit and 30-second timeout as **Authorize AI Model**. This prevents the former 24-token limit from cutting off reasoning models before they return a translation. The sidebar distinguishes output limits, empty responses and timeouts. Thanks to @dnffabs for PR #3.
- Runtime hot swaps now carry the current extension version and runtime hashes into the workbench and integrated-browser UI. An older embedded renderer no longer shows a false "updated, reload the window" toast after it has successfully loaded the newer runtime, while a genuinely failed hot swap still requests a reload.

## [1.2.1] - 2026-12-25

### Fixed
- Toasts such as "Page translation off", the red dot and the result panel no longer hide under VS Code's integrated browser or agent canvas. They now register as VS Code native-DOM overlays, so VS Code temporarily suspends the native WebContentsView and shows its screenshot beneath the DOM overlay. Original placement is preserved: the toast remains centered, the dot stays at the selection and the panel keeps its usual below/above placement.
- A paragraph or short selected sentence no longer stays in English when the AI model returns it untranslated. Sentence echoes, JSON/code-fence/reasoning envelopes and malformed output are validated before display and retried once with a stricter prompt. Unusable output is never cached and is shown as an explicit failure if the retry also fails. These checks cover VS Code language models, direct API providers and AI Horde.
- Rich answers preserve numbered inline tags and code-like linked identifiers such as `causal-evidence-gate`. Renamed tags (for example `<c1>` instead of `<g1>`) are mapped back and partial tag/JSON output is held while streaming, so links, formatting and identifiers are kept without leaking raw model syntax.

## [1.2.0] - 2026-12-21

### Fixed
- Hovering the red dot now opens the translation after a left-to-right selection. Hover handling no longer depends on Chromium emitting `pointerenter`; a configurable 3 px movement threshold avoids tiny jitter without requiring the pointer to leave and re-enter the dot. Double/triple-click selections keep the dot at the end of the clicked visual line, instead of jumping to the paragraph's final line or sitting over text in the middle.

### Changed
- The sidebar opens faster: it keeps its page while hidden, activates directly when its view is opened, renders the correct interface language and a cached state on the first load, lazy-loads model analysis, refreshes expensive state in parallel and serializes overlapping refreshes.
- Compatible updates no longer ask for a renderer reload just because files changed: reload is requested only for a first patch, a genuinely changed renderer stub/relay, a stale loaded window or a failed runtime hot swap.
- Feature-release notices keep a short summary of what changed, appear only while the Translate Anywhere sidebar is closed, and put "View in sidebar" before the secondary Share feedback action. The in-sidebar close control remains visible at narrow widths.
- When a Markdown preview or another webview fails with VS Code's "Could not register service worker: InvalidStateError…" error (a VS Code/Chromium bug, microsoft/vscode#125993, that only a full quit clears), the extension adds one short, non-actionable reminder. Webviews keep VS Code's own service-worker flow; static patch changes now invalidate older installations automatically so the diagnostic is not skipped after an upgrade.

## [1.1.1] - 2026-12-13

### Changed
- Patch releases no longer show intrusive version-update notifications. A later major/minor feature release now aggregates the most important localized patch highlights in one short message and keeps the same summary in the sidebar.

### Fixed
- Frozen bridge-owner sockets can no longer pause translations indefinitely. Healthy windows verify the full three-port ladder, elect the highest authenticated epoch, and move later work to the replacement without replaying completed provider errors, paid AI requests or non-idempotent mutations.
- Slow offline lookups no longer falsely say the dictionary is loading or leave the final definition gray and italic. A genuinely loading dictionary updates an open offline/manual popup automatically; unavailable dictionaries and timeouts are reported accurately.
- English and German dictionary workers recover after a crash or stalled request. Packaged dictionaries skip redundant entry counting, and a lookup that starts a download reports loading immediately instead of waiting 2.5 seconds.

### Security
- Alternate bridge ports now pass an unauthenticated nonce/HMAC challenge before receiving the shared bearer token or selected text, and a wrong-proof listener is never sent authenticated traffic.

## [1.1.0] - 2026-12-09

### Added
- **Online-first onboarding.** Fresh installations start with Google Online Translation. Existing 1.0.x users keep their previous behavior through an internal fallback marker; the extension never rewrites the user's engine setting. Popups and paragraph translations show a compact Allow & translate card and retry automatically after permission; each service keeps its separate revocable consent.
- **Inline AI provider setup.** HTTP providers now keep model and base URL profiles, support password-key save/clear with only a masked hint, auto-load model lists once per session, reset URLs to presets and run a small 15-second connection test. LM Studio is available as a local OpenAI-compatible preset.
- **Automatic cross-window bridge recovery.** A proof-authenticated three-port ladder lets a shared window take over a frozen owner with a stale-file election lock, load guard and cooldown. Renderers fail over to the highest-epoch verified owner and old owners step down.
- **Signed runtime hot swap.** A stable loader fetches and HMAC-verifies renderer modules from the local bridge, loads them from a Blob URL, disposes the previous runtime and falls back to the embedded copy. Runtime-only changes no longer patch VS Code's installation or ask for another window reload.

### Changed
- Every long-lived command-palette prompt is owned by one dismissible manager and closes on provider/engine changes, sidebar interaction or panel hiding. Sidebar provider switching no longer opens an API-key prompt.
- This is the final Translate Anywhere update that needs one window reload to install the stable renderer stub; later UI-only runtime updates can activate in place.
- Release notifications now offer **Don't show again** and can be re-enabled from the sidebar footer. The sidebar itself renders a lightweight loading illustration immediately instead of opening blank.

### Fixed
- VS Code model visibility is read from a verified `state.vscdb` snapshot instead of opening the live database, preventing `SQLITE_BUSY` contention with VS Code's own state writes while preserving the last valid values during an active write.
- The 770,238-entry offline dictionary now parses in an owned worker thread instead of the extension host. Bridge handover remains responsive, dictionary lookups return a proper loading state while parsing, and dictionary workers are terminated when a window steps down.

### Security
- Alternate bridge ports are challenged with nonce + port + owner epoch HMAC proofs before the shared token or selected text is sent. Runtime downloads are authenticated with a second body signature, and atomic shared-state writes protect thawed-owner overlap.

## [1.0.1] - 2026-12-09

### Added
- **First enable goes gently to the sidebar once.** After a successful first Enable, Translate Anywhere reveals its settings view so the user can see AI/Online/Offline choices, the model state and dictionary status. Upgraders and users who never enable are not interrupted; missing models are explained inline instead of by another notification.
- **Background failures are rate-limited.** Startup/auto-repair, dictionary, stale-window, browser and full-page background failures are quiet after one notice per code for 10 minutes, while failures of a direct user action still get one immediate response. The bridge-owner window is the only extension-host window that may raise cross-window background notices.
- **Report Issue from errors.** Lookup, AI and vocabulary failures now offer a localized Report action, while extension error notifications offer Report Issue and prefill the existing sidebar feedback card. Direct posting as the signed-in GitHub account is the primary action and still requires an explicit public-post confirmation; users without a VS Code GitHub account can sign in from that button. Error details are reduced to a stable code and sanitized text. **Nothing is sent until you choose Open, Copy or Post.**
- **Problems from the extension itself can be reported in one click.** Unexpected errors in the current session (failed commands, dictionary downloads, VS Code integration, internal bridge errors, browser connection and paragraph translation failures) are kept in memory and shown with a distinct-unseen-problem badge on the sidebar view and Feedback section. Opening the view takes you to the quiet problem notice; viewing it clears both badges without removing the report. **Add to report**, **Ignore** and **Don't show badge** are available there, and the `translateAnywhere.feedback.problemBadge` setting can turn the prompts back on. Network outages, AI quota limits and cancelled requests are not counted. The integrated-browser connection warning and failed paragraph translations also offer **Report Issue…**. Nothing is sent automatically.

### Fixed
- **Same-version local trials now hand over the bridge calmly.** A reinstalled 1.0.1 build uses the extension host's start time plus its runtime hash to replace an older trial owner deterministically, without ping-pong. A legacy owner that cannot understand the new request is left alone; hash-only differences no longer ask a freshly reloaded renderer to reload. Genuine package-version mismatches retain the existing 20-second warning.
- **The popup no longer hangs on "Looking up the offline dictionary…" right after a window opens.** When a window opens or takes over the bridge, the extension reloads the 770,000-entry dictionary; a lookup now waits at most 2.5 seconds, says the dictionary is still loading, and falls back to the selected AI or online engine instead of waiting about 10 seconds and showing an error. Not-ready answers are not cached.
- **Faster, quieter bridge recovery.** Status failures retry after about 1, 2, 4 and 8 seconds before returning to the normal poll, without overlapping requests; the integrated-browser warning still requires 30 seconds of continuous failure and disappears on recovery.
- **Transient bridge failures no longer fail lookups or vocabulary immediately.** Lookup, vocabulary and AI requests share a short connection retry budget, and a rejected selection lookup is reissued once before an error is shown.
- **Version handover no longer produces a stale UI flash.** A stale renderer warning appears only after the version mismatch persists for 20 seconds, and it is dismissed if the bridge and renderer match again.

## [1.0.0] - 2026-12-06

One month after its first public release, Translate Anywhere reaches 1.0. This release includes substantial changes under the hood, a key-free AI Horde option, and a simpler way to share feedback.

### Added
- **AI Horde, a key-free Online service.** Choose **Best available model** or pin a model from the live catalog. The service is clearly marked as community-powered: volunteer workers receive the text, queues can exceed the 60-second limit, and long texts are better handled by AI or another Online service. Leaked reasoning, double-encoded replies, untranslated echoes and damaged placeholder tags are rejected or repaired before display.
- **Optional MyMemory contact email.** Stored only in VS Code Secret Storage and sent only to MyMemory, it can raise that service's documented daily allowance from 5,000 to 50,000 characters.
- **A quiet feedback section in the sidebar.** It stays folded until needed. Choose a category, optionally add where it happened, and send it with or without a written description. **Open on GitHub** prepares an issue where you can also paste or drop a screenshot; **Copy** only copies the prepared report. Direct posting, when available, still requires a final confirmation. The Command Palette offers the same entry point.

### Changed
- **Integration is never reloaded behind the user's back.** After enabling or repairing it, the extension offers **Reload now (recommended)**, **Use a new window** to preserve an active Chat/Agent turn, or **Not now**.
- **The patch boundary is smaller.** VS Code's `product.json` stays byte-for-byte unchanged, patch records cover only files owned by this extension, and old and new renderer windows can coexist without a false corrupt-installation warning.
- **Online-service consent is in place.** The **Allow <service>** action sits next to that service's privacy statement; changing an engine or provider no longer opens a modal permission dialog.
- **AI Horde's catalog is curated and responsive.** Translation-oriented Qwen, Gemma, GLM, DeepSeek and Mistral models are preferred; uncensored, role-play and debug variants are excluded. The sidebar shows the last known catalog immediately and lets users refresh it separately.
- **The 1.0 notice stays out of the way.** Only users upgrading from 0.x see one short note, and it is not shown alongside a reload prompt. Fresh installs keep the normal welcome.

### Fixed
- **Disable & Restore takes effect immediately.** A full VS Code exit is no longer required; an already-loaded window can reload later, when the current Chat/Agent turn is idle.
- **Status reporting is clearer and read-only.** **Show Status** reports the installation state, validates backups and shows the effective checksum result without changing files.
- **Integrated-browser relay ownership is stable.** Opening another browser editor no longer replaces the relay, and an obsolete isolated world cannot remove or reclaim controls owned by its replacement.
- **Markdown Preview, Release Notes and other extension webviews stay on VS Code's native loading path and styles.** Only this extension's own sidebar opts into the worker-free fallback used to survive a damaged Service Worker cache.

## [0.10.0] - Integrated browser, stable relay and cross-window translation

### Added
- **Integrated-browser translation for local HTML and web pages.** Selection lookup, the paragraph shortcut (**Alt+Z**) and full-page translation (**Alt+W**) work inside VS Code's built-in BrowserView, including local files, navigations and page frames. The browser uses the same UI, dictionaries, vocabulary, online permission rules and AI engine as other supported surfaces.
- **Stable cross-window bridge ownership.** Translation no longer depends on which VS Code window is focused. One authenticated bridge owner serves the open windows, hands over only for a newer extension version, survives transient renderer reconnects, and continues in-flight or queued AI work while focus moves elsewhere.

### Changed
- **Renderer-only BrowserView transport.** The trusted workbench renderer uses VS Code's existing BrowserView/CDP service and installs the translation runtime in a unique isolated world. Page JavaScript receives neither Electron IPC, the bridge token nor the relay capability. The new architecture never modifies `mainImpl.js` or `preload-browserView.js`; upgrades restore any legacy patches in those files.
- **Hardened relay boundary.** Browser requests require the random isolated-world capability and a matching CDP execution context, use an exact route allow-list, cap requests at 8192 bytes, stream AI output and propagate cancellation. Unsupported BrowserView service layouts fail closed without affecting the rest of the integration.
- **Clearer recovery guidance.** Browser connection failures ask users to reload the affected page first, then the VS Code window if needed. No normal update or BrowserView repair restarts or modifies VS Code's Electron main process.
- Updated the English and Chinese READMEs, consent text, security policy and contributor guide to describe the renderer-only architecture and its recovery model.

### Fixed
- **AI translation across multiple windows.** The stable bridge owner continues serving while unfocused instead of returning a focus-handover error or waiting for another window to acquire the port. A configured model remains fixed to the owner's settings and never silently falls back.
- **Browser lifecycle stability.** Target discovery, navigations, frame loads, isolated-context teardown, repeated health checks, reconnects and aborts are handled without leaving duplicate popups or stranded streams.
- **Patch compatibility and rollback.** The patcher restores legacy main-process and preload modifications, validates the renderer's BrowserView service anchor once, preserves pristine hashes, and rejects externally changed files before writing.

### Verification
- `npm test`: 82/82 tests.
- `python tools/ui-dom-test.py`: selection, dictionary, AI, paragraph/full-page, strict CSP, iframe, bridge timeout/recovery, stable cross-window bridge and transient reconnect coverage.
- The renderer relay is tested against a real loopback bridge, including route/capability rejection, execution-context validation, AI streaming and cancellation.
- Real VS Code integration includes direct patch/restore, elevated maintenance, startup/relaunch and checksum verification, with assertions that `mainImpl.js` and `preload-browserView.js` remain byte-for-byte pristine.
- The Windows x64 0.10.0 lite trial passed physical one-click enable/automatic reload on VS Code 1.147, with `mainImpl.js` remaining pristine; it is now approved for release.

## [0.9.4] - Resilient settings sidebar

### Fixed
- **Avoid service-worker registration failures in the Translate Anywhere sidebar.** With UI integration enabled, the self-contained sidebar uses VS Code's worker-free webview mode, so it remains usable when the shared webview service worker cannot register. Other extensions' webviews are unchanged.

## [0.9.3] - Focused-pane full-page translation

### Fixed
- **Full-page translation stays scoped to the focused pane.** Full-page translation is triggered by its in-page shortcut (**Alt+W** by default, not a Command Palette command) and now tracks, queues and toggles each workbench pane root individually rather than every container matching a surface category, so invoking it in one pane (for example Copilot Chat next to a read-only Chat editor and an extension webview, or split Settings / Workbench UI panes) translates and restores only that pane and never leaks into adjacent editor groups, sidebars, dialogs or webviews—even when panes detach or virtualized list rows unmount and reattach while requests are queued or in flight.
- **Accurate pane targeting across external command UI, intra-pane toolbars and tabs.** Moving focus from a workbench content pane to external command UI (Command Palette, menus, window chrome, or header/external toolbars) preserves that last workbench pane for **Alt+W**, while clicking a toolbar inside a different content pane or clicking an editor tab/pane header selects that pane, and closing/detaching the last pane clears it instead of falling back to whichever pane is under the pointer. Unhandled key events forwarded from a focused webview or code editor never leak into workbench panes; cross-origin webview panes handle **Alt+W** directly inside their own frame and cannot be toggled remotely while focus is in workbench command UI.

## [0.9.2] - Chat customization migrations and workbench prose

### Fixed
- **Chat customization migration notices and the Chat Customizations editor.** The migration notice above the Chat input ("1 customization needs an update to keep working." and **Review Migrations**) and every page of the Chat Customizations editor (**Migrations**, **Agent Migration Recovery**, **Locations**, **Agents**, **Skills**, **Instructions**, **Prompts**, **Hooks**, **MCP Servers**, **Plugins**, **Tools**, **Models**, empty states and organization policy notices) can now be selected for lookup and translated by paragraph (**Alt+Z**) or full page (**Alt+W**).
- **Broader workbench selection and prose coverage.** Enabled workbench surfaces now override VS Code's default `user-select: none` on prose and controls without touching code editors, inputs, scrollbars or draggable items, and drag-selecting text on buttons, links or list/tree rows no longer triggers an accidental click while preserving normal clicks and keyboard activation.
- **Additional surface gaps closed:** Chat welcome/new-session views, onboarding/archive/goal/tip banners and v2 confirmations; Agents window get-started cards, disconnected empty states and connection diagnostics; Extension details **Features** / **Dependencies** / **Runtime Status** tabs; Welcome walkthrough step buttons and empty-recent prompts; **Keyboard Shortcuts** command names; dialog checkbox labels; Workspace Trust headings and folder descriptions; and sidebar view empty/welcome messages.

## [0.9.1] - Vocabulary sync

### Added
- **Vocabulary syncs across computers.** With VS Code Settings Sync turned on (with **Extensions** included), saved entries now follow your account to every computer, merged with what each one already has. Removing an entry on one computer removes it on the others; saving it again later brings it back. Entries saved before this version are uploaded the first time the new version starts.

### Changed
- Reorganized the English and Chinese READMEs (also the Marketplace page) around what readers need first: features, the settings sidebar, the three translation engines side by side, and how the integration works. Supported surfaces, shortcut details (both shortcuts are customizable), engine details and requirements are now collapsed. The quick start, uninstalling section and the long settings and commands tables are gone; VS Code lists every setting and command on the extension's **Features** tab.
- The sidebar screenshot shows the whole panel in three columns instead of a long strip.
- New demo GIF and screenshots: a short tour where each step translates the sentence that explains it. The GIF is rendered at twice the resolution with smoother pointer movement and an on-screen key badge.
- Troubleshooting is now a symptom-and-fix table covering the common problems.

## [0.9.0] - Translate inside other extensions

### Highlights
- **Translate inside other extensions.** Until now only VS Code's built-in pages were covered; pages from other extensions stayed untranslated. Selection, paragraph (Alt+Z) and full-page (Alt+W) translation now work in the webviews of every other extension: editor panels, sidebar views and custom editors, such as Update Companion or a PDF viewer. No per-extension list is involved; each page is recognised as an extension webview, and the **Extension pages** switch covers them all.
  - Paragraphs are found in any markup: text in plain containers or wrapped in `<span>`s, list items, long control labels such as a card title button, and wrapped prose shown in a `<pre>` without code. Code blocks, inputs, short control labels ("Save", "Generate now") and this extension's own sidebar stay unchanged, and page buttons keep working.
  - Works under strict Content Security Policies that allow no inline styles.
  - Invisible text layers (like the selectable text over a rendered PDF page) can be selected and looked up, but paragraph and full-page translation leave them alone.

### Changed
- Rewrote the English and Chinese READMEs (also the Marketplace page) to be shorter and easier to scan, with a table of supported surfaces, a shortcuts section and a privacy and security summary. Corrected stale details: the VS Code model setting is no longer filled in automatically, the sidebar button is **Test speed**, and the German dictionary setting is now listed.

## [0.8.3] - Superseded

Replaced by 0.9.0, which includes all of its changes and extends translation to every extension's webview.

## [0.8.2] - Chat question options

### Fixed
- Chat question options, answer summaries and tool-confirmation titles can now be selected for hover translation despite VS Code's default restrictions. Dragging to select no longer submits or toggles a control; normal clicks and keyboard selection still work.
- Paragraph and full-page translation now include Chat question options (single- and multi-select labels and descriptions), question messages, validation messages and answer summaries. Option numbers, selection state, checkboxes and freeform inputs stay intact.
- Include tool-confirmation titles and terminal explanations, plain-text setting descriptions and workbench hover text that were missing from paragraph translation.
- Full-page translation now includes a supported container's own text, not just its descendants, fixing skipped view messages and other direct-text containers. Overlapping containers are scanned only once; editor text and editor-attached hovers remain excluded.

## [0.8.1] - Repair after automatic updates

### Changed
- Refined Marketplace descriptions and keywords around Chat, Markdown, full-page and offline translation. The publisher website now has the extension icon as its favicon and logo, a canonical URL, social previews and structured application metadata.

### Fixed
- Updating while an older window is still running can discard the Agents window's patch records and reset its checksums, causing automatic integration to fail with "Installation changed outside this extension" and VS Code to report a corrupt installation. Repair now recovers those records only when the original backups match the verified original product checksums and no changes outside this extension's patch are present.

## [0.8.0] - Agents window, and the model list you actually see

### Added
- Works in the VS Code **Agents window** (the separate agent sessions window in VS Code 1.146+): hover/selection translation, paragraph (Alt+Z) and full-page (Alt+W) translation in its chat. The extension declares Agents window support, and the integration also patches the Agents window's page and scripts. Existing users get this with one reload after updating; VS Code versions without the Agents window are unaffected.

### Changed
- No translation model is chosen for you any more. Until you pick one, AI translation borrows a small, fast model for that request, labels the result *temporary model, choose yours in the Translate Anywhere sidebar* and points you to the model list once. Nothing is saved until you choose.

### Fixed
- The model list again matches the Chat model picker you actually use. Current VS Code stores the Copilot CLI (SDK) session choice under a new key, so the list fell back to the standard picker's older visibility: lightweight models such as GPT-6 Luna were missing, and mostly expensive ones remained. The new key is read and the old one still works. If neither exists, the list shows only models that are visible in every picker that could be in use, so a model you hid is never offered, and the output log says that VS Code did not record the active picker. Otherwise the log names the picker being followed.
- In the Agents window the model list now uses your model visibility (kept in application storage there) instead of listing every model.

## [0.7.2] - One reload after VS Code updates

### Fixed
- After a VS Code update, the extension could stay inactive and VS Code warned "Your Code installation appears to be corrupt", even after reloading. Reload Window reuses the renderer process, which kept running the old workbench scripts. Each patch now loads under new script URLs, so a single reload starts the extension.
- The sidebar no longer shows a loading spinner while the extension asks for consent, administrator permission or a reload. Activation no longer waits for these prompts.
- Updating the extension no longer re-patches VS Code and asks for another reload unless the injected UI actually changed.
- After an elevated (UAC) patch, the window reloads automatically instead of showing a second reload prompt.
- Backups left by earlier VS Code versions are removed.
- Windows that still run an outdated UI after patching are detected and offer a reload.

## [0.7.1] - Format-preserving full-page translation

### Changed
- The Marketplace name now starts with "翻译" (`翻译 Translate Anywhere · 划词翻译 · 全文翻译 · Select & Hover Translator`), and more search keywords were added, so Chinese-speaking users can find the extension more easily. The extension ID and settings are unchanged.
- README restructured: translation engines in one place, a section on how full-page translation keeps the page working, and a troubleshooting table.

### Fixed
- Full-page and paragraph translation no longer drop the page's structure. In Release Notes, Markdown previews, Chat, Settings and other pages, hyperlinks, clickable settings (such as `workbench.browser.enableRemoteProxy`), inline code, keys, icons, the Release Notes **In this update** contents, checkboxes and buttons now stay in place and keep working.
  - **Translation only** rebuilds each paragraph from the page's own elements, so page scripts keep working too (for example, the Release Notes contents still highlight the current section). Pressing the shortcut again restores the original nodes exactly.
  - **Bilingual** and **Alt+Z** show a translated copy that keeps the inline formatting. Links in the copy work, buttons and other controls forward to the original, and state such as the current contents entry follows the original. Copies never duplicate element IDs.
  - Inline elements are sent to the engine as numbered markers (`<g1>…</g1>`, `<x2/>`). Code, setting IDs and link targets are not sent. If an engine drops the markers, that paragraph falls back to bilingual display instead of losing its links.
- Short text placed directly in a `<div>` inside webviews (such as the **In this update** heading) is now translated.
- Definition lists, table cells, `<summary>` and figure captions are translated as their own paragraphs.

## [0.7.0] - Token-free online translation

### Added
- Translation engine selector: existing AI, token-free online translation, or offline dictionary only. Existing users retain AI; dictionary hits stay local.
- Google Translate (experimental unofficial endpoint) and MyMemory (documented anonymous API, 5,000 characters/day), shared by selection, paragraph and full-page translation.
- Per-service local consent/revocation, source-language selection, explicit privacy/quota warnings and no automatic fallback to another service or AI.
- UTF-8-safe request splitting, abortable bounded concurrency/queue, isolated case-sensitive cache and explicit network/quota/response errors.
- Research, setup and privacy guide in `docs/ONLINE-TRANSLATION.md`.
- Choosing **Online** (or switching service) immediately asks for that service's permission in the focused window; service, source language and permission now sit directly under the engine picker.
- Without any Copilot / VS Code language model, AI mode offers once per session to switch to free online translation, configure an AI API, or keep the dictionary only. Nothing is sent before the user confirms.

### Fixed
- After an update, a window still running an older version could keep owning the shared local bridge and answer every window's translations with its old code (for example, still using AI after **Online** was selected). A newer window now takes over the bridge through an authenticated `/handover` request; owners too old to support it trigger a warning and a sidebar notice to reload the other windows.
- MyMemory no longer refuses the default **Detect language** source; it uses MyMemory's `Autodetect` language pair.
- Google's intermittent HTTP 429/503 refusals (seen through shared corporate proxy exits) are retried up to twice on the same service with a short, cancellable backoff. All waits share one 3-second budget; a `Retry-After` longer than what remains ends the attempt instead of retrying early. Persistent refusals suggest switching to MyMemory; there is still no automatic fallback to another service or AI.

## [0.6.5] - No more Auto model

### Removed
- The **Auto** translation-model choice. Saved `@auto` settings are cleared and a visible lightweight model is chosen instead (or the sidebar asks you to choose). Run **Speed test** to get the AI-generated **Recommended** group.

### Fixed
- Copilot's own router model ("Auto", or Copilot Fusion in SDK Chat) is no longer listed or speed-tested. It can route to models you hid, and its cached details named a hidden model such as Claude Fable 5.1.

## [0.6.4] - Copilot SDK model visibility

### Fixed
- Follow the current Copilot Chat session's model visibility instead of always using the ordinary Chat list. Models hidden in Copilot SDK Chat no longer reappear through their native Copilot equivalents, and visible lightweight models are no longer lost to ordinary Chat's separate hidden list.
- Resolve SDK BYOK entries to their original callable providers while continuing to exclude session-only proxies and internal helper models.
- Refresh model visibility while the sidebar is open, including after switching Chat session types, without requiring a window reload.

## [0.6.3] - Model picker fixes

### Fixed
- Exclude session-only Chat models from the translation model picker and recognize their colon-separated visibility identifiers.
- Internal helper models can no longer be restored as configured translation choices; unavailable saved models are marked and disabled in the sidebar.

### Changed
- Clarified the README's reference to the browser Immersive Translate extension.

## [0.6.2] - Cheaper recommendations

### Fixed
- After a speed test, the **Recommended** group is only judged by a lightweight model (mini, haiku, flash, luna…). If none of your models is lightweight, nothing is asked and no Recommended group is shown, instead of falling back to the fastest model, which may be a premium one.

## [0.6.1] - Sidebar polish

### Added
- The extension's page in **Settings** now links to the sidebar: a tip on top, and **Set it in the sidebar** links on the shortcut, selection-dot, provider and model settings jump straight to the matching control. New command **Open the Sidebar**.
- Sidebar vocabulary shows the five latest entries and a **Show N more** toggle that unfolds the rest in place (scrollable, remembered). Beyond 100 entries a link opens the full list.

### Changed
- After a speed test, the **Recommended** group is picked by the fastest lightweight model you have, not by your configured (possibly premium) model.
- The speed-test tooltip explains that requests to premium models count toward your Copilot premium-request quota and that hidden models are skipped.
- Refreshed README screenshots for the new sidebar layout.

### Fixed
- Garbled characters (`??`) in several Chinese and German setting descriptions (selection dot, model) and in an English range.

## [0.6.0] - Smarter model choice and easier start

### Added
- **Shortcuts & how to use** section at the top of the sidebar explains select, paragraph (Alt+Z) and full-page (Alt+W) translation, with a **Try it on a sample page** button that opens a short practice page.
- When you select a long passage, the popup shows a one-line hint about the paragraph and full-page shortcuts, with a **Translate this paragraph** button. It appears at most three times and stops once you use a shortcut or dismiss it.
- **Open Markdown as preview**: one click makes `.md` files open as a rendered preview by default (easier to read and translate), with **Open as text again** to undo. Also offered once when you open a Markdown file as text.
- The sidebar vocabulary section shows your five most recent entries.
- New commands: **Try It on a Sample Page**, **Open Markdown Files as Preview by Default / as Text by Default**, **Choose Where to Translate**.
- **Customize the selection dot**: click the dot in the sidebar's Shortcuts section to change its size, color, border, opacity and shape with a live preview, or use your own image (PNG, JPG, GIF, WebP or SVG; large images are scaled down). Also available as the command **Customize Selection Dot** and as `translateAnywhere.dot.*` settings.

### Changed
- **Default model**: on a fresh install the extension picks a lightweight model you can see in VS Code's model picker (matched by tier and size words such as luna, haiku, flash, mini, so new versions are recognized without an update). If none matches, the sidebar asks you to choose. **Auto** is still available, but only when you select it.
- Models you hid in VS Code's **Language Models** view are no longer listed or picked, and neither are Copilot's internal helper models that VS Code never shows (for example "GPT-5.4 nano" used for dictation).
- **Recommended** models come from the speed test: after timing your models, one of your own models judges which of them are lightweight and suited to translation. Without such advice there is no Recommended group and models keep VS Code's order.
- **Speed test** is reliable now: it uses a realistic sentence, warms up each model once, times three rounds with limited parallelism and shows the median (and time to first words). It only runs when you click it.
- Sidebar order: Shortcuts before AI engine; Vocabulary before Offline dictionary. **Test AI** is replaced by an **Allow access** link shown only when the model is not authorized yet. Per-surface switches moved to **Where to translate…** in the footer.
- Chinese words in the Marketplace name, description and keywords so the extension is found by searching 翻译.

## [0.5.1] - Sidebar polish

### Changed
- **Test speed** shows its progress on the button, then names the fastest model with a one-click **Use it** link. The model list is sorted by measured speed, with the time in front of each name. Models you have not authorized yet are skipped instead of prompting.
- Sidebar sections can be collapsed, and the sidebar remembers which ones you closed. Errors now appear in a dismissible banner at the top.
- The sidebar only shows dictionaries that are relevant to you.
- Better discoverability in Marketplace search.

### Fixed
- Administrator confirmation and read-only installation messages showed `?` instead of Chinese and German text.
- **Select AI Model** for an API provider now continues to the authorization check after you pick a model.
- Shortcuts with the `` ` `` key (for example `` Alt+` ``) are accepted in Settings and in the sidebar recorder.
- Turning off the German dictionary setting takes effect without reloading the window.
- Settings no longer share a sort position, so their order is stable.
- Smaller wording fixes in Chinese messages and settings.

## [0.5.0] - macOS and Linux

### Added
- **macOS** (Apple Silicon and Intel) and **Linux** (x64, ARM64, ARMhf) support. The Marketplace now offers a package for every desktop platform.
- Administrator confirmation on every platform when the VS Code installation is not writable: UAC on Windows, the system password dialog on macOS, polkit (`pkexec`) on Linux. Files written while elevated are handed back to your user account.
- On Linux without a polkit agent, the error offers a **Copy Terminal Command** button with the equivalent `sudo` command.
- Clear messages for installations that cannot be modified: macOS App Translocation (VS Code started from Downloads or a disk image), Snap and Flatpak.
- An integration test that downloads the current VS Code Stable and patches, relaunches and restores it for real. CI runs it on Windows, macOS and Linux before every release.

### Changed
- The offline VSIX is now a single universal package, `vscode-translate-anywhere-offline-<version>.vsix`.

## [0.4.0] - German

### Added
- **German → Chinese dictionary.** German words are looked up offline in a dictionary derived from [HanDeDict](https://handedict.zydeo.net/) (CC BY-SA 3.0, about 133,000 headwords).
  - German is recognized from umlauts/ß or from the surrounding paragraph.
  - Plurals, umlaut plurals, verb endings, participles, *zu*-infinitives, superlatives and *ss*/*ß* spellings are reduced to the dictionary form.
  - The Marketplace build downloads it once (about 3 MB, SHA-256 verified, with mirrors) the first time you select a German word. The offline VSIX bundles it.
  - German sentences and paragraphs still go to AI, with a prompt that names the source language explicitly.
- **German interface** (`translateAnywhere.uiLanguage`: `de`): popup, sidebar, messages, settings and command titles.
- New setting `translateAnywhere.dictionary.german` and command **Download German–Chinese Dictionary**. The sidebar shows the German dictionary status.
- `CONTRIBUTING.md` with the development setup and a guide to adding an interface language.

### Changed
- The vocabulary Markdown export follows the interface language.
- German support stays out of the way for everyone else:
  - the interface language still follows VS Code's display language (English when it is not Chinese or German);
  - the German dictionary is only consulted, and only downloaded, when German is detected;
  - a word missed in a German context that has no umlauts falls back to the English dictionary.

### Fixed
- **Clicking anywhere closes the popup**, including clicks in another page. For example, a popup opened in Chat now closes when you click in a Markdown preview, and the reverse also works. Switching to another application still leaves it open.

## [0.3.0] - First Marketplace release

### Added
- **Settings sidebar** in the Activity Bar. It covers:
  - integration status;
  - target language and full-page mode;
  - AI provider and model drop-downs, API keys and an optional speed test;
  - dictionary status and actions, per-surface switches, a shortcut recorder and the vocabulary.
- **AI providers** besides VS Code language models: OpenAI, Anthropic Claude, Google Gemini, DeepSeek, Alibaba Qwen, Moonshot Kimi, Zhipu GLM, SiliconFlow, OpenRouter, Groq, Mistral, Ollama and any OpenAI-compatible endpoint. API keys are kept in VS Code Secret Storage.
- **Dictionary delivery options:**
  - automatic one-time download with mirror fallback (GitHub Releases, jsDelivr, raw.githubusercontent) and SHA-256 verification;
  - an offline VSIX with the dictionary bundled;
  - a local dictionary file (`translateAnywhere.dictionary.path`).
- New settings: `ai.provider`, `ai.apiModel`, `ai.baseUrl`, `dictionary.autoDownload`, `dictionary.path`, `dictionary.downloadUrl`.
- New commands: Select AI Provider, Set API Key, Download Dictionary, Use Local Dictionary File…, Use Default Dictionary, Show Log.
- Chinese README, screenshots and a demo GIF.

### Changed
- Publisher is now `MusingZone`. New icon.
- The Marketplace package no longer bundles the 15 MB dictionary; it is about 80 KB.
- After an AI translation, the popup button reads **Retranslate**.

### Fixed
- No red dot on extension details pages (README / changelog). These webviews are sandboxed without scripts, and timers scheduled on their window never ran.
- Selection translation now also works in Welcome walkthrough steps.
- No red dot in the Chat question box (shown when an agent asks you something), tool confirmations and input notices. These live in the Chat input area, outside the response list.
- New surface `workbenchUI` (on by default) adds notifications, dialogs, workbench hover cards, the Workspace Trust page and empty-view messages. The covered areas follow every workbench CSS rule that makes text selectable; text editors and editor hovers stay excluded.
- Full-page "translation only" mode showed list bullets on an empty line above the translated text.

## [0.2.0] - Initial version (not published)

### Added
- Select & hover translation in Chat, Markdown preview, Release Notes, Settings, Keyboard Shortcuts, extension details pages and the Welcome page. Text editors are never affected.
- Offline English → Chinese dictionary (ECDICT). Automatic AI translation for phrases, sentences, paragraphs and non-Chinese target languages.
- Paragraph translation (default `Alt+Z`) and full-page translation (default `Alt+W`). Both shortcuts are configurable, and full-page translation can be translation-only or bilingual.
- Vocabulary book with CSV export.
- Settings for target language (20 languages), UI language, per-surface switches, shortcuts and the AI model.
- Model picker that opens instantly, with an optional benchmark button.
- English and Simplified Chinese UI.
- Automatic restore of VS Code's files when the extension is uninstalled.
- Automatic reapplication after VS Code updates. A window reload is enough; no "corrupt installation" warning.
