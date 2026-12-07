# Translate Anywhere - VS Code 划词翻译与全文翻译插件

[English](README.md) | **简体中文**

在 VS Code 里阅读时随手翻译：支持 **Chat 对话**、独立 **Agents 窗口**、**Markdown 预览**、**内嵌浏览器**（包括本地 HTML）等内置页面，以及**其他扩展**的页面和视图（Webview 面板、侧边栏视图、自定义编辑器，如 **PDF 查看器**）。划选文字后把鼠标移到小红点上即可查看翻译；也可以按快捷键翻译鼠标所在段落或整个页面，按键在[侧边栏](#设置侧边栏)中自行设定。

- **单词**：查离线词典。
- **短语、句子和整页**：交给你选择的引擎——AI 模型（通过 VS Code 使用 GitHub Copilot，或填写自己的 OpenAI、Claude、Gemini、DeepSeek、通义千问等 API Key）、无需个人 Key 的免费在线翻译，或者在仅离线模式下完全不发送。
- **不会改动代码编辑器**：写代码时完全不打扰。

> **首次发布整整一个月，1.0 正式版来了。** 这次底层改动不少。如果使用中遇到问题，欢迎通过侧边栏新加入的 **「反馈」** 区告诉我。我会认真查看并跟进。

<picture><img src="docs/images/zh-CN/demo.gif" alt="查单词、翻译句子、段落和整页" width="100%"></picture>

> 灵感来自浏览器扩展[沉浸式翻译](https://chromewebstore.google.com/detail/immersive-translate-ai-we/bpoadfkcbjbfhfodiogcnhhhpibjhbnh)的阅读体验，与其没有任何关联，也未获其认可。图片由扩展的真实界面在模拟页面上渲染，使用示例译文，并非真实 VS Code 窗口截图。

## 功能

| 功能 | 用法 |
| --- | --- |
| **划词悬停翻译** | 划选文字后把鼠标移到红点上。单词查离线词典，其余内容使用所选引擎。点击 ☆ 可收藏到生词本。 |
| **段落翻译** | 鼠标停在段落上按段落快捷键（默认 **Alt+Z**），再按一次移除译文。 |
| **全文翻译** | 按全文快捷键（默认 **Alt+W**）翻译当前所在的 Chat 对话、预览或页面，再按一次恢复原文。可选「仅译文」（默认）或「原文译文对照」。 |
| **其他扩展也能翻** | 支持扩展的 Webview 页面，包括仪表盘、侧边栏视图和自定义编辑器。PDF 中可选文字可以划词查询；不可见文字层不做原位翻译。 |
| **翻译引擎任你选** | AI、公开免费的在线翻译，或仅用离线词典。见[翻译引擎](#翻译引擎)。 |
| **Markdown 默认预览** | 在侧边栏一键让 `.md` 文件默认以渲染后的预览打开，再点一次即可撤销。 |
| **多语言** | 20 种目标语言；界面支持英文、简体中文和德文，默认跟随 VS Code。 |

### 使用场景

点击图片可查看大图。

| Chat 对话与 Agents 窗口 | Markdown 预览 |
| --- | --- |
| <a href="docs/images/zh-CN/scene-chat-agents.png"><img src="docs/images/zh-CN/scene-chat-agents.png" alt="示例 Chat 回答中划选句子并显示翻译弹窗" width="400"></a> | <a href="docs/images/zh-CN/scene-markdown-preview.png"><img src="docs/images/zh-CN/scene-markdown-preview.png" alt="示例 Markdown 预览中的原位段落翻译" width="400"></a> |
| 划选回答中的句子查看译文。 | 在预览中原位翻译段落。 |
| **内嵌浏览器：本地 HTML** | **PDF 查看器** |
| <a href="docs/images/zh-CN/scene-integrated-browser.png"><img src="docs/images/zh-CN/scene-integrated-browser.png" alt="示例内嵌浏览器本地 HTML 页面及翻译弹窗" width="400"></a> | <a href="docs/images/zh-CN/scene-pdf-viewer.png"><img src="docs/images/zh-CN/scene-pdf-viewer.png" alt="示例 PDF 查看器中划选单词并显示词典弹窗" width="400"></a> |
| 不离开 VS Code 阅读和翻译网页。 | 查询可选文字；不可见文字层不做原位翻译。 |

<details>
<summary><b>支持的页面</b></summary>

每类页面都可以在侧边栏底部的 **翻译范围…** 中单独关闭。

| 页面类型 | 范围 |
| --- | --- |
| Markdown 预览 | 内置的 Markdown 预览。 |
| Release Notes | 包括「In this update」目录。 |
| Chat | Chat 与独立 Agents 窗口：欢迎页与空白状态、回复、Agent 提问及其选项、工具确认、横幅与输入区提示。 |
| 设置 | 设置与键盘快捷方式编辑器。 |
| 扩展页面 | 扩展详情页，以及任何使用 Webview 的扩展的面板、侧边栏视图和自定义编辑器。不可见的文字层（如 PDF 页面上供划选的文字）可以划词查询，但不做原位翻译。 |
| 内嵌浏览器 | 在 VS Code 内嵌浏览器中打开的本地 HTML 和网页，包括其中的子框架。使用快捷键前请先点击目标框架。 |
| 欢迎页 | 欢迎页与演练（Walkthrough）。 |
| 工作台界面 | Chat 自定义编辑器（含迁移页）、通知、对话框、悬停卡片、工作区信任页与视图提示文字。 |

</details>

<details>
<summary><b>快捷键与全文翻译</b>（两个快捷键均可自定义）</summary>

| 默认快捷键 | 作用 |
| --- | --- |
| **Alt+Z** | 翻译或恢复鼠标所在段落。 |
| **Alt+W** | 翻译或恢复当前所在的整个页面。 |

- **在侧边栏修改**：在 **快捷键与用法** 中点击按键框，按下新的组合键即可，例如 `Ctrl+Shift+Y`、`F8`；按退格键关闭该快捷键。快捷键由页面内部处理，因此不会出现在 VS Code 的「键盘快捷方式」编辑器中。
- **Alt+Z** 作用于鼠标指向的段落；全文翻译由页面内快捷键（默认 **Alt+W**，非命令面板命令）触发，只作用于你最近点击或聚焦的单个窗格，不会波及其他编辑器组、侧边栏或 Webview。对于工作台窗格，焦点移到外部命令界面（命令面板、菜单或窗口/标题栏工具栏）时仍会保留该窗格作为 **Alt+W** 目标，而点击另一个窗格内部的工具栏或标签页会切换到该窗格；跨源 Webview（Markdown 预览、Release Notes、其他扩展 Webview）在自身框架内处理 **Alt+W**，焦点位于工作台命令界面时无法远程切换，需先点回 Webview 内部。在其他位置按键保持 VS Code 原有功能（例如 `Alt+Z` 在编辑器中仍是切换自动换行）。macOS 上 Option 键即 Alt。
- 需要 AI 或在线翻译引擎；仅离线模式只能查单词。
- **仅译文** 原地替换文字，链接、行内代码、图标和按钮仍是页面原有的元素，照常可用；**原文译文对照** 在每段下方加一份译文。
- 代码块、输入框以及已经是目标语言的文字不会翻译。段落滚动进入视野时才翻译，之后新出现的内容也会自动翻译。

</details>

## 设置侧边栏

点击活动栏中的 **文A** 图标，所有设置都在一个面板里：

<picture><img src="docs/images/zh-CN/sidebar.png" alt="设置侧边栏" width="100%"></picture>

- **界面集成**：状态、**启用 / 修复**、**禁用并恢复**。
- **快捷键与用法**：录制新快捷键、**在示例页面上试一试**、设置 Markdown 默认以预览打开。点击小红点可调整大小、颜色、边框和形状，也可以换成自己的图片。
- **翻译** 与 **AI 引擎**（或 **在线翻译**）：引擎、目标语言、全文翻译显示方式、服务商、公开社区模型、API Key 和可选 MyMemory 联系邮箱。
- **生词本** 与 **离线词典**：收藏的条目及 CSV 导出；词典状态与本地文件选项。

除 Secret Storage 中的值（API Key、可选 MyMemory 联系邮箱）和在线服务授权外，所有选项都是普通的 VS Code 设置项，可随设置同步。全部设置项和命令可在 VS Code 扩展页的 **功能**（Features）标签中查看。

## 翻译引擎

离线词典里查得到的单词始终在本地处理。其余内容交给你在 **翻译** 中选定的一个引擎；引擎出错时不会自动切换到其他服务。

| 引擎 | 文本发送到 | 需要 | 适合 |
| --- | --- | --- | --- |
| **AI**（默认） | VS Code 语言模型，或你填写了 Key 的 AI 服务商 | GitHub Copilot 等 VS Code 模型，或一个 API Key | 句子和整页翻译质量最好。 |
| **在线翻译** | AI Horde（免费社区 AI）、Google 翻译（实验性）或 MyMemory | 无需个人 API Key，只需授权一次 | 不想使用自己的 VS Code / 个人 AI 账号，又要在线翻译。 |
| **仅离线** | 不发送 | 无 | 只查单词，或文本不能外发。 |

<details>
<summary><b>AI：VS Code 语言模型与 API 服务商</b></summary>

**VS Code 语言模型**（例如 GitHub Copilot）无需 Key。在侧边栏选择模型，列表与你所用的 Chat 模型选择器一致。第一次翻译时会请求模型使用授权；如果错过了提示，点击 **授权使用** 即可。在你选择模型之前，每次请求临时借用一个小而快的模型，并在结果旁注明。**测速** 会测量你的模型，并把适合翻译的标为 **推荐**；对高级模型的请求会计入 Copilot 高级请求额度。

打开多个 VS Code 窗口时，翻译使用当前聚焦窗口的模型提供方。新版窗口会接管认证的共享翻译桥；如果旧版窗口无法交接，侧边栏会明确提示需要重载哪个窗口。

**API 服务商**：[OpenAI](https://platform.openai.com/api-keys)、[Anthropic Claude](https://console.anthropic.com/settings/keys)、[Google Gemini](https://aistudio.google.com/apikey)、[DeepSeek 深度求索](https://platform.deepseek.com/api_keys)、[阿里云通义千问](https://bailian.console.aliyun.com/?apiKey=1)、[月之暗面 Kimi](https://platform.moonshot.cn/console/api-keys)、[智谱 GLM](https://open.bigmodel.cn/usercenter/apikeys)、[硅基流动](https://cloud.siliconflow.cn/account/ak)、[OpenRouter](https://openrouter.ai/keys)、[Groq](https://console.groq.com/keys)、[Mistral AI](https://console.mistral.ai/api-keys)、Ollama（本地，无需 Key），以及适用于任何 OpenAI 兼容接口的 **自定义**（LM Studio、vLLM、各类中转/网关……）。

- 每个服务商都有一个轻量的默认模型；点击 **获取列表** 加载其他模型，也可以直接输入任意模型名。
- **API 地址** 用于代理、国际站或自建网关；「自定义」必须填写。
- API Key 按服务商分别保存在 VS Code 加密的 [Secret Storage](https://code.visualstudio.com/api/references/vscode-api#SecretStorage) 中，不写入 `settings.json`，也不随设置同步。

</details>

<details>
<summary><b>在线翻译：AI Horde、Google 翻译与 MyMemory</b></summary>

- **AI Horde（免费社区 AI）** 更适合短选段。它提供公开匿名接口和实时模型列表，直接选 **最佳可用模型** 最省事。文本会发送给志愿者 Worker；排队可能超过含等待时间在内的 60 秒上限，长段落质量也不稳定。请勿用于机密文本或源码，不会使用你的个人模型、Copilot 额度或 API Key。
- **Google 翻译（实验性）** 使用非正式接口，随时可能失效；公司代理网络下常被拦截。
- **MyMemory** 是正式的匿名接口，每天 5,000 字符；可选联系邮箱仅保存在 VS Code Secret Storage，可按其公开规则提高到每天 50,000 字符。
- 每个服务首次使用时需在本机授权一次，可随时撤销。AI 模式下找不到模型时，扩展会主动询问是否改用在线翻译。
- 详情、隐私与限制：[docs/ONLINE-TRANSLATION.md](docs/ONLINE-TRANSLATION.md)（英文）。

</details>

<details>
<summary><b>离线词典</b></summary>

- **英译中**：[ECDICT](https://github.com/skywind3000/ECDICT)，约 77 万词条（15 MB）。
- **德译中**：基于 [HanDeDict](https://handedict.zydeo.net/) 整理，约 13 万词条（3 MB），首次查德语单词时下载。
- 词典只提供中文释义；其他目标语言使用所选引擎。
- 首次使用时自动下载一次，并用 SHA-256 校验。无法联网时，可从 [GitHub Releases](https://github.com/MusingZone/vscode-translate-anywhere/releases) 安装 `vscode-translate-anywhere-offline-<版本>.vsix`，或在侧边栏点击 **选择文件…** 使用本地 `dictionary.json.gz`。网络受限时，可把 `translateAnywhere.dictionary.downloadUrl` 设为内网镜像。

</details>

## 界面集成的工作原理

VS Code 没有给扩展提供在 Chat、Release Notes、设置页或内置 Markdown 预览中读取选区、绘制弹窗的 API。因此**在你同意后**，扩展会向 VS Code 自身的界面文件加入一小段脚本。点击侧边栏的 **启用 / 修复** 或欢迎通知里的 **启用…**。整个过程由用户决定，且不会自动重载：

1. **推荐选择**：等当前 Chat/Agent 回合结束后点 **立即重载（推荐）**，让当前窗口所有支持页面完整生效。提示会简短说明：若仍有回合在运行，重载可能中断。
2. **现在不方便中断时**：选 **改用新窗口**。同一工作区会在新 renderer 中打开，而当前 Chat 继续不受影响。
3. **也可先不处理**：选 **暂不处理**。新打开的 Webview 已会使用新文件；Chat、设置页和 Agents 仍需稍后重载当前窗口或打开新窗口。

- **修改的文件**：`workbench.desktop.main.js` 和 `workbench.html`、Agents 窗口的 `sessions.desktop.main.js` 和 `sessions.html`（如有），以及共享 Webview 的 `index.html`。`product.json` 始终逐字节保持原样，因此旧 Chat renderer 和新集成 renderer 可以安全并存。内嵌浏览器翻译由渲染器通过 VS Code 现有 BrowserView/CDP 服务运行在独立隔离世界中。新集成不会修改 `mainImpl.js` 或 `preload-browserView.js`；升级时会还原其中可能存在的旧补丁。
- **可还原**：原始文件逐字节备份，修改以原子方式进行，绝不覆盖被他人改动过的文件。**禁用并恢复** 会立即停止集成并恢复磁盘；新打开的 Webview/窗口已经是干净状态。已经加载的 renderer 只剩惰性代码，可等 Chat/Agent 空闲后再重载卸载，不需要完整退出整个应用。
- **侧边栏防故障**：启用集成后，本扩展自包含的侧边栏使用 VS Code 的无 Service Worker 模式。其他 Webview（Markdown 预览、Release Notes 和其他扩展）保持 VS Code 原生的加载路径与样式，不做任何改动。
- **更新后自动恢复**：VS Code 更新后自动重新应用集成。Webview 页面只需重开；Chat 和设置页在新窗口或重载后的 renderer 中生效。内嵌浏览器会自动发现页面、后续导航和 iframe；通常只需重载受影响页面，不必重启 VS Code 主进程。
- **仅在必要时请求管理员权限**：如果你对安装目录没有写权限，每次修改会请求一次确认（UAC、macOS 密码对话框或 polkit）。不会创建服务或常驻的提权进程。
- **卸载**钩子会恢复原文件。新窗口和新 Webview 会使用原版；已受影响的旧窗口可等手头工作结束后再重载。如果启用时需要管理员确认，请先点击 **禁用并恢复** 再卸载。

<details>
<summary><b>系统要求</b></summary>

- 桌面版 VS Code 1.100 或更高版本，支持 Windows、macOS 和 Linux。不支持 VS Code 网页版；在远程窗口（SSH、WSL、容器）中运行在本机。
- **macOS**：请从「应用程序」文件夹运行 VS Code；从「下载」或磁盘映像直接运行的副本是只读的。
- **Linux**：Snap 与 Flatpak 安装是只读的，请改用 `.deb`、`.rpm` 或 `.tar.gz` 版本。
- 本地桥使用端口 `17865`；同一台电脑上有多个用户同时运行 VS Code 时，只有第一个用户能使用翻译。

</details>

## 隐私与安全

- **无遥测**：扩展不收集、不发送任何使用数据。
- **查词在本地完成**：唯一与词典相关的联网操作是一次性下载。
- **AI 翻译**只把划选的文字（或正在翻译的段落、页面）发送给你选择的服务商。**在线翻译**只有在你于本机授权后才会发送文本。AI Horde 会把提示词交给志愿者 Worker；MyMemory 可能保留文本并与翻译合作方共享。请勿发送机密文本、源码或凭据。
- 整页翻译发送的是可见文字，并在链接等行内元素的位置插入 `<g1>…</g1>` 这样的简短标记；链接地址、代码和设置项 ID 不会发送。
- 工作台与 Webview 通过 `127.0.0.1:17865` 与扩展通信，使用每次安装随机生成的令牌并校验请求来源。内嵌浏览器由受信任工作台通过 VS Code 现有 BrowserView/CDP 服务中转；网页 JavaScript 不在隔离世界内，拿不到 Electron IPC、桥接令牌或随机 relay capability。CDP 请求还会逐项校验隔离执行上下文、路由与大小。
- **生词本**保存在本机；开启 VS Code 设置同步（且勾选“扩展”）后，会通过你的设置同步账号同步到其他电脑，不会发往其他任何地方。

详见 [SECURITY.md](SECURITY.md) 与 [docs/ONLINE-TRANSLATION.md](docs/ONLINE-TRANSLATION.md)（英文）。

## 常见问题

先看侧边栏：**界面集成** 的状态说明集成是否已生效；出错时，原因会直接显示在弹窗或段落下方。

| 现象 | 原因与处理 |
| --- | --- |
| 划词后不出现红点 | 状态不是 **已启用** 时，点击 **启用 / 修复**。当前 Chat 空闲后优先选 **立即重载（推荐）**；必须保留当前回合时选 **改用新窗口**。Webview 也可单独关闭重开。已启用时，可能是 **翻译范围…** 中关闭了这类页面。代码编辑器按设计始终不翻译。 |
| 弹窗显示错误 | 「尚未授权」：在 **AI 引擎** 下点击 **授权使用**。额度、模型或网络错误：换一个模型，或改用在线翻译。使用 API 服务商时，检查 Key 和 **API 地址**。**查看日志** 中有详细信息。 |
| 按快捷键没反应 | 段落翻译（**Alt+Z**）请把鼠标移到段落上；全文翻译由页面内快捷键（默认 **Alt+W**，非命令面板命令）触发，请先点击要翻译的窗格（代码编辑器按设计忽略；Webview 需焦点位于其内部）。在侧边栏检查按键（为空表示已关闭）。仅离线模式只能查单词。 |
| 翻译很慢 | 改用轻量模型：**测速** 会把适合翻译的快速模型标为 **推荐**。 |
| 在线翻译失败 | 在中国大陆和部分公司代理网络下，Google 接口经常无法访问：改用 MyMemory 或 AI Horde。MyMemory 匿名每天 5,000 字符，设置联系邮箱后为每天 50,000 字符。AI Horde 依赖志愿者 Worker；若较慢或长段落原样返回，可重试或换一个模型。 |
| 「仅译文」模式下个别段落显示原文加译文 | 翻译引擎丢失了该段的格式标记，为保住原文链接而改为对照显示。可换一个模型或服务再试。 |
| VS Code 更新后翻译失效 | 更新替换了集成过的文件。扩展会自动重新应用：重开受影响的 Webview，Chat 和设置页在新窗口或重载后的窗口中生效。如果提示「Installation changed outside this extension」，关闭仍在运行旧版扩展的窗口，再点击 **启用 / 修复**。 |
| 内嵌浏览器翻译无法连接 | 先重载受影响的浏览器页面；若仍失败，再重载 VS Code 窗口，运行 **Translate Anywhere: Show Status** 并确认集成已启用。新的渲染器中继不会修改，也不要求重启 VS Code 的常驻主进程。 |
| VS Code 提示「安装已损坏」 | 先运行 **Show Status**。自 1.0.0 起补丁会保持 `product.json` 原样，所以旧 Chat 窗口可以和新集成 renderer 并存；`overall: "patched"` 配合 `effectiveChecksumsMatch: true` 是预期状态。若是 `changed-outside` 或 `invalid`，请运行 **禁用并恢复** 或重装 VS Code，不要当作陈旧缓存忽略。 |
| Markdown 预览图片、Release Notes 或其他 Webview 报 `Could not register service worker` / `InvalidStateError` | 这是当前配置下 VS Code 自身的 Webview 缓存损坏，扩展不会改动这些 Webview。请完全退出 VS Code（所有窗口，包括 Agents 窗口），把包含 `User` 的 VS Code 用户数据目录下的 `Service Worker` 文件夹改名或删除，再重新启动。不要删除设置或扩展存储。 |
| macOS 或 Linux 上无法启用 | 该 VS Code 副本是只读的：macOS 请移到「应用程序」文件夹；Snap 或 Flatpak 请改用 `.deb`、`.rpm` 或 `.tar.gz` 版本。 |

仍需要帮助？请展开侧边栏的 **反馈**，或从命令面板运行 **Translate Anywhere: 发送反馈**。

## 反馈与支持

- 侧边栏的 **反馈** 区默认折叠。选一个类型，也可以选一下发生在哪里。**文字内容可选；只完成这些选择也可以。** 附带的诊断信息可逐项查看，确认后才会离开 VS Code。
- **在 GitHub 打开**（默认）在浏览器中打开预填好的 Issue，由你检查后提交。**复制** 只把同样内容放到剪贴板，不发送任何东西。
- 只附一张截图也可以：在 GitHub 打开后，直接粘贴或拖入图片。请先检查是否含私人信息；插件不会读取剪贴板，也不会上传图片。
- 若已在 VS Code 中登录 GitHub，可用 **以 &lt;账号&gt; 发布** 在确认后直接创建 Issue。它复用 VS Code 为 GitHub Copilot 已持有的权限范围，不引入新的权限；令牌只用于这一次请求，不保存、不写日志。
- 附带的诊断只有版本、平台、界面语言、启用范围、引擎类型与完整性状态；不含翻译原文、API Key、桥接令牌、工作区路径、模型 ID、自定义 URL 或日志。命令面板中的 **复制脱敏诊断信息** 复制的是同一份内容。
- 需要详细排查时，仍可使用 GitHub 结构化的[缺陷报告与功能建议表单](https://github.com/MusingZone/vscode-translate-anywhere/issues/new/choose)。请不要包含机密内容。
- 安全漏洞不要公开提交，请使用[私密漏洞报告](https://github.com/MusingZone/vscode-translate-anywhere/security/advisories/new)。

## 参与贡献

欢迎在 [github.com/MusingZone/vscode-translate-anywhere](https://github.com/MusingZone/vscode-translate-anywhere) 提交 Issue 和 Pull Request。开发环境、测试（`npm test` 及 `tools/` 中的无头界面测试）和新增界面语言的方法请参阅 [CONTRIBUTING.md](CONTRIBUTING.md)（英文）。版本历史见 [CHANGELOG.md](CHANGELOG.md)。

如果这个扩展对你有帮助，欢迎在 [Marketplace](https://marketplace.visualstudio.com/items?itemName=MusingZone.vscode-translate-anywhere&ssr=false#review-details) 评分，让更多人找到它。

## 致谢

- 英汉词典：[ECDICT](https://github.com/skywind3000/ECDICT)（skywind3000，MIT 许可证）。
- 德汉词典：基于 [HanDeDict](https://handedict.zydeo.net/)（CC BY-SA 3.0）。
- 详见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

## 许可证

扩展代码：[MIT](LICENSE.txt)。德汉词典数据（`data/dictionary-de.json.gz`）采用 [CC BY-SA 3.0](data/HanDeDict-LICENSE.txt) 许可。
