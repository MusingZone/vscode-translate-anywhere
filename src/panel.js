'use strict';
const vscode = require('vscode');
const crypto = require('node:crypto');

const STRINGS = {
  en: {
    integration: 'Integration', active: 'Active', off: 'Not enabled', enable: 'Enable / Repair', disable: 'Disable & Restore',
    shortcuts: 'Shortcuts & how to use', selectTitle: 'Select text', selectHint: 'then point at the red dot for a dictionary or AI translation',
    paragraph: 'Paragraph under the mouse', paragraphHint: 'translation appears in place; press again to restore',
    fullPage: 'Whole page', fullPageHint: 'translates the page you are reading; press again to switch back',
    shortcutHint: 'Click a key to record a new combination; Backspace turns it off.',
    worksIn: 'Works in Chat, Markdown preview, Release Notes, Settings and extension pages.', tryIt: 'Try it on a sample page',
    dotEdit: 'Customize', dotEditTitle: 'Change the size, color or image of the dot', dotHeading: 'Selection dot', dotSample: 'Select some text',
    dotSize: 'Size', dotColor: 'Color', dotBorder: 'Border', dotOpacity: 'Opacity', dotShape: 'Shape', dotCircle: 'Circle', dotRounded: 'Rounded square',
    dotHoverThreshold: 'Hover distance',
    dotImage: 'Image', dotUseImage: 'Choose image…', dotChangeImage: 'Change…', dotRemoveImage: 'Remove',
    dotImageHint: 'PNG, JPG, GIF, WebP or SVG. A square icon with a transparent background looks best; it is scaled to the size above (16–24 px works well).',
    dotImageBad: 'This image could not be read. Try a PNG or SVG file.', dotReset: 'Reset to default', done: 'Done',
    mdOff: 'Markdown files open as source text. Open them as a preview to read and translate them comfortably.',
    mdOn: 'Markdown files open as a preview.', mdSet: 'Open Markdown as preview', mdUndo: 'Open as text again',
    translation: 'Translation', target: 'Target language', pageMode: 'Whole-page translation shows', translationOnly: 'Translation only',
    bilingual: 'Bilingual (original + translation)', autoAI: 'Automatically translate dictionary misses with the selected engine',
    speechEnabled: 'Enable read-aloud buttons in the selection popup',
    engine: 'Translation engine', engineAI: 'AI (existing models / API)', engineOnline: 'Online (free, no personal key)', engineOffline: 'Offline dictionary only',
    online: 'Online service', sourceLanguage: 'Source language', detectLanguage: 'Detect automatically',
    aiHordeOnline: 'AI Horde (free community AI)', googleOnline: 'Google Translate (experimental)', mymemoryOnline: 'MyMemory (daily quota)',
    onlineModel: 'AI model', onlineBestModel: 'Best available model (automatic)', refreshModels: 'Refresh', onlineTokens: 'tokens',
    onlineModelHint: 'Only translation-suited Qwen, Gemma and similar active models are listed.',
    aiHordeHint: 'Best for short selections. AI Horde uses volunteer workers, so queues may exceed the 60-second total limit and long passages can vary in quality. Workers receive your text—do not send confidential material. No personal key is needed, and another service is not tried automatically.',
    onlineHint: 'Text goes directly to Google. The endpoint is unofficial, can stop or be rate-limited, and query URLs may be logged. Do not send confidential text or code.',
    myMemoryHint: 'Your optional email is sent with every MyMemory request, stored only in Secret Storage and not synced. Submitted text may be retained and shared; do not send confidential material.',
    contactEmail: 'Daily quota boost', contactEmailSaved: 'Enabled: 50,000 characters/day', contactEmailMissing: '5,000 characters/day now · 50,000 with email',
    contactEmailHint: 'Add a valid contact email to use MyMemory’s documented 10× quota. No shared key is used.',
    setContactEmail: 'Add email for 10× quota', clearContactEmail: 'Manage saved email',
    onlineAllow: 'Allow this service', allowService: 'Allow {0}', onlineRevoke: 'Revoke permission',
    onlineAllowed: 'Allowed on this device', onlineBlocked: 'Not allowed yet. Nothing is sent online until you click the Allow button below.', onlineIntro: 'Online / Google is ready as the out-of-box choice. Nothing is sent until you allow it below.',
    staleBridge: 'Another window running version {0} will be replaced automatically. If every ladder port is occupied, reload the stale window or restart VS Code.',
    ai: 'AI engine', provider: 'Provider', model: 'Model', chooseModel: '— Choose a model —', recommended: 'Recommended (light & fast)',
    otherModels: 'Other models', hiddenModel: 'hidden in Language Models', missingModel: 'not available',
    noModelChosen: 'Choose the model for phrases and paragraphs. A small, fast one works best.',
    needsAccess: 'Not authorized yet.', allowAccess: 'Allow access',
    speed: 'Test speed', testing: 'Testing… {0}%', advising: 'Picking recommendations…', unauthorized: 'not authorized', failed: 'failed',
    speedTitle: 'Each visible, authorized model translates a sentence: one warm-up, then three timed runs (median shown). Then the fastest lightweight model picks the ones suited to translation as "Recommended" (without a lightweight model this step is skipped). Requests to premium models count toward your Copilot premium-request quota; hide models you never use in VS Code\'s Language Models view to skip them.',
    speedRunning: 'One warm-up and three timed runs per model. This can take a minute.',
    fastest: 'Fastest: {0} · {1}', recommendedPick: 'Recommended: {0} · {1}', firstWords: 'first words {0}', useIt: 'Use it', speedNone: 'No model answered within 20 seconds.',
    speedUnauthorized: '{0} not authorized yet, so not measured. Choose one and click "Allow access".', close: 'Close', apiKey: 'API key', keySaved: 'Saved in the OS keychain',
    keyMissing: 'Not set', keyOptional: 'Optional', saveKey: 'Save', clearKey: 'Clear', showKey: 'Show key', hideKey: 'Hide key', modelsCount: '{0} models', resetUrl: 'Reset to default', testConnection: 'Test connection', testingConnection: 'Testing\u2026', setKey: 'Set key', getKey: 'Get a key', fetch: 'Fetch list', fetching: 'Loading\u2026',
    baseUrl: 'API base URL', noModels: 'No VS Code language model is available. Choose Online or Offline above, or configure an AI provider.',
    vocabulary: 'Vocabulary', vocabEmpty: 'Click ☆ in the translation popup to collect words and sentences here.', vocabMore: '{0} more in the full list →', vocabShowMore: 'Show {0} more ▾', vocabShowLess: 'Show less ▴',
    open: 'Open', export: 'Export CSV', remove: 'Remove…',
    dictionary: 'Offline dictionary', dictReady: 'Ready · {0} entries · {1}', dictLoading: 'Loading…', dictDownloading: 'Downloading… {0}',
    dictMissing: 'Not installed. Choose an AI or online engine for dictionary misses.', dictError: 'Error: {0}', dictIdle: 'Loads on first lookup',
    germanDictionary: 'German → Chinese (HanDeDict)', germanIdle: 'Downloads automatically (about 3 MB) on the first German word', germanOff: 'Off',
    dictShared: 'Served by another VS Code window', bundled: 'bundled', downloaded: 'downloaded', custom: 'custom file',
    download: 'Download', choose: 'Choose file…', useDefault: 'Use default',
    surfaces: 'Where to translate…', allSettings: 'All settings', log: 'Show log', feedback: 'Send feedback',
    releaseNotifications: 'Show brief feature-release notices', releaseNotificationsHint: 'Patch updates stay quiet. Feature releases show a short change summary only while this sidebar is closed; feedback is a secondary action and the summary stays here.',
    loadingPanel: 'Loading Translate Anywhere…', loadingPanelHint: 'Preparing settings and dictionary status.',
    fbTitle: 'Feedback', fbBug: 'Something broke', fbIdea: 'Idea', fbPraise: 'Works well', fbOther: 'Other',
    fbPlaceholder: 'Optional — a few words, or just use the choices above.',
    fbArea: 'Where did it happen? (optional)', fbAreaNone: 'Not sure / skip',
    fbAreas: ['Selection / dictionary', 'Paragraph translation', 'Full-page translation', 'Markdown / Release Notes', 'Browser / local HTML', 'Other extensions', 'Sidebar / setup', 'Other'],
    fbImage: 'A screenshot alone is fine too: open on GitHub, then paste or drop it into the issue. Check it for private information first.',
    fbAttached: 'Only version and setup details are attached—no translated text, keys, paths or logs.', fbShow: 'Show', fbHide: 'Hide',
    fbOpen: 'Open on GitHub', fbCopy: 'Copy', fbPost: 'Post as {0}', fbPostAny: 'Post with GitHub account',
    fbConfirm: 'This creates a public issue on GitHub as {0}.', fbConfirmAny: 'This creates a public issue with your GitHub account.',
    fbConfirmYes: 'Post publicly', fbCancel: 'Cancel', fbWorking: 'Working…',
    fbBorrow: 'This borrows VS Code’s GitHub sign-in once, just to post the issue. Nothing is stored.',
    fbOpened: 'Opened in your browser — review it there, then submit.', fbCopied: 'Copied. Paste it into a new GitHub issue.',
    fbOpenedCopied: 'Too long for a link: opened in your browser, with the full text on your clipboard to paste in.',
    fbPosted: 'Thank you — posted as #{0}.', fbView: 'View', fbNotPosted: 'Not posted. You can still open it on GitHub.',
    fbPrefilled: 'Nothing has been sent. Review the draft before choosing Open, Copy or Post.',
    fbProblems: 'Translate Anywhere ran into {0} problem(s) in this session. Latest: {1}',
    fbProblemsUse: 'Add to report', fbProblemsIgnore: 'Ignore', fbProblemsDisable: "Don't show badge",
    fbBadgeOff: 'Problem badge is off', fbProblemsEnable: 'Turn on',
    fbProblemsBadge: '{0} problem(s) in Translate Anywhere \u2014 click to review',
    problemLabels: { 'lookup-failed': 'Dictionary lookup failure', 'ai-failed': 'AI translation failure', 'online-failed': 'Online translation failure', 'vocab-failed': 'Vocabulary update failure', 'integration-failed': 'VS Code integration failure', 'command-failed': 'Command failure', 'dictionary-download-failed': 'Dictionary download failure', 'browser-unsupported': 'Browser integration failure', 'paragraph-failed': 'Paragraph translation failure', 'browser-unavailable': 'Browser connection failure', 'extension-error': 'Internal error' }
  },
  zh: {
    integration: '界面集成', active: '已启用', off: '未启用', enable: '启用 / 修复', disable: '禁用并恢复',
    shortcuts: '快捷键与用法', selectTitle: '划词', selectHint: '选中文字后，鼠标移到小红点上查看词典或 AI 翻译',
    paragraph: '翻译鼠标所在段落', paragraphHint: '译文直接显示在原处，再按一次恢复',
    fullPage: '全文翻译', fullPageHint: '翻译正在阅读的整个页面，再按一次切回原文',
    shortcutHint: '点击按键框后按下新的组合键即可修改；退格键关闭该快捷键。',
    worksIn: '适用于 Chat、Markdown 预览、Release Notes、设置页和扩展详情页。', tryIt: '在示例页面上试一试',
    dotEdit: '自定义', dotEditTitle: '修改小圆点的大小、颜色或换成图片', dotHeading: '划词小圆点', dotSample: '选中一段文字',
    dotSize: '大小', dotColor: '颜色', dotBorder: '边框', dotOpacity: '不透明度', dotShape: '形状', dotCircle: '圆形', dotRounded: '圆角方形',
    dotHoverThreshold: '悬停触发距离',
    dotImage: '图片', dotUseImage: '选择图片…', dotChangeImage: '更换…', dotRemoveImage: '移除',
    dotImageHint: '支持 PNG、JPG、GIF、WebP、SVG。方形、透明背景的图标效果最好；图片会缩放到上面设置的大小（16–24 像素较合适）。',
    dotImageBad: '无法读取这张图片，请换一个 PNG 或 SVG 文件。', dotReset: '恢复默认', done: '完成',
    mdOff: 'Markdown 文件默认以源码打开。改为默认预览，阅读和翻译都更方便。',
    mdOn: 'Markdown 文件默认以预览方式打开。', mdSet: '默认以预览打开 Markdown', mdUndo: '恢复为源码打开',
    translation: '翻译', target: '目标语言', pageMode: '全文翻译显示方式', translationOnly: '仅译文', bilingual: '原文译文对照',
    autoAI: '词典未命中时自动使用所选引擎翻译',
    speechEnabled: '启用语音朗读（划词弹窗）',
    engine: '翻译引擎', engineAI: 'AI（已有模型 / API）', engineOnline: '在线翻译（免费、无需个人 Key）', engineOffline: '仅离线词典',
    online: '在线服务', sourceLanguage: '源语言', detectLanguage: '自动检测',
    aiHordeOnline: 'AI Horde（免费社区 AI）', googleOnline: 'Google 翻译（实验性）', mymemoryOnline: 'MyMemory（每日限额）',
    onlineModel: 'AI 模型', onlineBestModel: '最佳可用模型（自动）', refreshModels: '刷新', onlineTokens: '词符',
    onlineModelHint: '仅列出适合翻译的 Qwen、Gemma 等当前可用模型。',
    aiHordeHint: '更适合短选段。AI Horde 依赖志愿者 Worker，排队可能超过含等待时间在内的 60 秒上限，长文本质量也不稳定。文本会发送给 Worker，请勿提交机密内容。无需个人 Key；失败后不会自动切换其他服务。',
    onlineHint: '文本直接发送给 Google。该接口是非正式接口，可能失效或限流，查询 URL 也可能被记录。请勿发送机密文本或代码。',
    myMemoryHint: '可选邮箱会随每次 MyMemory 请求发送，仅保存在本机 Secret Storage 且不会同步。提交文本可能被保留或共享；请勿发送机密材料。',
    contactEmail: '每日额度提升', contactEmailSaved: '已启用：每天 50,000 字符', contactEmailMissing: '当前每天 5,000 字符 · 填邮箱后 50,000',
    contactEmailHint: '填写有效联系邮箱，即可使用 MyMemory 官方说明的 10 倍额度；不会使用共享 Key。',
    setContactEmail: '添加邮箱，解锁 10 倍额度', clearContactEmail: '管理已保存邮箱',
    onlineAllow: '允许此服务', allowService: '允许 {0}', onlineRevoke: '撤销授权',
    onlineAllowed: '已在本机授权', onlineBlocked: '尚未授权。点击下方「允许」按钮前，不会发送任何在线文本。',
    onlineIntro: '\u5728\u7ebf / Google \u5df2\u4f5c\u4e3a\u5f00\u7bb1\u5373\u7528\u9009\u62e9\u3002\u70b9\u51fb\u4e0b\u65b9\u5141\u8bb8\u524d\u4e0d\u4f1a\u53d1\u9001\u4efb\u4f55\u5185\u5bb9\u3002',
    staleBridge: '另一个 VS Code 窗口仍在运行旧版本 {0}，并为所有窗口处理翻译，因此这里选择的翻译引擎暂未生效。请重载其他窗口（Developer: Reload Window）或重启 VS Code。',
    ai: 'AI 引擎', provider: '服务商', model: '模型', chooseModel: '— 请选择模型 —', recommended: '推荐（轻量、快速）',
    otherModels: '其他模型', hiddenModel: '已在“语言模型”中隐藏', missingModel: '不可用',
    noModelChosen: '请选择用于翻译句子和段落的模型，推荐小而快的模型。',
    needsAccess: '尚未授权。', allowAccess: '授权使用',
    speed: '测速', testing: '测速中… {0}%', advising: '正在挑选推荐模型…', unauthorized: '未授权', failed: '失败',
    speedTitle: '每个可见且已授权的模型翻译同一句话：先预热一次，再计时三次（显示中位数）。随后由其中最快的轻量模型挑出适合翻译的模型，标为“推荐”（没有轻量模型时跳过这一步）。对高级模型的请求会计入 Copilot 高级请求额度；不用的模型可在 VS Code 的“语言模型”视图中隐藏，测速时即会跳过。',
    speedRunning: '每个模型预热一次、计时三次，可能需要一分钟左右。',
    fastest: '最快：{0} · {1}', recommendedPick: '推荐：{0} · {1}', firstWords: '首字 {0}', useIt: '改用此模型', speedNone: '没有模型在 20 秒内返回结果。',
    speedUnauthorized: '{0} 个模型尚未授权，未参与测速。选中后点击“授权使用”即可。', close: '关闭', apiKey: 'API Key', keySaved: '已保存在系统钥匙串', keyMissing: '未设置', keyOptional: '可选',
    saveKey: '\u4fdd\u5b58', clearKey: '\u6e05\u9664', showKey: '\u663e\u793a Key', hideKey: '\u9690\u85cf Key', modelsCount: '{0} \u4e2a\u6a21\u578b', resetUrl: '\u6062\u590d\u9ed8\u8ba4\u5730\u5740', testConnection: '\u6d4b\u8bd5\u8fde\u63a5', testingConnection: '\u6d4b\u8bd5\u4e2d\u2026', setKey: '\u8bbe\u7f6e Key', getKey: '\u83b7\u53d6 Key', fetch: '\u83b7\u53d6\u5217\u8868', fetching: '\u52a0\u8f7d\u4e2d\u2026', baseUrl: 'API \u5730\u5740',
    noModels: '没有可用的 VS Code 语言模型。请登录 GitHub Copilot 或选择其他服务商。',
    vocabulary: '生词本', vocabEmpty: '在翻译弹窗中点击 ☆，即可把单词和句子收藏到这里。', vocabMore: '另有 {0} 条，查看完整列表 →', vocabShowMore: '展开其余 {0} 条 ▾', vocabShowLess: '收起 ▴',
    open: '打开', export: '导出 CSV', remove: '删除…',
    dictionary: '离线词典', dictReady: '可用 · {0} 词条 · {1}', dictLoading: '加载中…', dictDownloading: '下载中… {0}',
    dictMissing: '未安装。词典未命中时可选择 AI 或在线翻译引擎。', dictError: '错误：{0}', dictIdle: '首次查词时加载',
    germanDictionary: '德译中（HanDeDict）', germanIdle: '首次选中德语单词时自动下载（约 3 MB）', germanOff: '已关闭',
    dictShared: '由另一个 VS Code 窗口提供', bundled: '内置', downloaded: '已下载', custom: '自定义文件',
    download: '下载', choose: '选择文件…', useDefault: '恢复默认',
    surfaces: '翻译范围…', allSettings: '全部设置', log: '查看日志', feedback: '反馈意见',
    releaseNotifications: '\u663e\u793a\u7b80\u77ed\u7684\u529f\u80fd\u7248\u672c\u63d0\u793a', releaseNotificationsHint: '\u8865\u4e01\u9759\u9ed8\u66f4\u65b0\uff1b\u4fa7\u8fb9\u680f\u672a\u6253\u5f00\u65f6\u663e\u793a\u7b80\u77ed\u66f4\u65b0\u6458\u8981\uff0c\u53cd\u9988\u4e3a\u6b21\u8981\u64cd\u4f5c\uff0c\u5b8c\u6574\u6458\u8981\u7559\u5728\u8fd9\u91cc\u3002',
    loadingPanel: '\u6b63\u5728\u8f7d\u5165 Translate Anywhere\u2026', loadingPanelHint: '\u6b63\u5728\u51c6\u5907\u8bbe\u7f6e\u548c\u8bcd\u5178\u72b6\u6001\u3002',
    fbTitle: '反馈', fbBug: '出了问题', fbIdea: '建议', fbPraise: '好用', fbOther: '其他',
    fbPlaceholder: '选填；写几句话，或只做上面的选择也可以。',
    fbArea: '发生在哪里？（选填）', fbAreaNone: '不确定 / 跳过',
    fbAreas: ['划词 / 词典', '段落翻译', '全文翻译', 'Markdown / Release Notes', '内嵌浏览器 / 本地 HTML', '其他扩展', '侧边栏 / 设置', '其他'],
    fbImage: '只附一张截图也可以：在 GitHub 打开后，直接粘贴或拖入图片即可。请先检查是否含私人信息。',
    fbAttached: '会附上版本和配置概况，不含翻译内容、Key、路径或日志。', fbShow: '查看', fbHide: '收起',
    fbOpen: '在 GitHub 打开', fbCopy: '复制', fbPost: '以 {0} 发布', fbPostAny: '用 GitHub 账号发布',
    fbConfirm: '将以 {0} 在 GitHub 创建公开 Issue。', fbConfirmAny: '将用你的 GitHub 账号创建公开 Issue。',
    fbConfirmYes: '公开发布', fbCancel: '取消', fbWorking: '处理中…',
    fbBorrow: '会借用一次 VS Code 的 GitHub 登录，仅用于发布这条 Issue，不做保存。',
    fbOpened: '已在浏览器打开，确认无误后提交即可。', fbCopied: '已复制，可粘贴到新的 GitHub Issue。',
    fbOpenedCopied: '内容较长，已在浏览器打开，完整内容已复制，粘贴进去即可。',
    fbPosted: '谢谢！已发布为 #{0}。', fbView: '查看', fbNotPosted: '未发布。仍可在 GitHub 打开后提交。',
    fbPrefilled: '还\u6ca1\u6709\u53d1\u9001\u4efb\u4f55\u5185\u5bb9\u3002\u8bf7\u5148\u68c0\u67e5\u8349\u7a3f\uff0c\u518d\u9009\u62e9\u6253\u5f00\u3001\u590d\u5236\u6216\u53d1\u5e03\u3002',
    fbProblems: 'Translate Anywhere 本次运行中遇到 {0} 个问题。最近一次：{1}',
    fbProblemsUse: '\u586b\u5165\u53cd\u9988', fbProblemsIgnore: '\u5ffd\u7565', fbProblemsDisable: '\u4e0d\u518d\u663e\u793a\u89d2\u6807',
    fbBadgeOff: '\u95ee\u9898\u89d2\u6807\u5df2\u5173\u95ed', fbProblemsEnable: '\u91cd\u65b0\u5f00\u542f',
    fbProblemsBadge: 'Translate Anywhere \u9047\u5230 {0} \u4e2a\u95ee\u9898\uff0c\u70b9\u51fb\u67e5\u770b',
    problemLabels: { 'lookup-failed': '\u8bcd\u5178\u67e5\u8be2\u5931\u8d25', 'ai-failed': 'AI \u7ffb\u8bd1\u5931\u8d25', 'online-failed': '\u5728\u7ebf\u7ffb\u8bd1\u5931\u8d25', 'vocab-failed': '\u751f\u8bcd\u672c\u66f4\u65b0\u5931\u8d25', 'integration-failed': 'VS Code \u96c6\u6210\u5931\u8d25', 'command-failed': '\u547d\u4ee4\u6267\u884c\u5931\u8d25', 'dictionary-download-failed': '\u8bcd\u5178\u4e0b\u8f7d\u5931\u8d25', 'browser-unsupported': '\u6d4f\u89c8\u5668\u96c6\u6210\u5931\u8d25', 'paragraph-failed': '\u6bb5\u843d\u7ffb\u8bd1\u5931\u8d25', 'browser-unavailable': '\u6d4f\u89c8\u5668\u8fde\u63a5\u5931\u8d25', 'extension-error': '\u5185\u90e8\u9519\u8bef' }
  },
  de: {
    integration: 'Integration', active: 'Aktiv', off: 'Nicht aktiviert', enable: 'Aktivieren / Reparieren', disable: 'Deaktivieren & wiederherstellen',
    shortcuts: 'Tastenkürzel & Bedienung', selectTitle: 'Text markieren', selectHint: 'dann auf den roten Punkt zeigen für Wörterbuch oder KI-Übersetzung',
    paragraph: 'Absatz unter der Maus', paragraphHint: 'Übersetzung erscheint an Ort und Stelle; erneut drücken stellt das Original her',
    fullPage: 'Ganze Seite', fullPageHint: 'übersetzt die aktuelle Seite; erneut drücken schaltet zurück',
    shortcutHint: 'Auf eine Taste klicken und eine neue Kombination drücken; Rücktaste schaltet sie aus.',
    worksIn: 'Funktioniert in Chat, Markdown-Vorschau, Release Notes, Einstellungen und auf Erweiterungsseiten.', tryIt: 'Auf einer Beispielseite ausprobieren',
    dotEdit: 'Anpassen', dotEditTitle: 'Größe, Farbe oder Bild des Punkts ändern', dotHeading: 'Auswahlpunkt', dotSample: 'Etwas Text markieren',
    dotSize: 'Größe', dotColor: 'Farbe', dotBorder: 'Rand', dotOpacity: 'Deckkraft', dotShape: 'Form', dotCircle: 'Kreis', dotRounded: 'Abgerundetes Quadrat',
    dotHoverThreshold: 'Hover-Abstand',
    dotImage: 'Bild', dotUseImage: 'Bild wählen…', dotChangeImage: 'Ändern…', dotRemoveImage: 'Entfernen',
    dotImageHint: 'PNG, JPG, GIF, WebP oder SVG. Ein quadratisches Symbol mit transparentem Hintergrund wirkt am besten; es wird auf die Größe oben skaliert (16–24 px passen gut).',
    dotImageBad: 'Dieses Bild konnte nicht gelesen werden. Bitte eine PNG- oder SVG-Datei versuchen.', dotReset: 'Standard wiederherstellen', done: 'Fertig',
    mdOff: 'Markdown-Dateien öffnen als Quelltext. Als Vorschau lassen sie sich bequemer lesen und übersetzen.',
    mdOn: 'Markdown-Dateien öffnen als Vorschau.', mdSet: 'Markdown als Vorschau öffnen', mdUndo: 'Wieder als Text öffnen',
    translation: 'Übersetzung', target: 'Zielsprache', pageMode: 'Seitenübersetzung zeigt', translationOnly: 'Nur Übersetzung',
    bilingual: 'Zweisprachig (Original + Übersetzung)', autoAI: 'Wörterbuchlücken automatisch mit der gewählten Engine übersetzen',
    speechEnabled: 'Vorleseschaltflächen im Auswahlfenster anzeigen',
    engine: 'Übersetzungsengine', engineAI: 'KI (Modelle / API)', engineOnline: 'Online (kostenlos, ohne Schlüssel)', engineOffline: 'Nur Offline-Wörterbuch',
    online: 'Online-Dienst', sourceLanguage: 'Quellsprache', detectLanguage: 'Automatisch erkennen',
    aiHordeOnline: 'AI Horde (kostenlose KI)', googleOnline: 'Google Translate (experimentell)', mymemoryOnline: 'MyMemory (Tageskontingent)',
    onlineModel: 'KI-Modell', onlineBestModel: 'Bestes verfügbares Modell (automatisch)', refreshModels: 'Aktualisieren', onlineTokens: 'Token',
    onlineModelHint: 'Nur aktuell verfügbare, übersetzungstaugliche Modelle wie Qwen und Gemma werden angezeigt.',
    aiHordeHint: 'Am besten für kurze Textauswahlen. AI Horde nutzt freiwillige Worker; Warteschlangen können das Gesamtlimit von 60 Sekunden überschreiten und die Qualität langer Texte kann schwanken. Worker erhalten den Text – keine vertraulichen Inhalte senden. Es ist kein persönlicher Schlüssel nötig; bei einem Fehler wird nicht automatisch auf einen anderen Dienst gewechselt.',
    onlineHint: 'Der Text geht direkt an Google. Der Endpunkt ist inoffiziell, kann ausfallen oder begrenzen, und Abfrage-URLs können protokolliert werden. Keine vertraulichen Texte oder Code senden.',
    myMemoryHint: 'Die optionale Adresse wird bei jeder MyMemory-Anfrage gesendet, nur im Secret Storage gespeichert und nicht synchronisiert. Eingaben können gespeichert/geteilt werden; keine vertraulichen Inhalte.',
    contactEmail: 'Tageskontingent erhöhen', contactEmailSaved: 'Aktiv: 50.000 Zeichen/Tag', contactEmailMissing: 'Jetzt 5.000 Zeichen/Tag · mit Adresse 50.000',
    contactEmailHint: 'Eine gültige Kontaktadresse schaltet das dokumentierte 10×-Kontingent von MyMemory frei; kein gemeinsamer Schlüssel.',
    setContactEmail: 'Adresse für 10×-Kontingent', clearContactEmail: 'Gespeicherte Adresse verwalten',
    onlineAllow: 'Diesen Dienst erlauben', allowService: '{0} erlauben', onlineRevoke: 'Berechtigung widerrufen',
    onlineAllowed: 'Auf diesem Gerät erlaubt', onlineBlocked: 'Noch nicht erlaubt. Bis zum Klick unten wird nichts online gesendet.',
    onlineIntro: 'Online / Google ist die Startauswahl. Vor Ihrer Zustimmung wird nichts gesendet.',
    staleBridge: 'Ein anderes VS Code-Fenster führt noch die ältere Version {0} aus und übernimmt die Übersetzungen aller Fenster; die hier gewählte Engine wird daher noch nicht verwendet. Andere Fenster neu laden (Developer: Reload Window) oder VS Code neu starten.',
    ai: 'KI-Engine', provider: 'Anbieter', model: 'Modell', chooseModel: '— Modell auswählen —', recommended: 'Empfohlen (leicht & schnell)',
    otherModels: 'Weitere Modelle', hiddenModel: 'in Sprachmodelle ausgeblendet', missingModel: 'nicht verfügbar',
    noModelChosen: 'Wählen Sie das Modell für Sätze und Absätze. Ein kleines, schnelles eignet sich am besten.',
    needsAccess: 'Noch nicht autorisiert.', allowAccess: 'Zugriff erlauben',
    speed: 'Tempo messen', testing: 'Wird gemessen… {0}%', advising: 'Empfehlungen werden ermittelt…', unauthorized: 'nicht autorisiert', failed: 'fehlgeschlagen',
    speedTitle: 'Jedes sichtbare, autorisierte Modell übersetzt einen Satz: ein Aufwärmlauf, dann drei gemessene Läufe (Median). Danach wählt das schnellste leichte Modell die für Übersetzungen geeigneten als „Empfohlen“ aus (ohne leichtes Modell entfällt dieser Schritt). Anfragen an Premium-Modelle zählen zu Ihrem Copilot-Premium-Kontingent; in der Ansicht „Sprachmodelle“ ausgeblendete Modelle werden übersprungen.',
    speedRunning: 'Ein Aufwärmlauf und drei gemessene Läufe pro Modell. Das kann eine Minute dauern.',
    fastest: 'Am schnellsten: {0} · {1}', recommendedPick: 'Empfohlen: {0} · {1}', firstWords: 'erste Wörter {0}', useIt: 'Verwenden', speedNone: 'Kein Modell hat innerhalb von 20 Sekunden geantwortet.',
    speedUnauthorized: '{0} noch nicht autorisiert und daher nicht gemessen. Eines auswählen und auf „Zugriff erlauben“ klicken.', close: 'Schließen', apiKey: 'API-Schlüssel',
    keySaved: 'Im Schlüsselbund des Betriebssystems gespeichert', keyMissing: 'Nicht festgelegt', keyOptional: 'Optional',
    saveKey: 'Speichern', clearKey: 'L\u00f6schen', showKey: 'Schl\u00fcssel anzeigen', hideKey: 'Schl\u00fcssel verbergen', modelsCount: '{0} Modelle', resetUrl: 'Auf Standard zur\u00fccksetzen', testConnection: 'Verbindung testen', testingConnection: 'Wird getestet\u2026', setKey: 'Schl\u00fcssel festlegen', getKey: 'Schl\u00fcssel erhalten', fetch: 'Liste abrufen', fetching: 'Wird geladen\u2026',
    baseUrl: 'API-Basis-URL',
    noModels: 'Kein VS Code-Sprachmodell verfügbar. Melden Sie sich bei GitHub Copilot an oder wählen Sie einen anderen Anbieter.',
    vocabulary: 'Vokabelliste', vocabEmpty: 'Im Übersetzungsfenster auf ☆ klicken, um Wörter und Sätze hier zu sammeln.', vocabMore: '{0} weitere in der vollständigen Liste →', vocabShowMore: '{0} weitere anzeigen ▾', vocabShowLess: 'Weniger anzeigen ▴',
    open: 'Öffnen', export: 'CSV exportieren', remove: 'Entfernen…',
    dictionary: 'Offline-Wörterbuch', dictReady: 'Bereit · {0} Einträge · {1}', dictLoading: 'Wird geladen…', dictDownloading: 'Wird heruntergeladen… {0}',
    dictMissing: 'Nicht installiert. Für Wörterbuchlücken KI oder Online wählen.', dictError: 'Fehler: {0}', dictIdle: 'Wird beim ersten Nachschlagen geladen',
    germanDictionary: 'Deutsch → Chinesisch (HanDeDict)', germanIdle: 'Wird beim ersten deutschen Wort automatisch heruntergeladen (ca. 3 MB)', germanOff: 'Aus',
    dictShared: 'Wird von einem anderen VS Code-Fenster bereitgestellt', bundled: 'mitgeliefert', downloaded: 'heruntergeladen', custom: 'eigene Datei',
    download: 'Herunterladen', choose: 'Datei auswählen…', useDefault: 'Standard verwenden',
    surfaces: 'Wo übersetzt wird…', allSettings: 'Alle Einstellungen', log: 'Protokoll anzeigen', feedback: 'Feedback senden',
    releaseNotifications: 'Kurze Funktionsrelease-Hinweise anzeigen', releaseNotificationsHint: 'Patch-Updates bleiben still. Funktionsreleases zeigen bei geschlossener Seitenleiste eine kurze \u00c4nderungszusammenfassung; Feedback bleibt eine sekund\u00e4re Aktion, die Zusammenfassung bleibt hier.',
    loadingPanel: 'Translate Anywhere wird geladen…', loadingPanelHint: 'Einstellungen und Wörterbuchstatus werden vorbereitet.',
    fbTitle: 'Feedback', fbBug: 'Fehler', fbIdea: 'Idee', fbPraise: 'Gefällt mir', fbOther: 'Sonstiges',
    fbPlaceholder: 'Optional – ein paar Worte oder nur die Auswahl oben.',
    fbArea: 'Wo? (optional)', fbAreaNone: 'Unsicher / überspringen',
    fbAreas: ['Auswahl / Wörterbuch', 'Absatzübersetzung', 'Seitenübersetzung', 'Markdown / Release Notes', 'Browser / lokales HTML', 'Andere Erweiterungen', 'Seitenleiste / Einrichtung', 'Sonstiges'],
    fbImage: 'Auch nur ein Bild ist willkommen: auf GitHub öffnen und ins Issue einfügen oder ziehen. Vorher auf private Informationen prüfen.',
    fbAttached: 'Version und Einrichtung werden angehängt – keine übersetzten Texte, Schlüssel, Pfade oder Protokolle.', fbShow: 'Anzeigen', fbHide: 'Ausblenden',
    fbOpen: 'Auf GitHub öffnen', fbCopy: 'Kopieren', fbPost: 'Als {0} posten', fbPostAny: 'Mit GitHub-Konto posten',
    fbConfirm: 'Dies erstellt ein öffentliches Issue auf GitHub als {0}.', fbConfirmAny: 'Dies erstellt ein öffentliches Issue mit Ihrem GitHub-Konto.',
    fbConfirmYes: 'Öffentlich posten', fbCancel: 'Abbrechen', fbWorking: 'Wird ausgeführt…',
    fbBorrow: 'Dafür wird die GitHub-Anmeldung von VS Code einmalig genutzt, nur zum Posten des Issues. Es wird nichts gespeichert.',
    fbOpened: 'Im Browser geöffnet – dort prüfen und absenden.', fbCopied: 'Kopiert. In ein neues GitHub-Issue einfügen.',
    fbOpenedCopied: 'Zu lang für einen Link: im Browser geöffnet, der vollständige Text liegt zum Einfügen in der Zwischenablage.',
    fbPosted: 'Danke – als #{0} gepostet.', fbView: 'Ansehen', fbNotPosted: 'Nicht gepostet. Sie können es weiterhin auf GitHub öffnen.',
    fbPrefilled: 'Es wurde nichts gesendet. Pr\u00FCfen Sie den Entwurf, bevor Sie \u00D6ffnen, Kopieren oder Posten w\u00E4hlen.',
    fbProblems: 'Translate Anywhere hatte in dieser Sitzung {0} Problem(e). Zuletzt: {1}',
    fbProblemsUse: 'In Meldung \u00fcbernehmen', fbProblemsIgnore: 'Ignorieren', fbProblemsDisable: 'Kein Badge anzeigen',
    fbBadgeOff: 'Problem-Badge ist aus', fbProblemsEnable: 'Einschalten',
    fbProblemsBadge: '{0} Problem(e) in Translate Anywhere \u2014 zum Pr\u00fcfen klicken',
    problemLabels: { 'lookup-failed': 'W\u00f6rterbuchsuche fehlgeschlagen', 'ai-failed': 'KI-\u00dcbersetzung fehlgeschlagen', 'online-failed': 'Online-\u00dcbersetzung fehlgeschlagen', 'vocab-failed': 'Vokabelliste konnte nicht aktualisiert werden', 'integration-failed': 'VS-Code-Integration fehlgeschlagen', 'command-failed': 'Befehl fehlgeschlagen', 'dictionary-download-failed': 'W\u00f6rterbuch-Download fehlgeschlagen', 'browser-unsupported': 'Browserintegration fehlgeschlagen', 'paragraph-failed': 'Absatz\u00fcbersetzung fehlgeschlagen', 'browser-unavailable': 'Browserverbindung fehlgeschlagen', 'extension-error': 'Interner Fehler' }
  }
};

class SettingsPanel {
  static viewType = 'translateAnywhere.panel';

  constructor(context, api) {
    this.context = context;
    this.api = api;
    this.view = undefined;
    this.language = undefined;
    this.pending = undefined;
    this.focusTarget = undefined;
    this.pendingFeedback = undefined;
    this.problemFocusToken = 0;
    this.problemLocatedThrough = 0;
    this.cachedState = undefined;
    this.ready = false;
    this.refreshing = false;
    this.refreshQueued = false;
  }

  resolveWebviewView(view) {
    this.ready = false;
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [] };
    view.webview.onDidReceiveMessage(message => this.receive(message).catch(error =>
      this.post({ type: 'error', message: error instanceof Error ? error.message : String(error) })));
    view.onDidChangeVisibility(() => { this.api.visibilityChanged?.(view.visible); if (view.visible) this.refresh(0); });
    view.onDidDispose(() => {
      if (this.view !== view) return;
      clearTimeout(this.pending);
      this.pending = undefined;
      this.refreshQueued = false;
      this.view = undefined;
      this.ready = false;
      this.language = undefined;
      this.focusTarget = undefined;
      this.problemFocusToken = 0;
    });
    const state = this.api.initialState?.() || this.cachedState;
    const language = STRINGS[state?.uiLanguage] ? state.uiLanguage : 'en';
    this.cachedState = state;
    this.language = language;
    view.webview.html = this.html({ ...STRINGS.en, ...STRINGS[language] }, state);
  }

  // Scrolls to and highlights a control (e.g. the model list); kept until the page confirms, since the view may still be loading.
  focus(target) {
    this.focusTarget = target;
    this.refresh();
  }

  prefillFeedback(prefill) {
    this.pendingFeedback = prefill;
    this.focusTarget = 'feedbackText';
    this.refresh();
  }

  // Coalesces bursts of setting changes into one state push.
  refresh(delay = 50) {
    if (!this.view || !this.ready) return;
    if (this.refreshing) { this.refreshQueued = true; return; }
    if (this.pending) return;
    this.pending = setTimeout(async () => {
      this.pending = undefined;
      const view = this.view;
      if (!view) return;
      this.refreshing = true;
      try {
        const state = await this.api.state();
        if (this.view !== view || this.refreshQueued) return;
        this.cachedState = state;
        const unseenThrough = state.problems?.unseenThrough || 0;
        if (view.visible && !this.focusTarget && state.problemBadgeEnabled !== false && state.problems?.count > 0 &&
            unseenThrough > this.problemLocatedThrough && this.problemFocusToken !== unseenThrough) {
          this.focusTarget = 'fbProblems';
          this.problemFocusToken = unseenThrough;
        }
        const language = STRINGS[state.uiLanguage] ? state.uiLanguage : 'en';
        if (language !== this.language) {
          this.language = language;
          this.ready = false;
          view.webview.html = this.html({ ...STRINGS.en, ...STRINGS[language] }, state);
        } else {
          this.post({ type: 'state', state, focus: this.focusTarget, prefill: this.pendingFeedback });
        }
        try {
          view.badge = state.problems?.count > 0
            ? { value: state.problems.count, tooltip: ((STRINGS[language] || STRINGS.en).fbProblemsBadge || STRINGS.en.fbProblemsBadge).replace('{0}', String(state.problems.count)) }
            : undefined;
        } catch { /* badges need VS Code 1.72+ */ }
      } catch (error) {
        if (this.view === view) this.post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
      } finally {
        this.refreshing = false;
        if (this.refreshQueued) {
          this.refreshQueued = false;
          this.refresh(0);
        }
      }
    }, delay);
  }

  post(message) {
    this.view?.webview.postMessage(message);
  }

  async receive(message) {
    this.api.onMessage?.();
    switch (message.type) {
      case 'ready': this.ready = true; return this.refresh(0);
      case 'focused': {
        const target = this.focusTarget;
        this.focusTarget = undefined;
        if (target === 'fbProblems') {
          const through = this.problemFocusToken;
          this.problemFocusToken = 0;
          if (through) {
            this.problemLocatedThrough = Math.max(this.problemLocatedThrough, through);
            await this.api.markProblemsSeen?.(through);
            return this.refresh();
          }
        }
        return undefined;
      }
      case 'feedbackPrefilled': this.pendingFeedback = undefined; return undefined;
      case 'update': await this.api.update(message.key, message.value); return this.refresh();
      case 'command':
        if (!/^translateAnywhere\.\w+$/.test(message.command)) return undefined;
        await this.api.command(message.command); return this.refresh();
      case 'external': if (/^https:\/\//.test(message.url)) await this.api.openExternal(message.url); return undefined;
      case 'listModels':
        try { this.post({ type: 'models', models: await this.api.listModels() }); }
        catch (error) { this.post({ type: 'models', error: error instanceof Error ? error.message : String(error) }); }
        return undefined;
      case 'setKey': await this.api.setKey(message.provider, String(message.key || '')); return this.refresh();
      case 'clearKey': await this.api.clearKey(message.provider); return this.refresh();
      case 'testProvider': this.post({ type: 'providerTest', result: await this.api.testProvider() }); return undefined;
      case 'refreshOnlineModels':
        try { this.post({ type: 'onlineModels', models: await this.api.refreshOnlineModels() }); }
        catch (error) { this.post({ type: 'onlineModels', error: error instanceof Error ? error.message : String(error) }); }
        return undefined;
      case 'benchmark': try { await this.api.benchmark(); } finally { this.refresh(); } return undefined;
      case 'pickDotIcon': {
        const picked = await this.api.pickDotIcon();
        if (picked?.resize) this.post({ type: 'resizeIcon', data: picked.resize, name: picked.name });
        return this.refresh();
      }
      case 'setDotIcon': await this.api.setDotIcon(message.data, message.name); return this.refresh();
      case 'removeDotIcon': await this.api.removeDotIcon(); return this.refresh();
      case 'resetDot': await this.api.resetDot(); return this.refresh();
      case 'dismissReleaseLine': await this.api.dismissReleaseLine(); return this.refresh();
      case 'reportProblem': await this.api.reportProblem?.(); return undefined;
      case 'dismissProblems': this.api.dismissProblems?.(); return this.refresh();
      case 'setProblemBadge': await this.api.setProblemBadge?.(message.enabled === true); return this.refresh();
      case 'feedbackInfo': this.post({ type: 'feedbackInfo', ...await this.api.feedbackInfo() }); return undefined;
      case 'feedback': {
        const action = ['open', 'copy', 'post'].includes(message.action) ? message.action : undefined;
        if (!action) return undefined;
        try {
          const result = await this.api.sendFeedback(action, String(message.kind || ''), String(message.text || ''), String(message.area || ''));
          this.post({ type: 'feedbackDone', action, ...result });
          if (result?.ok && this.api.dismissProblems) { this.api.dismissProblems(); this.refresh(); }
        }
        catch (error) { this.post({ type: 'feedbackDone', action, ok: false, error: error instanceof Error ? error.message : String(error) }); }
        return undefined;
      }
      default: return undefined;
    }
  }

  html(s, initialState) {
    const nonce = crypto.randomBytes(16).toString('base64');
    const csp = `default-src 'none'; img-src data:; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
    const snapshot = JSON.stringify(initialState || null).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style nonce="${nonce}">
  body { padding: 4px 14px 16px; color: var(--vscode-foreground); font: var(--vscode-font-size) var(--vscode-font-family); }
  details.sec { padding-bottom: 8px; }
  details.sec + details.sec { border-top: 1px solid var(--vscode-sideBarSectionHeader-border, var(--vscode-widget-border, transparent)); }
  summary { display: flex; align-items: center; gap: 6px; margin: 0 -4px; padding: 10px 4px 6px; list-style: none; cursor: pointer; user-select: none;
    font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; opacity: .8; }
  summary::-webkit-details-marker { display: none; }
  summary::before { content: ''; flex: none; border: 4px solid transparent; border-left: 5px solid currentColor; border-right: 0; transition: transform .1s; }
  details[open] > summary::before { transform: rotate(90deg); }
  summary:hover { opacity: 1; }
  summary:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .badge { min-width: 8px; padding: 0 6px; border-radius: 9px; font-size: 10px; line-height: 16px; text-align: center; letter-spacing: 0;
    color: var(--vscode-badge-foreground, #fff); background: var(--vscode-badge-background, #4d4d4d); }
  .banner { display: flex; gap: 6px; align-items: flex-start; margin: 6px 0; padding: 6px 8px; border-radius: 2px; overflow-wrap: anywhere;
    color: var(--vscode-inputValidation-errorForeground, inherit); background: var(--vscode-inputValidation-errorBackground, #5a1d1d);
    border: 1px solid var(--vscode-inputValidation-errorBorder, #be1100); }
  .banner span { flex: 1; }
  button.icon { padding: 0 4px; color: inherit; background: transparent; line-height: 1.2; }
  label.row { display: block; margin: 6px 0 2px; opacity: .9; }
  select, input[type=text], input[type=password] { box-sizing: border-box; width: 100%; padding: 3px 6px; color: var(--vscode-input-foreground);
    background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, var(--vscode-widget-border, transparent)); border-radius: 2px; font: inherit; }
  select { color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); border-color: var(--vscode-dropdown-border, transparent); }
  select:focus, input:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .check { display: flex; gap: 6px; align-items: center; margin: 5px 0; }
  .buttons { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  button { padding: 3px 10px; border: 1px solid var(--vscode-button-border, transparent); border-radius: 2px; cursor: pointer; font: inherit;
    color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  button:hover { background: var(--vscode-button-secondaryHoverBackground); }
  button.primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  button.primary:hover { background: var(--vscode-button-hoverBackground); }
  button:disabled { opacity: .5; cursor: default; }
  .inline { display: flex; gap: 6px; align-items: center; }
  .inline > select, .inline > input { flex: 1; min-width: 0; }
  .status { display: flex; align-items: center; gap: 8px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--vscode-disabledForeground, #888); flex: none; }
  .dot.on { background: var(--vscode-testing-iconPassed, #73c991); }
  .muted { opacity: .75; font-size: 12px; margin-top: 4px; overflow-wrap: anywhere; }
  h4.sub { margin: 12px 0 4px; font-size: 12px; font-weight: 600; }
  .error { color: var(--vscode-errorForeground); }
  a { color: var(--vscode-textLink-foreground); cursor: pointer; text-decoration: none; }
  a:hover { text-decoration: underline; }
  [hidden] { display: none !important; }
  .initial-loading { position: fixed; inset: 0; z-index: 20; display: grid; align-content: start; padding: 8px 14px 18px;
    background: var(--vscode-sideBar-background, var(--vscode-editor-background)); color: var(--vscode-foreground); }
  body.ready .initial-loading { display: none; }
  .loading-brand { display: flex; gap: 9px; align-items: center; padding: 8px 2px 13px; border-bottom: 1px solid var(--vscode-sideBarSectionHeader-border, rgba(128,128,128,.2)); }
  .loading-mark { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 5px; flex: none;
    color: var(--vscode-button-secondaryForeground, inherit); background: var(--vscode-button-secondaryBackground, rgba(128,128,128,.16));
    border: 1px solid var(--vscode-button-border, rgba(128,128,128,.35)); font: 600 11px var(--vscode-font-family); }
  .loading-title { font-size: 14px; font-weight: 600; }
  .loading-section { padding: 10px 2px 12px; border-bottom: 1px solid var(--vscode-sideBarSectionHeader-border, rgba(128,128,128,.2)); }
  .loading-heading { display: grid; grid-template-columns: 9px 1fr; align-items: center; gap: 5px; margin-bottom: 9px; }
  .loading-caret { width: 0; height: 0; border-top: 4px solid currentColor; border-left: 4px solid transparent; border-right: 4px solid transparent; opacity: .45; }
  .loading-line, .loading-field, .loading-button { border-radius: 3px; background: var(--vscode-sideBarSectionHeader-background, rgba(128,128,128,.18));
    animation: loadingShimmer 1.25s ease-in-out infinite alternate; }
  .loading-line { height: 7px; }
  .loading-line.heading { width: 34%; height: 8px; }
  .loading-line.short { width: 58%; }
  .loading-row { display: grid; grid-template-columns: minmax(54px, 28%) minmax(0, 1fr); align-items: center; gap: 9px; margin: 7px 0; }
  .loading-field { height: 24px; border: 1px solid var(--vscode-input-border, rgba(128,128,128,.16)); }
  .loading-actions { display: flex; gap: 6px; margin-top: 9px; }
  .loading-button { width: 66px; height: 23px; }
  .loading-button.secondary { width: 82px; opacity: .68; }
  @keyframes loadingShimmer { to { opacity: .45; } }
  @media (prefers-reduced-motion: reduce) { .loading-line, .loading-field, .loading-button { animation: none; } }
  footer { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 16px; }
  .grow { flex: 1; }
  .end { margin: 0 0 0 auto; }
  /* Shortcuts: one row per gesture, the key on the right is also the recorder. */
  .how { display: grid; grid-template-columns: 1fr auto; gap: 8px 10px; align-items: center; margin: 4px 0 2px; }
  .how b { display: block; font-weight: 600; }
  .how .muted { margin-top: 1px; }
  input.kbd { box-sizing: border-box; width: 78px; padding: 2px 4px; text-align: center; cursor: pointer; caret-color: transparent;
    font: 600 12px var(--vscode-editor-font-family, monospace); color: var(--vscode-keybindingLabel-foreground, inherit);
    background: var(--vscode-keybindingLabel-background, rgba(128,128,128,.17)); border: 1px solid var(--vscode-keybindingLabel-border, rgba(128,128,128,.35));
    border-bottom-color: var(--vscode-keybindingLabel-bottomBorder, rgba(128,128,128,.5)); border-radius: 3px; box-shadow: inset 0 -1px 0 rgba(128,128,128,.35); }
  input.kbd:placeholder-shown { font-weight: normal; opacity: .6; }
  .reddot { justify-self: center; width: 9px; height: 9px; margin: 0 34px; border: 1px solid #fff; border-radius: 50%; background: #e5484d; box-shadow: 0 0 2px #0006; }
  /* The selection dot as the user styled it (custom properties are set through CSSOM, which the CSP allows). */
  .seldot { flex: none; box-sizing: border-box; width: var(--s, 7px); height: var(--s, 7px); border: var(--b, 1px solid #fff); border-radius: var(--r, 50%);
    background: var(--bg, #e5484d); opacity: var(--o, .85); box-shadow: var(--sh, 0 0 2px #0006); }
  button.dotcell { justify-self: center; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; box-sizing: border-box;
    width: 78px; min-height: 30px; padding: 3px 0; color: inherit; background: transparent; border: 1px dashed transparent; border-radius: 4px; }
  button.dotcell:hover, button.dotcell[aria-expanded=true] { background: transparent; border-color: var(--vscode-focusBorder); }
  button.dotcell:hover .seldot { opacity: 1; }
  .dotcell .cap { font-size: 11px; line-height: 1; color: var(--vscode-textLink-foreground); }
  .dothead { display: flex; align-items: baseline; gap: 8px; }
  .dothead b { flex: 1; }
  .dotstage { display: flex; align-items: flex-end; gap: 3px; min-height: 40px; margin: 8px 0 4px; padding: 6px 10px; border-radius: 3px;
    background: var(--vscode-editor-background, #1f1f1f); }
  .dotstage .sample { padding: 0 1px; color: var(--vscode-editor-foreground, inherit); background: var(--vscode-editor-selectionBackground, #264f78); }
  .dotgrid { display: grid; grid-template-columns: auto 1fr; gap: 6px 10px; align-items: center; margin-top: 6px; }
  .dotgrid > label, .dotgrid > span { white-space: nowrap; }
  .dotgrid input[type=range] { flex: 1; min-width: 0; margin: 0; accent-color: var(--vscode-button-background); }
  .dotgrid output { min-width: 38px; text-align: right; font-variant-numeric: tabular-nums; opacity: .8; }
  input[type=color] { flex: none; width: 26px; height: 20px; padding: 0; border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.4)); border-radius: 3px; background: none; cursor: pointer; }
  .swatches { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
  button.swatch { width: 16px; height: 16px; padding: 0; border-radius: 50%; border: 1px solid rgba(128,128,128,.5); background: var(--c); }
  button.swatch:hover { background: var(--c); transform: scale(1.15); }
  button.swatch[aria-pressed=true] { outline: 2px solid var(--vscode-focusBorder); outline-offset: 1px; }
  .thumb { flex: none; width: 24px; height: 24px; border-radius: 3px; background: var(--img) center / contain no-repeat, rgba(128,128,128,.15); }
  .dotedit:focus { outline: none; }
  .disabled { opacity: .45; pointer-events: none; }
  .card { margin-top: 10px; padding: 8px 10px; border-radius: 4px; border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.25));
    background: var(--vscode-textBlockQuote-background, rgba(128,128,128,.08)); }
  .card .buttons { margin-top: 6px; }
  .quota { margin-top: 10px; padding: 8px 10px; border-radius: 4px; border: 1px solid var(--vscode-textLink-foreground, rgba(77,170,252,.65));
    background: color-mix(in srgb, var(--vscode-textLink-foreground, #4daafc) 8%, transparent); }
  .quota-title { font-weight: 600; }
  .quota-value { margin-top: 3px; font-size: 14px; font-weight: 600; }
  .quota-value.ok { color: var(--vscode-charts-green, var(--vscode-foreground)); }
  .quota button { width: 100%; margin-top: 8px; }
  .ok::before { content: '✓ '; color: var(--vscode-testing-iconPassed, #73c991); }
  .flash { animation: flash 1.6s ease-out; }
  @keyframes flash { 0%, 40% { outline: 2px solid var(--vscode-focusBorder); outline-offset: 2px; } 100% { outline: 2px solid transparent; outline-offset: 2px; } }
  /* Vocabulary: the latest entries, word over a one-line translation. */
  ul.vocab { list-style: none; margin: 4px 0 0; padding: 0; }
  ul.vocab li { padding: 5px 8px; border-left: 2px solid var(--vscode-textLink-foreground, #4daafc); margin-top: 4px; border-radius: 0 3px 3px 0;
    background: var(--vscode-textBlockQuote-background, rgba(128,128,128,.08)); }
  ul.vocab .w { font-weight: 600; overflow-wrap: anywhere; }
  ul.vocab .ph { margin-left: 6px; opacity: .65; font-size: 12px; }
  ul.vocab .tr { opacity: .8; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  ul.vocab.expanded { max-height: 360px; overflow-y: auto; padding-right: 2px; }
  .vocabfoot { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; margin-top: 6px; font-size: 12px; }
  .vocabfoot a[hidden] { display: none; }
  /* Release line: one quiet sentence, not an alert. */
  .note { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 6px; margin: 4px 0 2px; padding: 3px 0 3px 8px; font-size: 12px;
    border-left: 2px solid var(--vscode-textLink-foreground, #4daafc); }
  .note > span { min-width: 0; opacity: .85; overflow-wrap: anywhere; }
  .note button.icon { width: 18px; flex: none; opacity: .6; }
  .note button.icon:hover { opacity: 1; background: transparent; }
  /* Feedback: choice chips, a plain text field and a disclosed attachment. */
  .problem-notice { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 3px 8px; margin: 4px 0 8px; padding: 5px 7px;
    overflow: hidden; border-left: 2px solid var(--vscode-editorWarning-foreground, var(--vscode-inputValidation-warningBorder));
    background: var(--vscode-inputValidation-warningBackground, var(--vscode-textBlockQuote-background, transparent)); }
  .problem-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .problem-actions { white-space: nowrap; font-size: 11px; }
  .badge-off { font-size: 11px; }
  .problem-notice:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; margin: 2px 0 6px; }
  button.chip { padding: 1px 9px; border-radius: 10px; font-size: 12px; color: inherit; background: transparent;
    border: 1px solid var(--vscode-widget-border, rgba(128,128,128,.35)); }
  button.chip:hover { background: var(--vscode-toolbar-hoverBackground, rgba(128,128,128,.12)); }
  button.chip[aria-checked=true] { color: var(--vscode-button-foreground); background: var(--vscode-button-background); border-color: transparent; }
  textarea { box-sizing: border-box; width: 100%; min-height: 54px; padding: 4px 6px; resize: vertical; font: inherit;
    color: var(--vscode-input-foreground); background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, var(--vscode-widget-border, transparent)); border-radius: 2px; }
  textarea:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  textarea::placeholder { color: var(--vscode-input-placeholderForeground); }
  pre.diag { max-height: 140px; overflow: auto; margin: 4px 0 0; padding: 6px 8px; border-radius: 3px; font: 11px var(--vscode-editor-font-family, monospace);
    background: var(--vscode-textCodeBlock-background, rgba(128,128,128,.1)); white-space: pre-wrap; }
  .confirm { margin-top: 8px; font-size: 12px; }
</style></head><body aria-busy="true">
<div class="initial-loading" id="initialLoading" role="status" aria-live="polite">
  <div class="loading-brand"><span class="loading-mark" aria-hidden="true">文A</span><div><div class="loading-title">${s.loadingPanel}</div><div class="muted">${s.loadingPanelHint}</div></div></div>
  <div class="loading-section" aria-hidden="true">
    <div class="loading-heading"><span class="loading-caret"></span><span class="loading-line heading"></span></div>
    <div class="loading-row"><span class="loading-line short"></span><span class="loading-field"></span></div>
    <div class="loading-actions"><span class="loading-button"></span><span class="loading-button secondary"></span></div>
  </div>
  <div class="loading-section" aria-hidden="true">
    <div class="loading-heading"><span class="loading-caret"></span><span class="loading-line heading"></span></div>
    <div class="loading-row"><span class="loading-line short"></span><span class="loading-field"></span></div>
    <div class="loading-row"><span class="loading-line"></span><span class="loading-field"></span></div>
  </div>
  <div class="loading-section" aria-hidden="true">
    <div class="loading-heading"><span class="loading-caret"></span><span class="loading-line heading"></span></div>
    <div class="loading-row"><span class="loading-line short"></span><span class="loading-field"></span></div>
    <div class="loading-row"><span class="loading-line"></span><span class="loading-field"></span></div>
    <div class="loading-actions"><span class="loading-button"></span></div>
  </div>
</div>
<div class="banner" id="banner" role="alert" hidden><span id="bannerText"></span><button class="icon" id="bannerClose" title="${s.close}" aria-label="${s.close}">×</button></div>
<div class="card error" id="staleCard" role="alert" hidden></div>
<div class="note" id="releaseLine" hidden><span id="releaseLineText"></span><button class="icon" id="releaseClose" title="${s.close}" aria-label="${s.close}">×</button></div>
<details class="sec" data-sec="integration" open>
  <summary>${s.integration}</summary>
  <div class="status"><span class="dot" id="intDot"></span><span id="intText"></span></div>
  <div class="muted" id="intDetail"></div>
  <div class="buttons"><button id="enableBtn" class="primary" data-command="translateAnywhere.enable">${s.enable}</button>
    <button id="disableBtn" data-command="translateAnywhere.disable">${s.disable}</button></div>
</details>
<details class="sec" data-sec="shortcuts" open>
  <summary>${s.shortcuts}</summary>
  <div class="how">
    <div><b>${s.selectTitle}</b><div class="muted">${s.selectHint}</div></div>
    <button class="dotcell" id="dotBtn" title="${s.dotEditTitle}" aria-controls="dotEditor" aria-expanded="false"><span class="seldot" id="dotPreview"></span><span class="cap">${s.dotEdit}</span></button>
    <label for="scParagraph"><b>${s.paragraph}</b><div class="muted">${s.paragraphHint}</div></label>
    <input type="text" class="kbd" id="scParagraph" data-shortcut="shortcuts.paragraph" readonly placeholder="—">
    <label for="scFullPage"><b>${s.fullPage}</b><div class="muted">${s.fullPageHint}</div></label>
    <input type="text" class="kbd" id="scFullPage" data-shortcut="shortcuts.fullPage" readonly placeholder="—">
  </div>
  <div class="card dotedit" id="dotEditor" tabindex="-1" hidden>
    <div class="dothead"><b>${s.dotHeading}</b><a id="dotReset">${s.dotReset}</a></div>
    <div class="dotstage" aria-hidden="true"><span class="sample">${s.dotSample}</span><span class="seldot" id="dotStage"></span></div>
    <div class="dotgrid">
      <label for="dotSize">${s.dotSize}</label>
      <div class="inline"><input type="range" id="dotSize" data-key="dot.size" min="4" max="32" step="1"><output id="dotSizeOut"></output></div>
      <span>${s.dotColor}</span>
      <div class="swatches" id="dotColorRow">
        <button class="swatch" data-color="#e5484d"></button><button class="swatch" data-color="#f76b15"></button><button class="swatch" data-color="#ffc53d"></button>
        <button class="swatch" data-color="#30a46c"></button><button class="swatch" data-color="#0090ff"></button><button class="swatch" data-color="#8e4ec6"></button>
        <button class="swatch" data-color="#d6409f"></button><button class="swatch" data-color="#8b8d98"></button>
        <input type="color" id="dotColor" data-key="dot.color" title="${s.dotColor}" aria-label="${s.dotColor}">
      </div>
      <label for="dotBorderWidth">${s.dotBorder}</label>
      <div class="inline"><input type="range" id="dotBorderWidth" data-key="dot.borderWidth" min="0" max="4" step="1"><output id="dotBorderOut"></output>
        <input type="color" id="dotBorderColor" data-key="dot.borderColor" title="${s.dotBorder}" aria-label="${s.dotBorder}"></div>
      <label for="dotOpacity">${s.dotOpacity}</label>
      <div class="inline"><input type="range" id="dotOpacity" data-key="dot.opacity" min="0.2" max="1" step="0.05"><output id="dotOpacityOut"></output></div>
      <label for="dotShape">${s.dotShape}</label>
      <select id="dotShape" data-key="dot.shape"><option value="circle">${s.dotCircle}</option><option value="rounded">${s.dotRounded}</option></select>
      <label for="dotHoverThreshold">${s.dotHoverThreshold}</label>
      <div class="inline"><input type="range" id="dotHoverThreshold" data-key="dot.hoverThreshold" min="1" max="12" step="1"><output id="dotHoverThresholdOut"></output></div>
      <span>${s.dotImage}</span>
      <div class="inline"><span class="thumb" id="dotThumb" hidden></span><button id="dotPick">${s.dotUseImage}</button><a id="dotRemove" hidden>${s.dotRemoveImage}</a></div>
    </div>
    <div class="muted">${s.dotImageHint}</div>
    <div class="buttons"><button class="primary" id="dotDone">${s.done}</button></div>
  </div>
  <div class="muted">${s.worksIn} ${s.shortcutHint}</div>
  <div class="buttons"><button class="primary" id="tryBtn" data-command="translateAnywhere.tryIt">${s.tryIt}</button></div>
  <div class="card" id="mdCard">
    <div id="mdText"></div>
    <div class="buttons"><button id="mdSet" data-command="translateAnywhere.openMarkdownAsPreview">${s.mdSet}</button>
      <a id="mdUndo" data-command="translateAnywhere.openMarkdownAsText">${s.mdUndo}</a></div>
  </div>
</details>
<details class="sec" data-sec="translation" open>
  <summary>${s.translation}</summary>
  <label class="row" for="translationEngine">${s.engine}</label>
  <select id="translationEngine" data-key="translation.engine"><option value="online">${s.engineOnline}</option><option value="ai">${s.engineAI}</option><option value="offline">${s.engineOffline}</option></select>
  <div class="card" id="onlineSection" hidden>
    <div class="muted" id="onlineIntro" hidden></div>
    <label class="row" for="onlineProvider">${s.online}</label>
    <select id="onlineProvider" data-key="online.provider"><option value="google">${s.googleOnline}</option><option value="mymemory">${s.mymemoryOnline}</option><option value="aihorde">${s.aiHordeOnline}</option></select>
    <div id="onlineModelBox" hidden>
      <label class="row" for="onlineModelId">${s.onlineModel}</label>
      <div class="inline"><select id="onlineModelId" data-key="online.modelId"></select><button id="refreshOnlineModels">${s.refreshModels}</button></div>
      <div class="muted">${s.onlineModelHint}</div>
      <div class="muted error" id="onlineModelsError" hidden></div>
    </div>
    <div id="onlineSourceBox">
      <label class="row" for="onlineSourceLanguage">${s.sourceLanguage}</label><select id="onlineSourceLanguage" data-key="online.sourceLanguage"></select>
    </div>
    <div class="quota" id="myMemoryEmailBox" hidden>
      <div class="quota-title">${s.contactEmail}</div>
      <div class="quota-value" id="myMemoryEmailState"></div>
      <div class="muted" id="myMemoryEmailHint">${s.contactEmailHint}</div>
      <button data-command="translateAnywhere.setMyMemoryEmail" id="setMyMemoryEmail"></button>
    </div>
    <div class="muted" id="onlineHint"></div>
    <div class="muted" id="onlinePermission"></div>
    <div class="buttons"><button class="primary" id="onlineAllow" data-command="translateAnywhere.authorizeOnline">${s.onlineAllow}</button>
      <button id="onlineRevoke" data-command="translateAnywhere.revokeOnline" hidden>${s.onlineRevoke}</button></div>
  </div>
  <label class="row" for="targetLanguage">${s.target}</label><select id="targetLanguage" data-key="targetLanguage"></select>
  <label class="row" for="fullPageMode">${s.pageMode}</label>
  <select id="fullPageMode" data-key="fullPage.mode"><option value="translationOnly">${s.translationOnly}</option><option value="bilingual">${s.bilingual}</option></select>
  <label class="check"><input type="checkbox" id="autoAI" data-key="ai.autoTranslate">${s.autoAI}</label>
  <label class="check"><input type="checkbox" id="speechEnabled" data-key="speech.enabled">${s.speechEnabled}</label>
</details>
<details class="sec" data-sec="ai" id="aiSection" open>
  <summary>${s.ai}</summary>
  <label class="row" for="provider">${s.provider}</label><select id="provider" data-key="ai.provider"></select>
  <div id="vscodeAI">
    <label class="row" for="modelId">${s.model}</label>
    <div class="inline"><select id="modelId" data-key="ai.modelId"></select><button id="speedBtn" title="${s.speedTitle}">${s.speed}</button></div>
    <div class="muted" id="chooseHint" hidden>${s.noModelChosen}</div>
    <div class="muted" id="accessInfo" hidden>${s.needsAccess} <a data-command="translateAnywhere.authorizeAI">${s.allowAccess}</a></div>
    <div class="muted" id="speedInfo" aria-live="polite" hidden></div>
    <div class="muted" id="noModels" hidden>${s.noModels}</div>
  </div>
  <div id="httpAI" hidden>
    <label class="row" for="apiKeyInput">${s.apiKey} <span id="apiKeyOptional" class="muted"></span></label>
    <div class="inline"><input type="password" id="apiKeyInput" autocomplete="off" spellcheck="false"><button id="keyEye" title="${s.showKey}" aria-label="${s.showKey}">?</button></div>
    <div class="buttons"><button class="primary" id="saveKey">${s.saveKey}</button><button id="clearKey">${s.clearKey}</button><a id="keyLink" hidden>${s.getKey} ?</a></div>
    <div class="muted" id="keyState"></div>
    <label class="row" for="apiModel">${s.model}</label>
    <div class="inline"><input type="text" id="apiModel" data-key="ai.apiModel" list="modelList" spellcheck="false"><button id="fetchBtn">${s.fetch}</button></div>
    <div class="muted" id="apiModelsCount"></div><datalist id="modelList"></datalist>
    <label class="row" for="baseUrl">${s.baseUrl}</label><input type="text" id="baseUrl" data-key="ai.baseUrl" spellcheck="false">
    <div class="muted"><a id="resetBaseUrl" hidden>${s.resetUrl}</a></div>
    <div class="buttons"><button id="testProvider">${s.testConnection}</button></div>
    <div class="muted" id="providerTest" role="status" aria-live="polite" hidden></div>
  </div>
  <div class="muted error" id="aiError" hidden></div>
</details>
<details class="sec" data-sec="vocabulary" open>
  <summary>${s.vocabulary}<span class="badge" id="vocabBadge" hidden></span></summary>
  <div class="muted" id="vocabEmpty" hidden>${s.vocabEmpty}</div>
  <ul class="vocab" id="vocabList"></ul>
  <div class="vocabfoot"><a id="vocabToggle" role="button" tabindex="0" aria-controls="vocabList" hidden></a>
    <a id="vocabMore" data-command="translateAnywhere.openVocabulary" role="button" tabindex="0" hidden></a></div>
  <div class="buttons"><button class="primary" id="vocabOpen" data-command="translateAnywhere.openVocabulary">${s.open}</button>
    <button id="vocabExport" data-command="translateAnywhere.exportVocabulary">${s.export}</button>
    <button id="vocabRemove" data-command="translateAnywhere.removeVocabulary">${s.remove}</button></div>
</details>
<details class="sec" data-sec="dictionary" open>
  <summary>${s.dictionary}</summary>
  <div id="dictText"></div>
  <div class="muted" id="dictPath"></div>
  <div class="buttons"><button id="dictDownload" data-command="translateAnywhere.downloadDictionary">${s.download}</button>
    <button data-command="translateAnywhere.chooseDictionaryFile">${s.choose}</button>
    <button id="dictDefault" data-command="translateAnywhere.useDefaultDictionary">${s.useDefault}</button></div>
  <div id="deBox" hidden>
    <h4 class="sub">${s.germanDictionary}</h4>
    <div id="deText"></div>
    <div class="buttons"><button id="deDownload" data-command="translateAnywhere.downloadGermanDictionary">${s.download}</button></div>
  </div>
</details>
<details class="sec" data-sec="feedback" id="feedbackSec">
  <summary>${s.fbTitle}<span class="badge" id="fbBadge" hidden></span></summary>
  <div class="muted problem-notice" id="fbProblems" hidden><span class="problem-text" id="fbProblemsText"></span><span class="problem-actions"><a id="fbProblemsUse" role="button" tabindex="0">${s.fbProblemsUse}</a> &middot; <a id="fbProblemsIgnore" role="button" tabindex="0">${s.fbProblemsIgnore}</a> &middot; <a id="fbProblemsDisable" role="button" tabindex="0">${s.fbProblemsDisable}</a></span></div>
  <div class="chips" role="radiogroup" aria-label="${s.fbTitle}">
    <button class="chip" role="radio" data-kind="bug" aria-checked="true">${s.fbBug}</button><button class="chip" role="radio" data-kind="idea" aria-checked="false">${s.fbIdea}</button><button class="chip" role="radio" data-kind="praise" aria-checked="false">${s.fbPraise}</button><button class="chip" role="radio" data-kind="other" aria-checked="false">${s.fbOther}</button>
  </div>
  <label for="fbArea">${s.fbArea}</label>
  <select id="fbArea"><option value="">${s.fbAreaNone}</option>${['selection', 'paragraph', 'fullPage', 'markdown', 'browser', 'extensions', 'sidebar', 'other'].map((id, i) => `<option value="${id}">${s.fbAreas[i]}</option>`).join('')}</select>
  <textarea id="feedbackText" maxlength="4000" placeholder="${s.fbPlaceholder}" aria-label="${s.fbTitle}"></textarea>
  <div class="muted">${s.fbImage}</div>
  <div class="muted">${s.fbAttached} <a id="fbDiagToggle" role="button" tabindex="0" aria-controls="fbDiag" aria-expanded="false">${s.fbShow}</a></div>
  <pre class="diag" id="fbDiag" hidden></pre>
  <div class="buttons" id="fbButtons"><button class="primary" id="fbPost" hidden></button><button id="fbOpen">${s.fbOpen}</button><button id="fbCopy">${s.fbCopy}</button></div>
  <div class="confirm" id="fbConfirm" hidden><span id="fbConfirmText"></span><div class="muted">${s.fbBorrow}</div>
    <div class="buttons"><button class="primary" id="fbConfirmYes">${s.fbConfirmYes}</button><button id="fbConfirmNo">${s.fbCancel}</button></div></div>
  <div class="muted" id="fbStatus" role="status" aria-live="polite"></div>
  <div class="muted badge-off" id="fbBadgeOffLine" hidden>${s.fbBadgeOff} &middot; <a id="fbProblemsEnable" role="button" tabindex="0">${s.fbProblemsEnable}</a></div>
</details>
<label class="check"><input type="checkbox" id="showReleaseNotes" data-key="notifications.releaseNotes">${s.releaseNotifications}</label>
<div class="muted">${s.releaseNotificationsHint}</div>
<footer><a data-command="translateAnywhere.openSurfaceSettings">${s.surfaces}</a><a data-command="translateAnywhere.openSettings">${s.allSettings}</a><a data-command="translateAnywhere.showLog">${s.log}</a><span class="muted end" id="version"></span></footer>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const S = ${JSON.stringify(s)};
const INITIAL_STATE = ${snapshot};
const $ = id => document.getElementById(id);
const fmt = (text, ...args) => text.replace(/\\{(\\d)\\}/g, (_, i) => args[i]);
let state;
const option = (value, label) => { const o = document.createElement('option'); o.value = value; o.textContent = label; return o; };
function fill(select, items, value) {
  select.replaceChildren(...items.map(([v, l]) => option(v, l)));
  select.value = value;
}
const seconds = ms => (ms / 1000).toFixed(1) + 's';
const measured = m => m.timing && m.timing.status === 'ok';
function fillOnlineModels(s) {
  const nodes = [option('', S.onlineBestModel)];
  for (const model of s.onlineModels || []) {
    const label = model.id + (model.maxTokens ? ' · ' + model.maxTokens.toLocaleString() + ' ' + S.onlineTokens : '');
    nodes.push(option(model.id, label));
  }
  if (s.onlineModelId && !(s.onlineModels || []).some(model => model.id === s.onlineModelId)) {
    const missing = option(s.onlineModelId, s.onlineModelId + ' · ' + S.missingModel);
    missing.disabled = true;
    nodes.push(missing);
  }
  $('onlineModelId').replaceChildren(...nodes);
  $('onlineModelId').value = s.onlineModelId || '';
  $('onlineModelsError').textContent = s.onlineModelsError || '';
  $('onlineModelsError').hidden = !s.onlineModelsError;
}
// Recommended models, then the rest. Without a choice a disabled placeholder is shown instead of guessing.
function fillModels(s) {
  const label = m => {
    const name = m.missing ? m.id : m.name + (m.detail ? ' (' + m.detail + ')' : '');
    const note = m.missing ? S.missingModel : m.hidden ? S.hiddenModel : m.timing && !measured(m) ? (S[m.timing.status] || m.timing.status) : '';
    return (measured(m) ? seconds(m.timing.median) + ' · ' : '') + name + (note ? ' · ' + note : '');
  };
  const group = (title, list) => {
    const g = document.createElement('optgroup');
    g.label = title;
    g.append(...list.map(m => {
      const o = option(m.id, label(m));
      o.disabled = !!m.missing;
      return o;
    }));
    return g;
  };
  const nodes = [];
  if (!s.modelId) {
    const placeholder = option('', S.chooseModel);
    placeholder.disabled = true;
    nodes.push(placeholder);
  }
  const recommended = s.vscodeModels.filter(m => m.recommended);
  const other = s.vscodeModels.filter(m => !m.recommended);
  if (recommended.length) nodes.push(group(S.recommended, recommended));
  if (other.length) nodes.push(recommended.length ? group(S.otherModels, other) : group(S.model, other));
  $('modelId').replaceChildren(...nodes);
  $('modelId').value = s.modelId;
}
// Speed-test progress, then the fastest model with a one-click switch and why some models were skipped.
function renderSpeed(s) {
  const run = s.benchmark;
  $('speedBtn').disabled = !!run || !s.vscodeModels.length;
  $('speedBtn').textContent = !run ? S.speed : run.phase === 'advice' ? S.advising : fmt(S.testing, run.total ? Math.round(run.done / run.total * 100) : 0);
  const info = $('speedInfo');
  const lines = [];
  if (run) lines.push([run.phase === 'advice' ? S.advising : S.speedRunning]);
  else if (s.vscodeModels.some(m => m.timing)) {
    const byTime = s.vscodeModels.filter(measured).sort((a, b) => a.timing.median - b.timing.median);
    // A model the user's own AI judged lightweight comes first; without any advice the fastest one is shown.
    const pick = byTime.find(m => m.recommended);
    const fastest = byTime[0];
    const timeText = m => seconds(m.timing.median) + ' (' + fmt(S.firstWords, seconds(m.timing.first)) + ')';
    if (!fastest) lines.push([S.speedNone]);
    if (pick) lines.push([fmt(S.recommendedPick, pick.name, timeText(pick)), pick.id === s.modelId ? null : pick.id]);
    if (fastest && fastest !== pick) lines.push([fmt(S.fastest, fastest.name, timeText(fastest)), fastest.id === s.modelId ? null : fastest.id]);
    const skipped = s.vscodeModels.filter(m => m.timing && m.timing.status === 'unauthorized').length;
    if (skipped) lines.push([fmt(S.speedUnauthorized, skipped)]);
  }
  info.replaceChildren(...lines.map(([text, useId]) => {
    const line = document.createElement('div');
    line.textContent = text;
    if (useId) {
      const link = document.createElement('a');
      link.textContent = S.useIt;
      link.dataset.use = useId;
      line.append(' · ', link);
    }
    return line;
  }));
  info.hidden = !lines.length;
}
// Shows the newest few; the rest of what the host sent unfolds inline, anything beyond lives in the full list.
const VOCAB_FOLDED = 5;
let vocabExpanded = !!(vscode.getState() || {}).vocabExpanded;
function renderVocabulary(s) {
  const recent = s.vocabularyRecent || [];
  const extra = Math.max(0, recent.length - VOCAB_FOLDED);
  const expanded = vocabExpanded && extra > 0;
  const shown = expanded ? recent : recent.slice(0, VOCAB_FOLDED);
  $('vocabBadge').textContent = s.vocabularyCount;
  $('vocabBadge').hidden = !s.vocabularyCount;
  $('vocabEmpty').hidden = s.vocabularyCount > 0;
  $('vocabList').classList.toggle('expanded', expanded);
  $('vocabList').replaceChildren(...shown.map(entry => {
    const li = document.createElement('li');
    const word = document.createElement('span');
    word.className = 'w';
    word.textContent = entry.text;
    li.append(word);
    if (entry.phonetic) {
      const ph = document.createElement('span');
      ph.className = 'ph';
      ph.textContent = '/' + entry.phonetic + '/';
      li.append(ph);
    }
    if (entry.translation) {
      const tr = document.createElement('div');
      tr.className = 'tr';
      tr.textContent = entry.translation;
      tr.title = entry.translation;
      li.append(tr);
    }
    return li;
  }));
  $('vocabToggle').hidden = !extra;
  $('vocabToggle').textContent = expanded ? S.vocabShowLess : fmt(S.vocabShowMore, extra);
  $('vocabToggle').setAttribute('aria-expanded', String(expanded));
  const more = s.vocabularyCount - shown.length;
  $('vocabMore').hidden = !expanded || more <= 0;
  $('vocabMore').textContent = fmt(S.vocabMore, more);
  for (const id of ['vocabOpen', 'vocabExport', 'vocabRemove']) $(id).disabled = !s.vocabularyCount;
}
function render() {
  const s = state;
  $('showReleaseNotes').checked = s.releaseNotifications !== false;
  $('releaseLineText').textContent = s.releaseLineText || '';
  $('releaseLine').hidden = !s.releaseLine || !s.releaseLineText;
  $('intDot').classList.toggle('on', s.integration.enabled);
  $('intText').textContent = s.integration.enabled ? S.active : S.off;
  $('intDetail').textContent = s.integration.enabled ? s.integration.status : '';
  $('enableBtn').classList.toggle('primary', !s.integration.enabled);
  $('disableBtn').hidden = !s.integration.enabled;
  $('scParagraph').value = s.shortcuts.paragraph;
  $('scFullPage').value = s.shortcuts.fullPage;
  $('mdText').textContent = s.markdownPreviewDefault ? S.mdOn : S.mdOff;
  $('mdText').classList.toggle('ok', !!s.markdownPreviewDefault);
  $('mdSet').hidden = !!s.markdownPreviewDefault;
  $('mdUndo').hidden = !s.markdownPreviewDefault;
  fill($('targetLanguage'), s.languages.map(l => [l.code, l.label]), s.targetLanguage);
  $('fullPageMode').value = s.fullPageMode;
  $('autoAI').checked = s.autoAI;
  $('speechEnabled').checked = s.speechEnabled !== false;
  const engine = s.translationEngine || 'online';
  $('translationEngine').value = engine;
  $('autoAI').disabled = engine === 'offline';
  $('onlineSection').hidden = engine !== 'online';
  $('onlineIntro').hidden = !(s.newUser && engine === 'online');
  $('onlineIntro').textContent = S.onlineIntro;
  $('aiSection').hidden = engine !== 'ai';
  const onlineProvider = s.onlineProvider || 'google';
  $('onlineProvider').value = onlineProvider;
  $('onlineModelBox').hidden = onlineProvider !== 'aihorde';
  $('onlineSourceBox').hidden = onlineProvider === 'aihorde';
  $('myMemoryEmailBox').hidden = onlineProvider !== 'mymemory';
  if (onlineProvider === 'aihorde') fillOnlineModels(s);
  fill($('onlineSourceLanguage'), [['auto', S.detectLanguage], ...s.languages.map(l => [l.code, l.label])], s.onlineSourceLanguage || 'auto');
  $('onlineHint').textContent = onlineProvider === 'aihorde' ? S.aiHordeHint : onlineProvider === 'mymemory' ? S.myMemoryHint : S.onlineHint;
  if (onlineProvider === 'mymemory') {
    $('myMemoryEmailState').textContent = s.hasMyMemoryEmail ? S.contactEmailSaved : S.contactEmailMissing;
    $('myMemoryEmailState').classList.toggle('ok', !!s.hasMyMemoryEmail);
    $('myMemoryEmailHint').hidden = !!s.hasMyMemoryEmail;
    $('setMyMemoryEmail').textContent = s.hasMyMemoryEmail ? S.clearContactEmail : S.setContactEmail;
  }
  $('onlinePermission').textContent = s.onlineAuthorized ? S.onlineAllowed : S.onlineBlocked;
  $('onlinePermission').classList.toggle('ok', !!s.onlineAuthorized);
  $('onlinePermission').classList.toggle('error', !s.onlineAuthorized);
  $('onlineAllow').textContent = fmt(S.allowService, { aihorde: 'AI Horde', google: 'Google', mymemory: 'MyMemory' }[onlineProvider]);
  $('staleCard').hidden = !s.staleBridge;
  $('staleCard').textContent = s.staleBridge ? fmt(S.staleBridge, s.staleBridge) : '';
  $('onlineAllow').hidden = !!s.onlineAuthorized;
  $('onlineRevoke').hidden = !s.onlineAuthorized;
  fill($('provider'), s.providers.map(p => [p.id, p.label]), s.provider);
  const vs = s.provider === 'vscode';
  $('vscodeAI').hidden = !vs;
  $('httpAI').hidden = vs;
  if (vs) {
    fillModels(s);
    $('noModels').hidden = s.vscodeModels.length > 0;
    $('chooseHint').hidden = !!s.modelId || !s.vscodeModels.length;
    $('accessInfo').hidden = !s.modelId || s.modelAuthorized !== false;
    renderSpeed(s);
  } else {
    const d = s.providerDefaults;
    $('keyState').textContent = s.hasKey ? S.keySaved + (s.keyHint ? ' ' + s.keyHint : '') : d.keyOptional ? S.keyOptional : S.keyMissing;
    $('keyState').classList.toggle('ok', !!s.hasKey);
    $('keyState').classList.toggle('error', !s.hasKey && !d.keyOptional);
    $('clearKey').hidden = !s.hasKey;
    $('apiKeyOptional').textContent = d.keyOptional ? '(' + S.keyOptional + ')' : '';
    $('keyLink').hidden = !d.keyUrl;
    $('keyLink').dataset.url = d.keyUrl;
    if (document.activeElement !== $('apiModel')) $('apiModel').value = s.apiModel;
    $('apiModel').placeholder = d.model;
    const models = s.apiModels || [];
    $('modelList').replaceChildren(...models.map(m => option(m, m)));
    $('apiModelsCount').textContent = models.length ? fmt(S.modelsCount, models.length) : '';
    $('apiModelsCount').hidden = !models.length;
    if (document.activeElement !== $('baseUrl')) $('baseUrl').value = s.baseUrl;
    $('baseUrl').placeholder = d.baseUrl || 'https://?/v1';
    $('resetBaseUrl').hidden = !s.baseUrl || s.baseUrl === d.baseUrl;
  }
  renderVocabulary(s);
  const dict = s.dictionary;
  const kind = S[dict.kind] || '';
  $('dictText').classList.toggle('error', dict.status === 'error');
  $('dictText').textContent =
    dict.status === 'ready' ? fmt(S.dictReady, Number(dict.entries).toLocaleString(), kind) :
    dict.status === 'loading' ? S.dictLoading :
    dict.status === 'downloading' ? fmt(S.dictDownloading, dict.percent >= 0 ? dict.percent + '%' : (dict.received / 1048576).toFixed(1) + ' MB') :
    dict.status === 'missing' ? S.dictMissing :
    dict.status === 'error' ? fmt(S.dictError, dict.error) :
    dict.owner ? S.dictIdle : S.dictShared;
  $('dictPath').textContent = dict.path || '';
  $('dictDefault').hidden = !dict.path;
  $('dictDownload').hidden = dict.status === 'ready' || dict.status === 'downloading' || !!dict.path;
  const de = s.germanDictionary || { status: 'idle' };
  $('deText').classList.toggle('error', de.status === 'error');
  $('deText').textContent =
    de.status === 'ready' ? fmt(S.dictReady, Number(de.entries).toLocaleString(), S[de.kind] || '') :
    de.status === 'loading' ? S.dictLoading :
    de.status === 'downloading' ? fmt(S.dictDownloading, de.percent >= 0 ? de.percent + '%' : (de.received / 1048576).toFixed(1) + ' MB') :
    de.status === 'error' ? fmt(S.dictError, de.error) :
    de.enabled === false ? S.germanOff : dict.owner ? S.germanIdle : S.dictShared;
  $('deDownload').hidden = de.status === 'ready' || de.status === 'downloading' || de.status === 'loading';
  // The German block appears for a German UI or once a German word has been looked up.
  $('deBox').hidden = s.uiLanguage !== 'de' && !['ready', 'loading', 'downloading', 'error'].includes(de.status);
  $('version').textContent = 'v' + s.version;
  renderDot(s.dot);
}
// The selection dot drawn exactly as the injected UI draws it (see .imt-dot in ui.js).
let dot;
function paintDot(el, d) {
  const icon = !!d.icon;
  el.style.setProperty('--s', d.size + 'px');
  el.style.setProperty('--b', d.borderWidth + 'px solid ' + d.borderColor);
  el.style.setProperty('--r', icon ? '0' : d.shape === 'rounded' ? '28%' : '50%');
  el.style.setProperty('--bg', icon ? 'transparent url("' + d.icon + '") center / contain no-repeat' : d.color);
  el.style.setProperty('--o', d.opacity);
  el.style.setProperty('--sh', icon ? 'none' : '0 0 2px #0006');
}
function renderDot(d) {
  if (!d) return;
  dot = { ...d };
  paintDot($('dotPreview'), dot);
  paintDot($('dotStage'), dot);
  // A control the user is still holding keeps its value.
  const set = (id, value) => { if (document.activeElement !== $(id)) $(id).value = value; };
  set('dotSize', dot.size);
  set('dotBorderWidth', dot.borderWidth);
  set('dotOpacity', dot.opacity);
  set('dotColor', dot.color);
  set('dotBorderColor', dot.borderColor);
  set('dotShape', dot.shape);
  set('dotHoverThreshold', dot.hoverThreshold);
  dotOutputs();
  for (const sw of document.querySelectorAll('.swatch')) {
    sw.style.setProperty('--c', sw.dataset.color);
    sw.title = sw.dataset.color;
    sw.setAttribute('aria-label', S.dotColor + ' ' + sw.dataset.color);
    sw.setAttribute('aria-pressed', String(!dot.icon && sw.dataset.color.toLowerCase() === dot.color.toLowerCase()));
  }
  // With an image the fill color and shape are not visible, so those rows are dimmed.
  $('dotColorRow').classList.toggle('disabled', !!dot.icon);
  $('dotShape').disabled = !!dot.icon;
  $('dotThumb').hidden = !dot.icon;
  if (dot.icon) $('dotThumb').style.setProperty('--img', 'url("' + dot.icon + '")');
  $('dotThumb').title = dot.iconName || '';
  $('dotPick').textContent = dot.icon ? S.dotChangeImage : S.dotUseImage;
  $('dotRemove').hidden = !dot.icon;
}
function dotOutputs() {
  $('dotSizeOut').textContent = $('dotSize').value + ' px';
  $('dotBorderOut').textContent = $('dotBorderWidth').value + ' px';
  $('dotOpacityOut').textContent = Math.round($('dotOpacity').value * 100) + '%';
  $('dotHoverThresholdOut').textContent = $('dotHoverThreshold').value + ' px';
}
function toggleDotEditor(open = $('dotEditor').hidden) {
  $('dotEditor').hidden = !open;
  $('dotBtn').setAttribute('aria-expanded', String(open));
  vscode.setState({ ...(vscode.getState() || {}), dotEditor: open });
}
// Sliders and pickers repaint the preview while moving; the setting itself is written on "change".
const DOT_LIVE = { dotSize: 'size', dotBorderWidth: 'borderWidth', dotOpacity: 'opacity', dotHoverThreshold: 'hoverThreshold', dotColor: 'color', dotBorderColor: 'borderColor', dotShape: 'shape' };
for (const [id, key] of Object.entries(DOT_LIVE)) {
  $(id).addEventListener('input', () => {
    if (!dot) return;
    dot[key] = $(id).type === 'range' ? Number($(id).value) : $(id).value;
    paintDot($('dotPreview'), dot);
    paintDot($('dotStage'), dot);
    dotOutputs();
  });
}
$('dotBtn').addEventListener('click', () => {
  toggleDotEditor();
  if (!$('dotEditor').hidden) $('dotEditor').scrollIntoView({ block: 'nearest' });
});
$('dotDone').addEventListener('click', () => { toggleDotEditor(false); $('dotBtn').focus(); });
$('dotColorRow').addEventListener('click', event => {
  const sw = event.target.closest('.swatch');
  if (!sw) return;
  $('dotColor').value = sw.dataset.color;
  vscode.postMessage({ type: 'update', key: 'dot.color', value: sw.dataset.color });
});
$('dotPick').addEventListener('click', () => vscode.postMessage({ type: 'pickDotIcon' }));
$('dotRemove').addEventListener('click', () => vscode.postMessage({ type: 'removeDotIcon' }));
$('dotReset').addEventListener('click', () => vscode.postMessage({ type: 'resetDot' }));
if ((vscode.getState() || {}).dotEditor) toggleDotEditor(true);
// Large images are scaled down here (the extension host has no image decoder): fit into 64×64, keep transparency.
function resizeIcon(data, name) {
  const img = new Image();
  img.onload = () => {
    const box = 64, scale = Math.min(box / img.naturalWidth, box / img.naturalHeight, 1);
    const w = Math.max(1, Math.round(img.naturalWidth * scale)), h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = box;
    canvas.height = box;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, (box - w) / 2, (box - h) / 2, w, h);
    vscode.postMessage({ type: 'setDotIcon', data: canvas.toDataURL('image/png'), name });
  };
  img.onerror = () => { $('bannerText').textContent = S.dotImageBad; $('banner').hidden = false; };
  img.src = data;
}
function focusTarget(id) {
  if (id === 'modelId' && $('vscodeAI').hidden) id = 'apiModel';
  if (id === 'vocabList' && $('vocabList').hidden) id = 'vocabOpen';
  const el = $(id);
  if (!el) return;
  if (id === 'dotEditor') toggleDotEditor(true);
  const section = el.closest('details');
  if (section) section.open = true;
  el.scrollIntoView({ block: 'center' });
  el.focus();
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
  vscode.postMessage({ type: 'focused', target: id });
}
document.addEventListener('change', event => {
  const el = event.target;
  if (!el.dataset.key) return;
  vscode.postMessage({ type: 'update', key: el.dataset.key, value: el.type === 'checkbox' ? el.checked : el.value.trim() });
});
document.addEventListener('click', event => {
  const el = event.target.closest('[data-command]');
  if (el && !el.disabled) vscode.postMessage({ type: 'command', command: el.dataset.command });
  const use = event.target.closest('[data-use]');
  if (use) vscode.postMessage({ type: 'update', key: 'ai.modelId', value: use.dataset.use });
});
// Collapsed sections are remembered across reloads of the view.
const collapsed = new Set((vscode.getState() || {}).collapsed || []);
for (const section of document.querySelectorAll('details[data-sec]')) {
  if (collapsed.has(section.dataset.sec)) section.open = false;
  section.addEventListener('toggle', () => {
    collapsed[section.open ? 'delete' : 'add'](section.dataset.sec);
    vscode.setState({ ...(vscode.getState() || {}), collapsed: [...collapsed] });
  });
}
function toggleVocab() {
  vocabExpanded = !vocabExpanded;
  vscode.setState({ ...(vscode.getState() || {}), vocabExpanded });
  renderVocabulary(state);
  if (!vocabExpanded) $('vocabList').scrollTop = 0;
}
$('vocabToggle').addEventListener('click', toggleVocab);
for (const id of ['vocabToggle', 'vocabMore', 'fbProblemsUse', 'fbProblemsIgnore', 'fbProblemsDisable', 'fbProblemsEnable']) {
  $(id).addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    $(id).click();
  });
}
$('bannerClose').addEventListener('click', () => { $('banner').hidden = true; });
// Problems recorded by the extension in this session: a quiet path to report them, nothing is sent automatically.
function renderProblems(problems, badgeEnabled = true) {
  $('fbProblems').hidden = !problems;
  $('fbBadge').hidden = !problems || !badgeEnabled || !problems.count;
  $('fbProblemsDisable').hidden = !problems || !badgeEnabled;
  $('fbBadgeOffLine').hidden = badgeEnabled;
  if (!problems) return;
  $('fbBadge').textContent = String(problems.count);
  const latest = problems.latest || {};
  const label = (S.problemLabels || {})[latest.code] || latest.code;
  const repeat = latest.count > 1 ? ' ?' + latest.count : '';
  $('fbProblemsText').textContent = fmt(S.fbProblems, problems.total ?? problems.count, label + repeat);
  $('fbProblemsText').title = latest.code + (latest.detail ? ' - ' + latest.detail : '');
}
$('fbProblemsUse').addEventListener('click', () => vscode.postMessage({ type: 'reportProblem' }));
$('fbProblemsIgnore').addEventListener('click', () => { renderProblems(null); vscode.postMessage({ type: 'dismissProblems' }); });
$('fbProblemsDisable').addEventListener('click', () => { state.problemBadgeEnabled = false; renderProblems(state.problems, false); vscode.postMessage({ type: 'setProblemBadge', enabled: false }); });
$('fbProblemsEnable').addEventListener('click', () => vscode.postMessage({ type: 'setProblemBadge', enabled: true }));
$('releaseClose').addEventListener('click', () => { $('releaseLine').hidden = true; vscode.postMessage({ type: 'dismissReleaseLine' }); });
// Feedback: details load only when the section is opened; nothing leaves VS Code without a click.
let feedbackKind = 'bug';
let feedbackAccount = '';
let feedbackUrl = '';
function applyFeedbackPrefill(prefill) {
  if (!prefill || typeof prefill.text !== 'string') return;
  $('feedbackSec').open = true;
  if (['bug', 'idea', 'praise', 'other'].includes(prefill.kind)) {
    feedbackKind = prefill.kind;
    for (const chip of document.querySelectorAll('[data-kind]')) chip.setAttribute('aria-checked', String(chip.dataset.kind === feedbackKind));
  }
  if ([...$('fbArea').options].some(option => option.value === prefill.area)) $('fbArea').value = prefill.area;
  const text = prefill.text.slice(0, 4000);
  const errorLine = text.split(/\\n/, 1)[0];
  const existing = $('feedbackText').value;
  if (!existing) $('feedbackText').value = text;
  else if (errorLine && !existing.split(/\\r?\\n/).includes(errorLine)) $('feedbackText').value = (existing + '\\n' + errorLine).slice(0, 4000);
  feedbackStatus(S.fbPrefilled);
  focusTarget('feedbackText');
  vscode.postMessage({ type: 'feedbackPrefilled' });
}

const feedbackBusy = busy => { for (const id of ['fbOpen', 'fbCopy', 'fbPost', 'fbConfirmYes']) $(id).disabled = busy; };
function feedbackStatus(text, link) {
  feedbackUrl = link || '';
  $('fbStatus').textContent = text;
  if (link) {
    const view = document.createElement('a');
    view.textContent = S.fbView;
    view.addEventListener('click', () => vscode.postMessage({ type: 'external', url: feedbackUrl }));
    $('fbStatus').append(' ', view);
  }
}
function sendFeedback(action) {
  feedbackBusy(true);
  feedbackStatus(S.fbWorking);
  vscode.postMessage({ type: 'feedback', action, kind: feedbackKind, area: $('fbArea').value, text: $('feedbackText').value });
}
$('feedbackSec').addEventListener('toggle', () => { if ($('feedbackSec').open) vscode.postMessage({ type: 'feedbackInfo' }); });
for (const chip of document.querySelectorAll('[data-kind]')) {
  chip.addEventListener('click', () => {
    feedbackKind = chip.dataset.kind;
    for (const other of document.querySelectorAll('[data-kind]')) other.setAttribute('aria-checked', String(other === chip));
  });
}
function toggleDiag() {
  const open = $('fbDiag').hidden;
  $('fbDiag').hidden = !open;
  $('fbDiagToggle').textContent = open ? S.fbHide : S.fbShow;
  $('fbDiagToggle').setAttribute('aria-expanded', String(open));
}
$('fbDiagToggle').addEventListener('click', toggleDiag);
$('fbDiagToggle').addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggleDiag(); } });
$('fbOpen').addEventListener('click', () => sendFeedback('open'));
$('fbCopy').addEventListener('click', () => sendFeedback('copy'));
$('fbPost').addEventListener('click', () => {
  $('fbConfirmText').textContent = feedbackAccount === '*' ? S.fbConfirmAny : fmt(S.fbConfirm, feedbackAccount);
  $('fbButtons').hidden = true;
  $('fbConfirm').hidden = false;
  $('fbConfirmNo').focus();
});
const closeConfirm = () => { $('fbConfirm').hidden = true; $('fbButtons').hidden = false; };
$('fbConfirmNo').addEventListener('click', closeConfirm);
$('fbConfirmYes').addEventListener('click', () => { closeConfirm(); sendFeedback('post'); });
$('keyEye').addEventListener('click', () => {
  const reveal = $('apiKeyInput').type === 'password';
  $('apiKeyInput').type = reveal ? 'text' : 'password';
  $('keyEye').title = $('keyEye').ariaLabel = reveal ? S.hideKey : S.showKey;
});
const saveApiKey = () => {
  const key = $('apiKeyInput').value.trim();
  if (!key) return $('apiKeyInput').focus();
  vscode.postMessage({ type: 'setKey', provider: state.provider, key });
  $('apiKeyInput').value = '';
  $('apiKeyInput').type = 'password';
};
$('saveKey').addEventListener('click', saveApiKey);
$('apiKeyInput').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); saveApiKey(); } });
$('clearKey').addEventListener('click', () => vscode.postMessage({ type: 'clearKey', provider: state.provider }));
$('resetBaseUrl').addEventListener('click', () => vscode.postMessage({ type: 'update', key: 'ai.baseUrl', value: '' }));
$('testProvider').addEventListener('click', () => {
  $('testProvider').disabled = true;
  $('providerTest').hidden = false;
  $('providerTest').textContent = S.testingConnection;
  vscode.postMessage({ type: 'testProvider' });
});
$('keyLink').addEventListener('click', () => vscode.postMessage({ type: 'external', url: $('keyLink').dataset.url }));
$('speedBtn').addEventListener('click', () => {
  $('speedBtn').disabled = true;
  vscode.postMessage({ type: 'benchmark' });
});
$('refreshOnlineModels').addEventListener('click', () => {
  $('refreshOnlineModels').disabled = true;
  $('refreshOnlineModels').textContent = S.fetching;
  vscode.postMessage({ type: 'refreshOnlineModels' });
});
$('fetchBtn').addEventListener('click', () => {
  $('fetchBtn').disabled = true;
  $('fetchBtn').textContent = S.fetching;
  vscode.postMessage({ type: 'listModels' });
});
// Shortcut recorder: the pressed combination becomes the value, in the same "Alt+Z" format as settings.json.
for (const input of document.querySelectorAll('[data-shortcut]')) {
  input.addEventListener('keydown', event => {
    if (event.key === 'Tab') return;
    event.preventDefault();
    let value;
    if (['Backspace', 'Delete'].includes(event.key) && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) value = '';
    else {
      const code = event.code;
      const key = /^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit\\d$/.test(code) ? code.slice(5) : /^F\\d{1,2}$/.test(code) ? code :
        code === 'Space' ? 'Space' : code === 'Backquote' ? '\`' : '';
      if (!key) return;
      value = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Meta', key].filter(Boolean).join('+');
    }
    input.value = value;
    vscode.postMessage({ type: 'update', key: input.dataset.shortcut, value });
  });
}
function applyStateMessage(data) {
  if (data.type === 'state') {
    state = data.state;
    document.body.classList.add('ready');
    document.body.removeAttribute('aria-busy');
    render();
    renderProblems(state.problems, state.problemBadgeEnabled !== false);
    $('aiError').hidden = true;
    if (data.focus) focusTarget(data.focus);
    if (data.prefill) applyFeedbackPrefill(data.prefill);
  }
}
window.addEventListener('message', ({ data }) => {
  applyStateMessage(data);
  if (data.type === 'error') { $('bannerText').textContent = data.message; $('banner').hidden = false; }
  if (data.type === 'resizeIcon') resizeIcon(data.data, data.name);
  if (data.type === 'feedbackInfo') {
    $('fbDiag').textContent = data.diagnostics;
    feedbackAccount = data.account || '';
    $('fbPost').hidden = !feedbackAccount;
    $('fbPost').textContent = feedbackAccount === '*' ? S.fbPostAny : fmt(S.fbPost, feedbackAccount);
  }
  if (data.type === 'feedbackDone') {
    feedbackBusy(false);
    if (data.error) feedbackStatus(data.error);
    else if (!data.ok) feedbackStatus(data.cancelled ? S.fbNotPosted : '');
    else if (data.action === 'post') { feedbackStatus(fmt(S.fbPosted, data.number), data.url); $('feedbackText').value = ''; }
    else feedbackStatus(data.action === 'copy' ? S.fbCopied : data.copied ? S.fbOpenedCopied : S.fbOpened);
  }
  if (data.type === 'providerTest') {
    $('testProvider').disabled = false;
    $('providerTest').hidden = false;
    const r = data.result || {};
    $('providerTest').textContent = r.ok ? '? ' + r.elapsed + ' ms ? ' + r.model : r.error || 'Failed';
    $('providerTest').classList.toggle('error', !r.ok);
    $('providerTest').classList.toggle('ok', !!r.ok);
  }
  if (data.type === 'models') {
    $('fetchBtn').disabled = false;
    $('fetchBtn').textContent = S.fetch;
    if (data.error) { $('aiError').textContent = data.error; $('aiError').hidden = false; return; }
    $('modelList').replaceChildren(...data.models.map(m => option(m, m)));
    $('apiModel').focus();
  }
  if (data.type === 'onlineModels') {
    $('refreshOnlineModels').disabled = false;
    $('refreshOnlineModels').textContent = S.refreshModels;
    if (data.error) {
      state.onlineModelsError = data.error;
      fillOnlineModels(state);
      return;
    }
    state.onlineModels = data.models;
    state.onlineModelsError = '';
    fillOnlineModels(state);
  }
});
if (INITIAL_STATE) applyStateMessage({ type: 'state', state: INITIAL_STATE });
vscode.postMessage({ type: 'ready' });
</script></body></html>`;
  }
}

module.exports = { SettingsPanel, STRINGS };
