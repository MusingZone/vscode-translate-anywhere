# Translate Anywhere - VS Code 划词翻译与全文翻译插件

[English](README.md) | **简体中文**

**在 VS Code 里阅读，就在当前页面翻译。**

划选文字后悬停在小红点上，或按快捷键翻译段落和整页。支持 **Chat 与 Agents**、**Markdown 预览**、**内嵌浏览器**（包括本地 HTML）等内置页面，以及 **PDF 查看器**等其他扩展的视图。

- **单词**：英文单词可通过离线英汉词典查询中文释义。
- **句子和整页**：使用 AI 模型或免费在线翻译。可填写自己的 API Key、使用 GitHub Copilot 等 VS Code 模型，也可使用无需个人 Key 的在线服务。仅离线模式只查单词，不发送文本。
- **不打扰代码编辑器**：写代码时不会触发翻译。

[开始使用](#设置侧边栏) · [查看使用场景](#使用场景) · [选择翻译引擎](#翻译引擎)

<picture><img src="docs/images/zh-CN/demo.gif" alt="查单词、翻译句子、段落和整页" width="100%"></picture>

> 灵感来自浏览器扩展[沉浸式翻译](https://chromewebstore.google.com/detail/immersive-translate-ai-we/bpoadfkcbjbfhfodiogcnhhhpibjhbnh)的阅读体验，与其没有任何关联，也未获其认可。图片由扩展的真实界面在模拟页面上渲染，使用示例译文，并非真实 VS Code 窗口截图。

## 功能

- **划词悬停翻译**：划选文字后悬停在红点上。有离线释义的单词查离线词典，其余内容使用所选引擎；点击 ☆ 可收藏到生词本。
- **语音朗读**　点击划词弹窗中原文或译文旁的扬声器即可朗读，再点一次停止，按 **Esc** 可关闭弹窗。在侧栏的 **翻译** 中取消勾选 **启用语音朗读（划词弹窗）** 可停止播放并隐藏两个按钮。朗读使用 Windows 的 System.Speech、macOS 的 `say` 或 Linux 的 `espeak-ng` / `espeak`，需要本机安装对应语言的语音包。朗读本身不会额外请求翻译或云端语音服务。
- **段落翻译**：鼠标停在段落上按 **Alt+Z**，再按一次移除译文。
- **全文翻译**：按 **Alt+W** 翻译当前所在的对话、预览或页面，再按一次恢复原文；可选「仅译文」或「原文译文对照」。
- **其他扩展也能翻**：支持扩展的 Webview，包括仪表盘、侧边栏视图和自定义编辑器。PDF 中可选文字可以划词查询；不可见文字层不做原位翻译。
- **翻译引擎任你选**：使用 AI、免费在线服务或仅离线词典，见[翻译引擎](#翻译引擎)。
- **Markdown 默认预览**：在侧边栏一键让 `.md` 文件默认以渲染后的预览打开，再点一次即可撤销。
- **多语言**：支持翻译成 20 种语言；界面语言跟随 VS Code。

以上是默认快捷键，均可在[侧边栏](#设置侧边栏)中修改。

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
- **Alt+Z** 作用于鼠标指向的段落；**Alt+W** 只作用于你最近点击的窗格，Markdown 预览、Release Notes 和扩展 Webview 需先点进其内部。在其他位置按键保持 VS Code 原有功能（例如 `Alt+Z` 在编辑器中仍是切换自动换行）。macOS 上 Option 键即 Alt。
- 需要 AI 或在线翻译引擎；仅离线模式只能查单词。
- **仅译文** 原地替换文字，链接、行内代码、图标和按钮仍是页面原有的元素，照常可用；**原文译文对照** 在每段下方加一份译文。
- 代码块、输入框以及已经是目标语言的文字不会翻译。段落滚动进入视野时才翻译，之后新出现的内容也会自动翻译。

</details>

## 使用场景

<p>
<a href="https://github.com/MusingZone/vscode-translate-anywhere/blob/main/docs/images/zh-CN/scene-chat-agents.png"><img src="docs/images/zh-CN/gallery/scene-chat-agents.png" width="49%" alt="Chat 与 Agents：划选句子并查看译文"></a>
<a href="https://github.com/MusingZone/vscode-translate-anywhere/blob/main/docs/images/zh-CN/scene-markdown-preview.png"><img src="docs/images/zh-CN/gallery/scene-markdown-preview.png" width="49%" alt="Markdown 预览：原位翻译段落"></a>
</p>

<p>
<a href="https://github.com/MusingZone/vscode-translate-anywhere/blob/main/docs/images/zh-CN/scene-integrated-browser.png"><img src="docs/images/zh-CN/gallery/scene-integrated-browser.png" width="49%" alt="内嵌浏览器：翻译本地 HTML 页面中的选中文字"></a>
<a href="https://github.com/MusingZone/vscode-translate-anywhere/blob/main/docs/images/zh-CN/scene-pdf-viewer.png"><img src="docs/images/zh-CN/gallery/scene-pdf-viewer.png" width="49%" alt="PDF 查看器：划选单词并查看离线释义"></a>
</p>

## 设置侧边栏

点击活动栏中的 **文A** 图标，所有设置都在一个面板里：

<picture><img src="docs/images/zh-CN/sidebar.png" alt="设置侧边栏" width="100%"></picture>

- **界面集成**：状态、**启用 / 修复**、**禁用并恢复**。
- **快捷键与用法**：录制新快捷键、**在示例页面上试一试**、设置 Markdown 默认以预览打开。点击小红点可调整大小、颜色、边框、形状和悬停触发距离（1–12 px，默认 3 px），也可以换成自己的图片。
- **翻译** 与 **AI 引擎**（或 **在线翻译**）：引擎、目标语言、全文翻译显示方式、服务商、公开社区模型、API Key 和可选 MyMemory 联系邮箱。
- **生词本** 与 **离线词典**：收藏的条目及 CSV 导出；词典状态与本地文件选项。
- **更新提示**：小修复静默更新；功能版本保留简短更新摘要。侧边栏关闭时，“在侧边栏查看”为主要操作，“反馈一下”只作次要选项，也可选择以后不再显示；侧边栏已打开时不重复弹提示。

除 Secret Storage 中的值（API Key、可选 MyMemory 联系邮箱）和在线服务授权外，所有选项都是普通的 VS Code 设置项，可随设置同步。全部设置项和命令可在 VS Code 扩展页的 **功能**（Features）标签中查看。

## 翻译引擎

离线词典里查得到的单词始终在本地处理。其余内容交给你在 **翻译** 中选定的一个引擎；引擎出错时不会自动切换到其他服务。

| 引擎 | 文本发送到 | 需要 | 适合 |
| --- | --- | --- | --- |
| **AI** | VS Code 语言模型，或你填写了 Key 的 AI 服务商 | GitHub Copilot 等 VS Code 模型，或一个 API Key | 句子和整页翻译质量最好。 |
| **在线翻译**（默认） | AI Horde（免费社区 AI）、Google 翻译（实验性）或 MyMemory | 无需个人 API Key，只需授权一次 | 不想使用自己的 VS Code / 个人 AI 账号，又要在线翻译。 |
| **仅离线** | 不发送 | 无 | 只查单词，或文本不能外发。 |

<details>
<summary><b>AI：VS Code 语言模型与 API 服务商</b></summary>

**VS Code 语言模型**（例如 GitHub Copilot）无需 Key。在侧边栏选择模型，列表与你所用的 Chat 模型选择器一致。第一次翻译时会请求模型使用授权；如果错过了提示，点击 **授权使用** 即可。在你选择模型之前，每次请求临时借用一个小而快的模型，并在结果旁注明。**测速** 会测量你的模型，并把适合翻译的标为 **推荐**；对高级模型的请求会计入 Copilot 高级请求额度。

打开多个 VS Code 窗口时，即使某个窗口关闭或长时间无响应，其他窗口也会自动接管，翻译不中断。

**API 服务商**：OpenAI、Anthropic、Gemini、DeepSeek、Qwen、Kimi、Zhipu、SiliconFlow、OpenRouter、Groq、Mistral、Ollama、**LM Studio** 和任何其他 OpenAI 兼容服务。

- 所有配置都在侧边栏内完成：密码框支持显示/隐藏、保存/清除；保存后仅显示最后 4 位掩码，输入框会立即清空，Enter 也可保存。Key 只保存在 VS Code 加密的 Secret Storage 中。
- 每个服务商分别记住模型和 API 地址；切换后会自动恢复，**恢复默认地址** 可清除覆盖值。
- 每个服务商每次会话最多自动获取一次模型列表，点 **刷新** 可重新获取，也可手工输入任意 ID。**测试连接** 和 **授权 AI 模型** 翻译同一段示例文本，使用正常翻译的 Token 上限，超时时间为 30 秒。如果模型在返回译文前达到 Token 上限，侧栏会说明原因，不会显示你的密钥。
- **Codex、Claude Code 及其他 Agent 扩展不能直接选作翻译模型**：只有通过 `vscode.lm` 注册了语言模型时才可用；仅注册 Agent/Chat Session 不会出现在语言模型 API 中。

</details>

<details>
<summary><b>在线翻译：AI Horde、Google 翻译与 MyMemory</b></summary>

- **AI Horde（免费社区 AI）** 更适合短选段。它提供公开匿名接口和实时模型列表，直接选 **最佳可用模型** 最省事。文本会发送给志愿者 Worker；排队可能超过含等待时间在内的 60 秒上限，长段落质量也不稳定。请勿用于机密文本或源码，不会使用你的个人模型、Copilot 额度或 API Key。
- **Google 翻译（实验性）** 使用非正式接口，随时可能失效；公司代理网络下常被拦截。
- **MyMemory** 是正式的匿名接口，每天 5,000 字符；可选联系邮箱仅保存在 VS Code Secret Storage，可按其公开规则提高到每天 50,000 字符。
- 每项服务在本机只需授权一次，之后可随时撤销。在弹窗或段落下方点击 **允许并翻译**，随后会自动重试翻译。
- 详情、隐私与限制：[docs/ONLINE-TRANSLATION.md](docs/ONLINE-TRANSLATION.md)（英文）。

</details>

<details>
<summary><b>离线词典</b></summary>

- **英译中**：[ECDICT](https://github.com/skywind3000/ECDICT)，约 77 万词条（15 MB）。
- 词典只提供中文释义；其他目标语言使用所选引擎。
- 首次使用时自动下载一次，并用 SHA-256 校验。无法联网时，可从 [GitHub Releases](https://github.com/MusingZone/vscode-translate-anywhere/releases) 安装 `vscode-translate-anywhere-offline-<版本>.vsix`，或在侧边栏点击 **选择文件…** 使用本地 `dictionary.json.gz`。网络受限时，可把 `translateAnywhere.dictionary.downloadUrl` 设为内网镜像。

</details>

## 界面集成的工作原理

VS Code 没有给扩展提供在 Chat、Release Notes、设置页或内置 Markdown 预览中读取选区、绘制弹窗的 API。因此**在你同意后**，扩展会向 VS Code 自身的界面文件加入一小段脚本。点击侧边栏的 **启用 / 修复** 或欢迎通知里的 **启用…**。整个过程由用户决定，且不会自动重载：

1. **推荐选择**：等当前 Chat/Agent 回合结束后点 **立即重载（推荐）**，让当前窗口所有支持页面完整生效。提示会简短说明：若仍有回合在运行，重载可能中断。
2. **现在不方便中断时**：选 **改用新窗口**。同一工作区会在新窗口中打开，而当前 Chat 继续不受影响。
3. **也可先不处理**：选 **暂不处理**。新打开的 Webview 已会使用新文件；Chat、设置页和 Agents 仍需稍后重载当前窗口或打开新窗口。

- **修改的文件**：`workbench.desktop.main.js` 和 `workbench.html`、Agents 窗口的 `sessions.desktop.main.js` 和 `sessions.html`（如有），以及共享 Webview 的 `index.html`。`product.json` 不会被修改。
- **本地桥接**：注入的界面通过本机回环地址与扩展宿主通信；请求需要每次安装生成的令牌并校验来源。服务窗口关闭或长时间无响应时，其他窗口可以接管。
- **内嵌浏览器**：翻译运行在隔离的浏览器上下文中，通过 VS Code 的 BrowserView 服务使用受限中继；网页本身不会拿到桥接令牌。
- **可还原**：原始文件逐字节备份，修改以原子方式进行，绝不覆盖被他人改动过的文件。**禁用并恢复** 会立即停止集成并恢复文件，已打开的窗口可在方便时再重载。
- **免重载更新**：之后的界面更新会在 VS Code 空闲时校验并原地生效，只有做不到时才会请求重载。
- **VS Code 更新后自动恢复**：VS Code 自身更新后，集成会自动重新应用。
- **仅在必要时请求管理员权限**：如果你对安装目录没有写权限，每次修改会请求一次确认（UAC、macOS 密码对话框或 polkit）。不会创建服务或常驻的提权进程。
- **卸载**时会恢复原文件。如果启用时需要管理员确认，请先点击 **禁用并恢复** 再卸载。

桥接认证与安全机制的详细说明见 [SECURITY.md](SECURITY.md)。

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
- 工作台与 Webview 通过 `127.0.0.1:17865` 与扩展通信，使用每次安装随机生成的令牌并校验请求来源。内嵌浏览器中的网页无法访问这条通道。
- **生词本**保存在本机；开启 VS Code 设置同步（且勾选“扩展”）后，会通过你的设置同步账号同步到其他电脑，不会发往其他任何地方。
- **错误报告不会自动发送**：扩展出现意外错误时，侧边栏会显示角标；在 **反馈** 中由你决定是否打开、复制或发布一份脱敏摘要。

详见 [SECURITY.md](SECURITY.md) 与 [docs/ONLINE-TRANSLATION.md](docs/ONLINE-TRANSLATION.md)（英文）。

## 常见问题

先看侧边栏：**界面集成** 的状态说明集成是否已生效；出错时，原因会直接显示在弹窗或段落下方。

| 现象 | 原因与处理 |
| --- | --- |
| 划词后不出现红点 | 状态不是 **已启用** 时，点击 **启用 / 修复**。当前 Chat 空闲后优先选 **立即重载（推荐）**；必须保留当前回合时选 **改用新窗口**。Webview 也可单独关闭重开。已启用时，可能是 **翻译范围…** 中关闭了这类页面。代码编辑器按设计始终不翻译。 |
| 弹窗显示错误 | 「尚未授权」：在 **AI 引擎** 下点击 **授权使用**。额度、模型或网络错误：换一个模型，或改用在线翻译。使用 API 服务商时，检查 Key 和 **API 地址**。**查看日志** 中有详细信息。 |
| 按快捷键没反应 | 段落翻译（**Alt+Z**）请把鼠标移到段落上；全文翻译（**Alt+W**）请先点击要翻译的窗格。在侧边栏检查按键（为空表示已关闭）。仅离线模式只能查单词。 |
| 翻译很慢 | 改用轻量模型：**测速** 会把适合翻译的快速模型标为 **推荐**。 |
| 在线翻译失败 | 在中国大陆和部分公司代理网络下，Google 接口经常无法访问：改用 MyMemory 或 AI Horde。MyMemory 匿名每天 5,000 字符，设置联系邮箱后为每天 50,000 字符。AI Horde 依赖志愿者 Worker；若较慢或长段落原样返回，可重试或换一个模型。 |
| 「仅译文」模式下个别段落显示原文加译文 | 翻译引擎丢失了该段的格式标记，为保住原文链接而改为对照显示。可换一个模型或服务再试。 |
| VS Code 更新后翻译失效 | 更新替换了集成过的文件。扩展会自动重新应用：重开受影响的 Webview，Chat 和设置页在新窗口或重载后的窗口中生效。如果提示「Installation changed outside this extension」，关闭仍在运行旧版扩展的窗口，再点击 **启用 / 修复**。 |
| 内嵌浏览器翻译无法连接 | 先重载受影响的浏览器页面；若仍失败，再重载 VS Code 窗口，运行 **Translate Anywhere: Show Status** 并确认集成已启用。 |
| VS Code 提示「安装已损坏」 | 先运行 **Show Status**。`overall: "patched"` 配合 `effectiveChecksumsMatch: true` 是预期状态。若是 `changed-outside` 或 `invalid`，请运行 **禁用并恢复** 或重装 VS Code，不要当作陈旧缓存忽略。 |
| Markdown 预览图片、Release Notes 或其他 Webview 报 `Could not register service worker` / `InvalidStateError` | 这是 VS Code/Chromium 的已知问题（[microsoft/vscode#125993](https://github.com/microsoft/vscode/issues/125993)）：运行中的 VS Code 不再接受 Webview 的 Service Worker，“重新加载窗口”无法消除。扩展只会检测到失败并给出说明，不改变这些 Webview 的行为。请完全退出 VS Code（所有窗口，包括 Agents 窗口）后重新启动；以管理员身份运行 VS Code 时更容易出现。只有完全重启后仍然出现时，才在 VS Code 关闭的状态下，把包含 `User` 的 VS Code 用户数据目录下的 `Service Worker` 文件夹改名或删除。不要删除设置或扩展存储。报错末尾的两个句号是 VS Code 自身文案造成的。 |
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
