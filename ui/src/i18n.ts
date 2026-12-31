import { i18n, tr, type MessageBundle } from "@hikoo-core/ai-weaver-ui";

const ECHOES_MESSAGES: MessageBundle = {
  "echoes.tabs.aria": { "zh-CN": "历史会话分区", en: "History sections" },
  "echoes.tabs.sessions": { "zh-CN": "会话记录", en: "Sessions" },
  "echoes.tabs.sources": { "zh-CN": "来源管理", en: "Sources" },
  "echoes.tabs.knowledge": { "zh-CN": "知识沉淀", en: "Knowledge" },
  "echoes.tabs.identities": { "zh-CN": "身份", en: "Identities" },
  "echoes.tabs.cliWorkbench": { "zh-CN": "CLI 工作台", en: "CLI Bench" },
  "echoes.tabs.harnesses": { "zh-CN": "本机引擎", en: "Local Engines" },
  "echoes.tabs.settings": { "zh-CN": "设置", en: "Settings" },
  "echoes.sessions.resumeCli": { "zh-CN": "在终端继续…", en: "Resume in CLI…" },
  "echoes.sessions.viewContext": { "zh-CN": "查看上下文", en: "Read Context" },
  "echoes.sessions.viewContextCount": { "zh-CN": "查看上下文 ({count})", en: "Read Context ({count})" },
  "echoes.sessions.msgCount": { "zh-CN": "{count} 条", en: "{count} msgs" },

  "echoes.source.workspace": { "zh-CN": "工作区会话", en: "Workspace Sessions" },
  "echoes.source.relay": { "zh-CN": "多身份接力", en: "Relay Sessions" },
  "echoes.source.standalone": { "zh-CN": "独立会话", en: "Standalone Sessions" },
  "echoes.source.native": { "zh-CN": "原生 CLI 会话", en: "Native CLI Sessions" },

  "echoes.match.title": { "zh-CN": "标题", en: "Title" },
  "echoes.match.tag": { "zh-CN": "标签", en: "Tag" },
  "echoes.match.note": { "zh-CN": "备注", en: "Note" },
  "echoes.match.content": { "zh-CN": "正文", en: "Content" },

  "echoes.sort.updated": { "zh-CN": "最近更新", en: "Recently Updated" },
  "echoes.sort.title": { "zh-CN": "按标题", en: "By Title" },

  "echoes.filter.source": { "zh-CN": "来源", en: "Source" },
  "echoes.filter.sourceKind": { "zh-CN": "来源类型", en: "Source Type" },
  "echoes.filter.harness": { "zh-CN": "AI 引擎", en: "AI Engine" },
  "echoes.filter.workspace": { "zh-CN": "工作区", en: "Workspace" },
  "echoes.filter.tags": { "zh-CN": "我的标签", en: "My Tags" },
  "echoes.filter.timeRange": { "zh-CN": "时间范围", en: "Time Range" },
  "echoes.filter.24h": { "zh-CN": "近 24 小时", en: "Last 24h" },
  "echoes.filter.7d": { "zh-CN": "近 7 天", en: "Last 7d" },
  "echoes.filter.30d": { "zh-CN": "近 30 天", en: "Last 30d" },
  "echoes.filter.indexedYes": { "zh-CN": "已索引", en: "Indexed" },
  "echoes.filter.state": { "zh-CN": "状态", en: "State" },
  "echoes.filter.enabled": { "zh-CN": "已启用", en: "Enabled" },
  "echoes.filter.disabled": { "zh-CN": "已停用", en: "Disabled" },

  "echoes.sessions.listTitle": { "zh-CN": "会话记录", en: "Sessions" },
  "echoes.sessions.listAria": { "zh-CN": "会话记录列表", en: "Session history list" },
  "echoes.sessions.listLoading": { "zh-CN": "正在读取会话记录…", en: "Loading sessions…" },
  "echoes.sessions.filterDynamicHint": {
    "zh-CN": "接入引擎或同步会话后，将自动出现按工作区、AI 引擎与标签筛选。",
    en: "Workspace, AI engine, and tag filters appear automatically once engines are connected or sessions are synced.",
  },
  "echoes.sessions.emptyDynamicFiltersHint": {
    "zh-CN": "接入本机 AI 引擎或在「来源管理」启用对应会话目录后，此处将自动呈现历史记录及工作区、引擎与标签筛选。",
    en: "Connect a local AI engine or enable session sources in Sources to browse history with workspace, engine, and tag filters.",
  },
  "echoes.sessions.searchPh": { "zh-CN": "检索会话…", en: "Search sessions…" },
  "echoes.sessions.indexMenu": { "zh-CN": "索引选项", en: "Index options" },
  "echoes.sessions.refreshIndex": { "zh-CN": "同步搜索索引", en: "Sync Search Index" },
  "echoes.sessions.forceRebuildIndex": { "zh-CN": "强制重建索引", en: "Rebuild Search Index" },
  "echoes.sessions.refresh": { "zh-CN": "刷新", en: "Refresh" },
  "echoes.sessions.moreActions": { "zh-CN": "更多操作", en: "More actions" },
  "echoes.sessions.resetFilter": { "zh-CN": "重置筛选", en: "Reset Filters" },
  "echoes.sessions.emptySearch": { "zh-CN": "没有命中该关键词的会话，可更换关键词或刷新索引后再试。", en: "No sessions matched this query. Try another keyword or refresh the search index." },
  "echoes.sessions.emptySearchIndexing": { "zh-CN": "暂无匹配结果，后台仍在整理历史索引，可稍后再试或更换关键词。", en: "No matches yet. History indexing is still running in the background—try again shortly or use another keyword." },
  "echoes.sessions.searchLoading": { "zh-CN": "正在检索会话…", en: "Searching sessions…" },
  "echoes.sessions.searchErrTitle": { "zh-CN": "搜索会话失败", en: "Session search failed" },
  "echoes.sessions.emptyFiltered": { "zh-CN": "当前筛选条件下暂无匹配会话。", en: "No sessions match the current filters." },
  "echoes.sessions.emptyAll": { "zh-CN": "当前来源范围内暂无会话记录。", en: "No session records found in the enabled sources." },
  "echoes.sessions.selectTitle": { "zh-CN": "选择一条会话回看", en: "Select a session to inspect" },
  "echoes.sessions.selectText": { "zh-CN": "可按来源、AI 引擎、工作区与标签筛选历史对话，支持全文检索、延续会话与跨身份预览交接。", en: "Filter past conversations by source, AI engine, workspace, or tag; search, continue, or hand off." },
  "echoes.sessions.backList": { "zh-CN": "返回列表", en: "Back to List" },
  "echoes.sessions.running": { "zh-CN": "运行中", en: "Running" },
  "echoes.sessions.cacheOnly": { "zh-CN": "仅缓存", en: "Cache Only" },
  "echoes.sessions.archived": { "zh-CN": "历史存档", en: "Archived" },
  "echoes.sessions.batchAria": { "zh-CN": "批量提炼操作栏", en: "Batch distill actions" },
  "echoes.sessions.batchCount": { "zh-CN": "已选 {count} 条", en: "{count} selected" },
  "echoes.sessions.selectVisible": { "zh-CN": "全选当前({count})", en: "Select Visible ({count})" },
  "echoes.sessions.clearChecks": { "zh-CN": "清空", en: "Clear" },
  "echoes.sessions.distillAction": { "zh-CN": "知识提炼…", en: "Distill…" },
  "echoes.sessions.distillShort": { "zh-CN": "知识提炼", en: "Distill" },
  "echoes.sessions.continue": { "zh-CN": "延续会话", en: "Continue" },
  "echoes.sessions.toRelay": { "zh-CN": "转入多身份工作台续聊", en: "Continue in Relay" },
  "echoes.sessions.handoff": { "zh-CN": "跨身份交接…", en: "Handoff…" },
  "echoes.sessions.handoffShort": { "zh-CN": "跨身份交接", en: "Handoff" },
  "echoes.sessions.clearMeta": { "zh-CN": "清空标签备注", en: "Clear Tags & Note" },
  "echoes.sessions.clearMetaConfirm": { "zh-CN": "确认清空该会话的全部标签与备注？原对话文件不受影响。", en: "Clear all local tags and note for this session? Original files stay untouched." },

  "echoes.detail.workspaceMember": { "zh-CN": "工作区 / 成员", en: "Workspace / Member" },
  "echoes.detail.speaker": { "zh-CN": "发言人 / 身份", en: "Speaker / Identity" },
  "echoes.detail.subtabAria": { "zh-CN": "会话详情分区", en: "Session detail sections" },
  "echoes.detail.tabTranscript": { "zh-CN": "上下文", en: "Context" },
  "echoes.detail.tabMeta": { "zh-CN": "信息与备注", en: "Info & Note" },
  "echoes.detail.expandFull": { "zh-CN": "全宽阅读", en: "Full Width" },
  "echoes.detail.restoreSplit": { "zh-CN": "双栏视图", en: "Split View" },
  "echoes.detail.retry": { "zh-CN": "重试", en: "Retry" },
  "echoes.detail.status": { "zh-CN": "会话状态", en: "Status" },
  "echoes.detail.node": { "zh-CN": "执行节点", en: "Node" },
  "echoes.detail.updated": { "zh-CN": "更新时间", en: "Updated" },
  "echoes.detail.nativeId": { "zh-CN": "原生会话 ID：{id}", en: "Native Session ID: {id}" },
  "echoes.detail.cacheTitle": { "zh-CN": "当前仅命中本地全文索引缓存", en: "Matched local full-text cache only" },
  "echoes.detail.cacheSnippet": { "zh-CN": "命中摘录：{text}", en: "Snippet: {text}" },
  "echoes.detail.cacheFallback": { "zh-CN": "原会话不在当前实时列表中，下方将尝试回读原始记录。", en: "Session is not in the live list; attempting to read original history below." },
  "echoes.detail.metaTitle": { "zh-CN": "标签与备注", en: "Tags & Note" },
  "echoes.detail.metaSub": { "zh-CN": "标签增删立即落盘本机；备注修改后点击下方「保存」生效。", en: "Local tags save immediately; click Save below to persist note edits." },
  "echoes.detail.notePh": { "zh-CN": "添加简短备注（便于后续检索）…", en: "Add a short note for future search…" },
  "echoes.detail.saveNote": { "zh-CN": "保存备注", en: "Save Note" },
  "echoes.detail.noteSaveFail": { "zh-CN": "保存备注失败（可修改或直接重试）", en: "Failed to save note (edit or retry)" },
  "echoes.detail.noteDiscardTitle": { "zh-CN": "放弃未保存的标签与备注？", en: "Discard unsaved tags and note?" },
  "echoes.detail.noteDiscardText": { "zh-CN": "当前会话的标签或备注修改尚未保存，切换会话后会丢失未保存改动。", en: "Your tag or note edits for this session haven't been saved yet. Switching sessions will discard them." },
  "echoes.detail.noteDiscardConfirm": { "zh-CN": "放弃并切换", en: "Discard & Switch" },
  "echoes.detail.noteDiscardBackText": { "zh-CN": "当前会话的标签或备注修改尚未保存，返回列表后会丢失未保存改动。", en: "Your tag or note edits for this session haven't been saved yet. Returning to the list will discard them." },
  "echoes.detail.noteDiscardBackConfirm": { "zh-CN": "放弃并返回", en: "Discard & Go Back" },
  "echoes.gen.totalBadge": { "zh-CN": "共 {count} 代", en: "{count} gens" },
  "echoes.gen.switcherLabel": { "zh-CN": "会话世代", en: "Generation" },
  "echoes.gen.latestOption": { "zh-CN": "第 {gen} 代（当前）", en: "Gen {gen} (Latest)" },
  "echoes.gen.prevOption": { "zh-CN": "第 {gen} 代", en: "Gen {gen}" },
  "echoes.gen.viewingPrev": { "zh-CN": "回看前代 · 共 {count} 代", en: "Earlier gen · {count} gens" },
  "echoes.gen.backLatest": { "zh-CN": "回到最新代", en: "Latest Gen" },
  "echoes.gen.hitGen": { "zh-CN": "命中第 {gen} 代 · {field}", en: "Matched Gen {gen} · {field}" },
  "echoes.detail.transcriptTitle": { "zh-CN": "对话上下文", en: "Conversation Transcript" },
  "echoes.detail.transcriptSub": { "zh-CN": "只读回看原始会话内容，不改动原客户端记录。", en: "Read-only transcript view; original client files are never modified." },
  "echoes.detail.historyErrTitle": { "zh-CN": "暂时无法读取会话正文", en: "Unable to read session history" },
  "echoes.detail.historyLoading": { "zh-CN": "正在读取会话历史…", en: "Loading session history…" },
  "echoes.detail.historyEmpty": { "zh-CN": "该会话暂无可展示的历史消息。", en: "No history messages available for this session." },
  "echoes.detail.loadOlder": { "zh-CN": "加载更早消息", en: "Load Older Messages" },
  "echoes.pill.unsaved": { "zh-CN": "未保存", en: "Unsaved" },
  "echoes.pill.instant": { "zh-CN": "即时生效", en: "Instant" },
  "echoes.pill.readonly": { "zh-CN": "只读存档", en: "Read-Only" },

  "echoes.sources.cardTitle": { "zh-CN": "索引与采集范围", en: "Indexing & Source Scope" },
  "echoes.sources.cardSub": { "zh-CN": "勾选来源开关立即生效；仅只读扫描并建立本地检索索引，绝不改动原记录。", en: "Source toggles apply immediately; read-only scanning never alters original records." },
  "echoes.sources.totalIndexed": { "zh-CN": "已索引会话", en: "Indexed Sessions" },
  "echoes.sources.lastIndexed": { "zh-CN": "最近索引时间", en: "Last Indexed" },
  "echoes.sources.enabledWs": { "zh-CN": "启用工作区会话", en: "Enabled Workspace Sources" },
  "echoes.sources.nativeScan": { "zh-CN": "原生 CLI 会话采集", en: "Native CLI Collection" },
  "echoes.sources.includeStandalone": { "zh-CN": "采集独立会话", en: "Collect Standalone Sessions" },
  "echoes.sources.includeNative": { "zh-CN": "采集原生 CLI 会话", en: "Collect Native CLI Sessions" },
  "echoes.sources.syncAll": { "zh-CN": "同步搜索索引", en: "Sync Search Index" },
  "echoes.sources.forceRebuild": { "zh-CN": "强制重建索引", en: "Force Rebuild" },
  "echoes.sources.clearCache": { "zh-CN": "清空本地缓存", en: "Clear Local Cache" },
  "echoes.sources.filterPh": { "zh-CN": "筛选来源…", en: "Filter sources…" },
  "echoes.sources.listAria": { "zh-CN": "会话来源列表", en: "Session sources list" },
  "echoes.sources.viewSessions": { "zh-CN": "查看会话", en: "View Sessions" },
  "echoes.sources.syncOne": { "zh-CN": "仅同步此源", en: "Sync This Source" },
  "echoes.sources.syncing": { "zh-CN": "同步中…", en: "Syncing…" },
  "echoes.sources.moreActions": { "zh-CN": "更多来源操作", en: "More source actions" },
  "echoes.sources.clearOne": { "zh-CN": "清空缓存", en: "Clear Cache" },
  "echoes.sources.clearOneTitle": { "zh-CN": "清空来源缓存「{name}」", en: "Clear cache for \"{name}\"" },
  "echoes.sources.disable": { "zh-CN": "停用来源", en: "Disable Source" },
  "echoes.sources.disableTitle": { "zh-CN": "停用来源「{name}」", en: "Disable source \"{name}\"" },
  "echoes.sources.disableConfirmText": {
    "zh-CN": "停用后仅在列表中隐藏并跳过索引，不修改或删除磁盘文件。确认停用？",
    en: "Disabling hides this source from the list and skips indexing without modifying or deleting files on disk. Continue?",
  },
  "echoes.sources.enable": { "zh-CN": "启用来源", en: "Enable Source" },
  "echoes.sources.clearAllTitle": { "zh-CN": "清空本地全文索引缓存", en: "Clear Local Index Cache" },
  "echoes.sources.clearAllText": { "zh-CN": "此操作仅清空本地 index.json 检索缓存（下次可随时重新同步），绝不会修改或删除任何原始会话文件、标签或备注。", en: "Clears only local index.json cache; never touches original session files, tags, or notes." },
  "echoes.sources.standaloneSub": { "zh-CN": "通过 Hikoo 独立启动的会话记录；停用后仅从列表隐藏并跳过索引。", en: "Sessions launched standalone via Hikoo; disabling hides them from list and skips indexing." },
  "echoes.sources.standaloneMeta": { "zh-CN": "来源 · 独立会话", en: "Source · Standalone Sessions" },
  "echoes.sources.wsMeta": { "zh-CN": "工作区会话 · {id}", en: "Workspace · {id}" },
  "echoes.sources.nativeRegistered": { "zh-CN": "已登记 AI 引擎：{names}", en: "Registered AI engines: {names}" },
  "echoes.sources.nativeOrphan": { "zh-CN": "当前无已登记 AI 引擎（仅保留本地缓存索引）", en: "No registered AI engine (local cache index only)" },
  "echoes.sources.nativeMetaReg": { "zh-CN": "原生 CLI 会话 · 已登记 AI 引擎", en: "Native CLI Sessions · Registered" },
  "echoes.sources.nativeMetaCache": { "zh-CN": "原生 CLI 会话 · 残留缓存", en: "Native CLI Sessions · Cached Only" },
  "echoes.sources.clearAllConfirm": { "zh-CN": "确认清空", en: "Clear Cache" },

  "echoes.status.count": { "zh-CN": "{count} 条会话", en: "{count} sessions" },
  "echoes.status.indexing": { "zh-CN": "正在整理索引…", en: "Indexing…" },
  "echoes.status.indexingProgress": { "zh-CN": "正在整理索引 {done}/{total}", en: "Indexing {done}/{total}" },
  "echoes.status.readonly": { "zh-CN": "只读历史存档 · 不改动原始记录", en: "Read-only archive · originals untouched" },
  "echoes.status.syncTime": { "zh-CN": "同步时间", en: "Synced" },

  // #20 Embedded lightweight enqueue & standalone L1 knowledge
  "echoes.historian.l1Label": { "zh-CN": "全局知识库 (L1)", en: "Global Knowledge (L1)" },
  "echoes.historian.l3Label": { "zh-CN": "工作区纪要 (L3)", en: "Workspace Chronicle (L3)" },
  "echoes.historian.l2Label": { "zh-CN": "仓库知识 (L2)", en: "Repository Knowledge (L2)" },
  "echoes.historian.standaloneIdTitle": { "zh-CN": "默认知识提炼身份（仅写入全局默认 ~/.hikoo/historian.json）", en: "Default Knowledge Identity (~/.hikoo/historian.json)" },
  "echoes.historian.standaloneIdSub": { "zh-CN": "独立窗口仅读写全局 L1 知识库；切换身份仅更新默认身份字段，不覆盖其他全局策略。", en: "Standalone window manages L1 global notes; changing identity patches only the identity field." },
  "echoes.historian.standaloneIdPh": { "zh-CN": "选择默认知识提炼身份或本机原生引擎…", en: "Choose default Knowledge identity or engine…" },
  "echoes.historian.standaloneIdSaved": { "zh-CN": "已更新全局默认知识提炼身份。", en: "Updated global default Knowledge identity." },
  "echoes.historian.distillFromSessions": { "zh-CN": "从会话提炼…", en: "Distill from Sessions…" },

  "echoes.enqueue.title": { "zh-CN": "入队知识提炼", en: "Queue Knowledge Distillation" },
  "echoes.enqueue.eyebrow": { "zh-CN": "轻量触发 · 统一在「知识库 → 提炼任务」审阅入库", en: "Lightweight Trigger · Review Draft in Knowledge → Distill Jobs" },
  "echoes.enqueue.selectedCount": { "zh-CN": "已选 {count} 条离线会话作为提炼素材", en: "{count} offline session(s) selected as source material" },
  "echoes.enqueue.policyGlobal": { "zh-CN": "生效策略：全局默认", en: "Active Policy: Global Default" },
  "echoes.enqueue.policyOverride": { "zh-CN": "生效策略：工作区覆写", en: "Active Policy: Workspace Override" },
  "echoes.enqueue.adjustPolicy": { "zh-CN": "调整知识提炼策略 →", en: "Adjust Knowledge Policy →" },
  "echoes.enqueue.missingId": { "zh-CN": "尚未配置知识库默认身份。可先在下方临时指定身份，或前往「知识库配置」设置全局默认身份。", en: "No default Knowledge identity configured. Pick a one-off identity below or set a global default in Knowledge Config." },
  "echoes.enqueue.centerUnavailable": { "zh-CN": "知识任务中心当前不可用，请确认主应用「如AI所书」已就绪。", en: "Knowledge Job Center is currently unavailable. Check that As AI Has Written is ready." },
  "echoes.enqueue.targetTier": { "zh-CN": "预期落盘层级", en: "Target Knowledge Tier" },
  "echoes.enqueue.identityOverride": { "zh-CN": "执行身份（留空则沿用生效策略）", en: "Identity (Leave blank for active policy)" },
  "echoes.enqueue.topic": { "zh-CN": "主题标签（可选）", en: "Topic (Optional)" },
  "echoes.enqueue.topicPh": { "zh-CN": "例如：排障复盘、接口约定", en: "e.g. Troubleshooting notes, API design" },
  "echoes.enqueue.instruction": { "zh-CN": "提炼要求", en: "Distillation Instruction" },
  "echoes.enqueue.instructionPh": { "zh-CN": "例如：提炼关键结论、踩坑点与后续行动项，保留来源会话引用。", en: "e.g. Extract key decisions, pitfalls, and action items with session citations." },
  "echoes.enqueue.submit": { "zh-CN": "入队提炼任务", en: "Queue Distillation" },
  "echoes.enqueue.cancel": { "zh-CN": "取消", en: "Cancel" },
  "echoes.enqueue.toastTitle": { "zh-CN": "已加入知识提炼队列", en: "Queued Knowledge Distillation" },
  "echoes.enqueue.toastAction": { "zh-CN": "查看提炼任务 →", en: "View Distill Job →" },
  "echoes.enqueue.statusQueued": { "zh-CN": "已入队知识提炼任务，可前往「知识库 → 提炼任务」查看进度与审阅草稿。", en: "Queued distillation job. Track progress and review draft in Knowledge → Distill Jobs." },

  "echoes.guide.title": { "zh-CN": "历史会话 · 速查指引", en: "History · Quick Guide" },
  "echoes.guide.goKnowledge": { "zh-CN": "前往知识沉淀", en: "Open Knowledge" },
  "echoes.guide.subtitle": {
    "zh-CN": "把电脑上各个 AI 工具的聊天记录收在一起，随时搜索、接着聊。只读取，不改原记录。",
    en: "Collects chat histories from your AI tools in one place to search and resume — read-only, originals untouched.",
  },
  "echoes.guide.s.syncTitle": {
    "zh-CN": "收集本机的 AI 聊天记录",
    en: "Collect local AI chat histories",
  },
  "echoes.guide.s.syncDetail": {
    "zh-CN": "读取各 AI 工具保存在本机的聊天记录并建立搜索；只读取，不改原文件。",
    en: "Reads the chat logs your AI tools keep on this computer and builds a search index — read-only.",
  },
  "echoes.guide.s.syncAction": { "zh-CN": "立即同步全部", en: "Sync All Now" },
  "echoes.guide.s.syncBusy": { "zh-CN": "正在同步…", en: "Syncing…" },
  "echoes.guide.s.searchTitle": {
    "zh-CN": "用关键词找回旧对话",
    en: "Find old chats by keyword",
  },
  "echoes.guide.s.searchDetail": {
    "zh-CN": "输入报错信息或关键词，还能按项目（工作区）和 AI 工具筛选。",
    en: "Search for an error message or keyword, and filter by workspace or AI tool.",
  },
  "echoes.guide.s.searchAction": { "zh-CN": "去搜索", en: "Search" },
  "echoes.guide.s.handoffTitle": {
    "zh-CN": "接着聊，或交给另一个 AI",
    en: "Resume, or hand off to another AI",
  },
  "echoes.guide.s.handoffDetail": {
    "zh-CN": "打开任意一条记录就能接着聊；也可以生成一份交接说明，让另一个 AI 工具接手。",
    en: "Open any session to keep chatting, or create a handoff note so another AI tool can take over.",
  },
  "echoes.guide.s.handoffActionSessions": { "zh-CN": "查看会话记录", en: "Browse Sessions" },
  "echoes.guide.s.handoffActionSources": { "zh-CN": "设置收集范围", en: "Choose sources" },
  "echoes.tui.resumeUnsupported": {
    "zh-CN": "当前引擎支持在终端新建会话，但暂不支持直接续接历史原生会话。",
    en: "This engine supports launching a new CLI session, but cannot resume an existing native session directly.",
  },
  "echoes.launch.desktopDone": {
    "zh-CN": "已在原生桌面端打开「{name}」。",
    en: "Opened \"{name}\" in its native desktop app.",
  },
  "echoes.launch.desktopMainDone": {
    "zh-CN": "已打开「{name}」原生桌面端主窗口（该桌面端暂不支持直接定位目录）。",
    en: "Opened \"{name}\" desktop main window (this app does not support opening a specific directory directly).",
  },
  "echoes.sync.done": {
    "zh-CN": "已更新 {synced} 条会话的搜索索引。",
    en: "Updated search index for {synced} sessions.",
  },
  "echoes.sync.doneSkipped": {
    "zh-CN": "已更新 {synced} 条会话的搜索索引，跳过 {skipped} 条。",
    en: "Updated search index for {synced} sessions ({skipped} skipped).",
  },
  "echoes.sync.warning": {
    "zh-CN": "已更新 {synced} 条会话的搜索索引（{message}）。",
    en: "Updated search index for {synced} sessions ({message}).",
  },
  "echoes.sync.partial": {
    "zh-CN": "已更新 {synced} 条会话的搜索索引，另有 {failed} 条会话暂时读不到{sample}，暂无法被搜索到。请确认这些会话在原应用中仍存在且有读取权限后，再点同步。",
    en: "Updated search index for {synced} sessions, but {failed} could not be read{sample}. Check that they still exist and remain readable in the source app, then sync again.",
  },
  "echoes.sync.partialShort": {
    "zh-CN": "已更新 {synced} 条，另有 {failed} 条暂读不到正文",
    en: "Updated {synced}; {failed} unreadable",
  },
  "echoes.sync.partialSample": {
    "zh-CN": "（如：{preview}）",
    en: " (e.g. {preview})",
  },
  "echoes.sync.partialSampleMore": {
    "zh-CN": "（如：{preview} 等 {failed} 条）",
    en: " (e.g. {preview}, {failed} total)",
  },
  "echoes.sources.saved": {
    "zh-CN": "来源配置已保存。",
    en: "Source settings saved.",
  },
  "echoes.index.cleared": {
    "zh-CN": "已清缓存 {cleared} 条（余 {remaining}）",
    en: "Cleared {cleared} cached entries ({remaining} remaining).",
  },
  "echoes.continue.workspaceTitle": {
    "zh-CN": "成员会话需走跨身份交接",
    en: "Workspace seat sessions require cross-identity handoff",
  },
  "echoes.continue.workspaceText": {
    "zh-CN": "项目组成员会话不支持在历史会话中直接续接，请点击「跨身份交接…」开新会话，或在群聊工作台中继续。",
    en: "Group member sessions cannot be continued directly in History. Start a cross-identity handoff or continue in Group Chat.",
  },
  "echoes.continue.handoffAction": {
    "zh-CN": "跨身份交接",
    en: "Cross-identity handoff",
  },
  "echoes.detail.metaSubUnified": {
    "zh-CN": "标签与备注改动统一由底部保存栏一并落盘本机，绝不改动原始会话文件。",
    en: "Tag and note edits are saved together via the bottom save bar locally without touching original session files.",
  },
  "echoes.detail.sectionTags": {
    "zh-CN": "我的标签",
    en: "My tags",
  },
  "echoes.detail.sectionNote": {
    "zh-CN": "会话备注",
    en: "Session note",
  },
  "echoes.detail.tagsOverLimit": {
    "zh-CN": "最多保存 32 个标签，请先移除多余项。",
    en: "At most 32 tags can be saved. Remove extra tags first.",
  },
  "echoes.detail.tagsTooLong": {
    "zh-CN": "存在超过 40 字的标签，请先移除后再保存。",
    en: "Some tags exceed 40 characters. Remove them before saving.",
  },
  "echoes.detail.metaSaveFail": {
    "zh-CN": "保存标签与备注失败（可修改或直接重试）",
    en: "Failed to save tags and note (edit or retry)",
  },
  "echoes.sources.cardSubUnified": {
    "zh-CN": "调整采集来源开关后，点击底部保存栏统一落盘生效；仅只读扫描并建立本地检索索引，绝不改动原记录。",
    en: "Adjust source toggles and save via the bottom bar. Read-only indexing never modifies original records.",
  },
  "echoes.sources.sectionGlobal": {
    "zh-CN": "全局采集开关",
    en: "Global source toggles",
  },
  "echoes.sources.sectionWorkspaces": {
    "zh-CN": "工作区会话来源",
    en: "Workspace session sources",
  },
  "echoes.sources.sectionTargets": {
    "zh-CN": "原生 CLI 会话来源",
    en: "Native CLI session sources",
  },
  "echoes.sources.discardTitle": {
    "zh-CN": "放弃未保存的来源配置？",
    en: "Discard unsaved source settings?",
  },
  "echoes.sources.discardText": {
    "zh-CN": "来源管理页有尚未保存的采集开关改动，离开后将丢失这些未保存改动。",
    en: "You have unsaved source toggle changes on this page. Leaving will discard them.",
  },
  "echoes.historian.standaloneIdSubUnified": {
    "zh-CN": "独立窗口仅读写全局 L1 知识库；调整默认身份后请点击底部保存栏落盘，不覆盖其他全局策略。",
    en: "Standalone mode only reads/writes the global L1 knowledge base. Save the default identity via the bottom bar without overwriting other global policies.",
  },
  "echoes.historian.standaloneIdShort": {
    "zh-CN": "默认知识提炼身份",
    en: "Default Knowledge identity",
  },
  "echoes.historian.discardIdentityTitle": {
    "zh-CN": "放弃未保存的默认知识提炼身份？",
    en: "Discard unsaved default Knowledge identity?",
  },
  "echoes.historian.discardIdentityText": {
    "zh-CN": "默认知识提炼身份修改尚未保存，离开后将恢复原设置。",
    en: "Your default Knowledge identity change has not been saved and will be reverted if you leave.",
  },
  "echoes.detail.noteDiscardTabText": {
    "zh-CN": "当前会话的标签或备注修改尚未保存，切换页签后会丢失未保存改动。",
    en: "Your tag or note edits for this session haven't been saved yet. Switching tabs will discard them.",
  },
  "echoes.sources.loadErrTitle": {
    "zh-CN": "读取来源配置失败",
    en: "Failed to load source settings",
  },
  "echoes.sources.loadingTitle": {
    "zh-CN": "正在读取来源配置…",
    en: "Loading source settings…",
  },
  "echoes.sources.loadingText": {
    "zh-CN": "配置加载完成前暂不可修改采集开关或提交保存。",
    en: "Source toggles and saving remain disabled until the current configuration finishes loading.",
  },
  "echoes.sources.pendingEnable": {
    "zh-CN": "待保存·启用",
    en: "Pending · Enable",
  },
  "echoes.sources.pendingDisable": {
    "zh-CN": "待保存·停用",
    en: "Pending · Disable",
  },
  "echoes.sources.saveBeforeSync": {
    "zh-CN": "请先点击底部「保存」使启用生效后再同步",
    en: "Save changes in the bottom bar before syncing this source",
  },
  "echoes.handoff.targetIdentity": {
    "zh-CN": "身份 · {name}",
    en: "Identity · {name}",
  },
  "echoes.handoff.targetIdentityDup": {
    "zh-CN": "身份 · {name} ({id})",
    en: "Identity · {name} ({id})",
  },
  "echoes.handoff.targetHarness": {
    "zh-CN": "AI 引擎 · {name}",
    en: "AI Engine · {name}",
  },
  "echoes.handoff.targetHarnessDup": {
    "zh-CN": "AI 引擎 · {name} ({id})",
    en: "AI Engine · {name} ({id})",
  },
  "echoes.handoff.incompleteTitle": {
    "zh-CN": "首轮未完成",
    en: "First Turn Incomplete",
  },
  "echoes.handoff.incompleteDefault": {
    "zh-CN": "首轮执行未完成。",
    en: "The first turn did not complete.",
  },
  "echoes.handoff.incompleteRecordId": {
    "zh-CN": "已分配记录：{id}（草稿已保留，可直接重试或手动排查）。",
    en: "Assigned record: {id} (draft preserved; you can retry or inspect it directly).",
  },
  "echoes.handoff.incompleteNotClosed": {
    "zh-CN": "临时会话未能自动关闭，无需重发，可在会话列表中确认状态。",
    en: "The temporary session did not close automatically. No need to resend; check its status in the sessions list.",
  },
  "echoes.handoff.defaultTitlePrefix": {
    "zh-CN": "交接：{title}",
    en: "Handoff: {title}",
  },
  "echoes.handoff.autoPreviewOk": {
    "zh-CN": "已自动生成交接预览（摘录 {count} 条消息），可按需调整后确认。",
    en: "Auto-generated handoff preview ({count} messages excerpted). Review or edit before confirming.",
  },
  "echoes.handoff.autoPreviewTruncated": {
    "zh-CN": "已自动生成交接预览（摘录 {count} 条消息，更早或超长内容已按上限截断），可按需调整后确认。",
    en: "Auto-generated handoff preview ({count} messages excerpted; older or oversized content was truncated). Review or edit before confirming.",
  },
  "echoes.handoff.previewOk": {
    "zh-CN": "已生成预览（实际摘录 {count} 条消息），可按需修改后确认。",
    en: "Preview generated ({count} messages excerpted). Edit as needed before confirming.",
  },
  "echoes.handoff.previewTruncated": {
    "zh-CN": "已生成预览（实际摘录 {count} 条消息，更早或超长内容已按上限截断），可按需修改后确认。",
    en: "Preview generated ({count} messages excerpted; older or oversized content was truncated). Edit as needed before confirming.",
  },
  "echoes.handoff.turnsError": {
    "zh-CN": "请输入 1～50 之间的整数轮数。",
    en: "Enter an integer between 1 and 50.",
  },
  "echoes.handoff.turnsRangeError": {
    "zh-CN": "摘录最近轮数需为 1～50 之间的整数。",
    en: "Recent turns must be an integer between 1 and 50.",
  },
  "echoes.handoff.previewStaleError": {
    "zh-CN": "摘录参数已变更，请先点击「生成交接预览」更新正文后再提交。",
    en: "Excerpt settings changed. Regenerate the handoff preview before submitting.",
  },
  "echoes.handoff.carriedReplyHeading": {
    "zh-CN": "本轮答复：",
    en: "Current reply:",
  },
  "echoes.handoff.relayUnavailable": {
    "zh-CN": "当前未启用多身份接力工作台。",
    en: "Multi-identity Relay Workbench is not enabled.",
  },
  "echoes.handoff.workspaceRequired": {
    "zh-CN": "请先选择一个已登记的工作区（可前往「工作区」新建工作区）。",
    en: "Select a registered workspace first (or create one in Workspaces).",
  },
  "echoes.handoff.workspaceRequiredShort": {
    "zh-CN": "请先选择一个已登记的工作区。",
    en: "Select a registered workspace first.",
  },
  "echoes.handoff.standalonePromptRequired": {
    "zh-CN": "请输入要发往原独立会话的续接消息。",
    en: "Enter a follow-up message for the standalone session.",
  },
  "echoes.handoff.standaloneFailTitle": {
    "zh-CN": "无法直接续接原独立会话",
    en: "Unable to Continue Standalone Session",
  },
  "echoes.handoff.nativeTargetMissing": {
    "zh-CN": "未找到与 {engine} 兼容的 AI 引擎，跨引擎请改用「跨身份交接」。",
    en: "No AI engine compatible with {engine} was found. Use Cross-Identity Handoff for another engine.",
  },
  "echoes.handoff.nativeTargetMissingShort": {
    "zh-CN": "未找到与 {engine} 兼容的 AI 引擎。",
    en: "No AI engine compatible with {engine} was found.",
  },
  "echoes.handoff.targetRequired": {
    "zh-CN": "请先选择目标身份或 AI 引擎。",
    en: "Select a target identity or AI engine first.",
  },
  "echoes.handoff.cwdRequired": {
    "zh-CN": "请选择工作目录。",
    en: "Select a working directory.",
  },
  "echoes.handoff.promptRequired": {
    "zh-CN": "请先生成或填写交接上下文提示词。",
    en: "Generate or enter the handoff context prompt first.",
  },
  "echoes.handoff.titleRelay": {
    "zh-CN": "转入多身份工作台续聊",
    en: "Continue in Relay Workbench",
  },
  "echoes.handoff.titleHandoff": {
    "zh-CN": "跨身份交接开新会话",
    en: "Cross-Identity Handoff",
  },
  "echoes.handoff.titleContinueNative": {
    "zh-CN": "延续外部原生会话（{engine}）",
    en: "Continue Native Session ({engine})",
  },
  "echoes.handoff.titleContinueStandalone": {
    "zh-CN": "延续独立会话",
    en: "Continue Standalone Session",
  },
  "echoes.handoff.eyebrowRelay": {
    "zh-CN": "多身份接力工作台 · 预载历史上下文",
    en: "Relay Workbench · Preload History Context",
  },
  "echoes.handoff.eyebrowHandoff": {
    "zh-CN": "跨身份交接 · 预览后启动",
    en: "Cross-Identity Handoff · Preview Before Launch",
  },
  "echoes.handoff.eyebrowContinueNative": {
    "zh-CN": "接管同引擎原生会话",
    en: "Resume Same-Engine Native Session",
  },
  "echoes.handoff.eyebrowContinueStandalone": {
    "zh-CN": "续接原独立记录",
    en: "Resume Standalone Record",
  },
  "echoes.handoff.submitRelay": {
    "zh-CN": "转入工作台并续聊",
    en: "Open in Relay Workbench",
  },
  "echoes.handoff.submitHandoff": {
    "zh-CN": "确认交接并开新会话",
    en: "Confirm Handoff & Start",
  },
  "echoes.handoff.submitStandalone": {
    "zh-CN": "发送续接消息",
    en: "Send Follow-up",
  },
  "echoes.handoff.submitNative": {
    "zh-CN": "确认延续",
    en: "Continue Session",
  },
  "echoes.handoff.switchToHandoff": {
    "zh-CN": "改用跨身份交接",
    en: "Switch to Cross-Identity Handoff",
  },
  "echoes.handoff.relayNoticeEmbedded": {
    "zh-CN": "将自动摘录该会话近期上下文并写入所选工作区的多身份接力账本，随后直接跳转「聊天」多身份工作台续聊（随时切换不同 AI 身份或派发子 Agent）。",
    en: "Recent context will be excerpted into the selected workspace's Relay ledger, then opened in Chat Relay Workbench to continue with any AI identity or subagent.",
  },
  "echoes.handoff.relayNoticeStandalone": {
    "zh-CN": "将自动摘录该会话近期上下文并写入所选工作区的多身份接力账本；当前为独立窗口，创建后请切回主窗「聊天 → 多身份工作台」继续对话。",
    en: "Recent context will be excerpted into the selected workspace's Relay ledger. Because this is a standalone window, switch back to Chat -> Relay Workbench in the main window to continue.",
  },
  "echoes.handoff.workspaceLabel": {
    "zh-CN": "目标工作区",
    en: "Target Workspace",
  },
  "echoes.handoff.workspaceHint": {
    "zh-CN": "多身份接力线程及其账本将归属此工作区目录",
    en: "The relay thread and its ledger will belong to this workspace directory.",
  },
  "echoes.handoff.workspaceLoading": {
    "zh-CN": "正在读取工作区…",
    en: "Loading workspaces...",
  },
  "echoes.handoff.workspacePlaceholder": {
    "zh-CN": "请选择独立工作区",
    en: "Select a standalone workspace",
  },
  "echoes.handoff.workspaceEmptyHint": {
    "zh-CN": "暂无可用独立工作区（已绑定项目组的工作区不可用于多身份接力），请先新建独立工作区。",
    en: "No standalone workspaces available (workspaces bound to a project group cannot be used for Relay). Create a standalone workspace first.",
  },
  "echoes.handoff.workspaceEmptyNotice": {
    "zh-CN": "暂无可用独立工作区（已绑定项目组的工作区不可用于多身份接力），请先在「工作区」或「多身份工作台」新建独立工作区。",
    en: "No standalone workspaces available (group-bound workspaces cannot be used for Relay). Create one in Workspaces or Relay Workbench first.",
  },
  "echoes.handoff.initialTargetLabel": {
    "zh-CN": "初始身份 / AI 引擎（可选）",
    en: "Initial Identity / AI Engine (Optional)",
  },
  "echoes.handoff.initialTargetHint": {
    "zh-CN": "进入接力工作台后每一轮均可随时切换",
    en: "You can switch identities on any turn inside Relay Workbench.",
  },
  "echoes.handoff.initialTargetAria": {
    "zh-CN": "初始身份 / AI 引擎",
    en: "Initial Identity / AI Engine",
  },
  "echoes.handoff.initialTargetPh": {
    "zh-CN": "默认进入后自选",
    en: "Choose after opening (default)",
  },
  "echoes.handoff.maxTurnsLabel": {
    "zh-CN": "摘录最近轮数（1～50）",
    en: "Recent Turns to Excerpt (1-50)",
  },
  "echoes.handoff.relayTitleLabel": {
    "zh-CN": "接力线程标题（可选）",
    en: "Relay Thread Title (Optional)",
  },
  "echoes.handoff.relayTitlePh": {
    "zh-CN": "历史会话转入",
    en: "Imported from Sessions",
  },
  "echoes.handoff.includeTools": {
    "zh-CN": "包含工具调用摘要",
    en: "Include tool call summaries",
  },
  "echoes.handoff.noteLabel": {
    "zh-CN": "补充交接说明（可选）",
    en: "Additional Handoff Note (Optional)",
  },
  "echoes.handoff.relayNotePh": {
    "zh-CN": "例如：接着定位并修复剩余边界用例",
    en: "e.g., Continue diagnosing and fixing remaining edge cases",
  },
  "echoes.handoff.standaloneNoticeNamed": {
    "zh-CN": "将按原独立记录「{record}」（引擎：{engine}）发送续接消息；若原属主不符或安装已移除，可直接切换为跨身份交接。",
    en: "Sends a follow-up to standalone record \"{record}\" (Engine: {engine}). If ownership changed or the engine was removed, switch to Cross-Identity Handoff.",
  },
  "echoes.handoff.standaloneNotice": {
    "zh-CN": "将按原独立记录（引擎：{engine}）发送续接消息；若原属主不符或安装已移除，可直接切换为跨身份交接。",
    en: "Sends a follow-up to the original standalone record (Engine: {engine}). If ownership changed or the engine was removed, switch to Cross-Identity Handoff.",
  },
  "echoes.handoff.standalonePromptLabel": {
    "zh-CN": "续接消息",
    en: "Follow-up Message",
  },
  "echoes.handoff.standalonePromptHint": {
    "zh-CN": "发送后将在后台续跑，稍后自动同步新回复",
    en: "Runs in the background after sending and syncs new replies automatically.",
  },
  "echoes.handoff.standalonePromptPh": {
    "zh-CN": "输入要继续推进的指令…",
    en: "Enter the next instruction to continue...",
  },
  "echoes.handoff.nativeTargetLabel": {
    "zh-CN": "兼容目标身份 / AI 引擎（仅限 {engine}）",
    en: "Compatible Identity / AI Engine ({engine} only)",
  },
  "echoes.handoff.targetLabel": {
    "zh-CN": "目标身份 / AI 引擎",
    en: "Target Identity / AI Engine",
  },
  "echoes.handoff.nativeTargetHint": {
    "zh-CN": "原生续接仅支持同引擎目标；如需切到其他引擎，请改用跨身份交接。",
    en: "Native resume only supports the same engine. Use Cross-Identity Handoff to switch engines.",
  },
  "echoes.handoff.targetPh": {
    "zh-CN": "请选择本机原生引擎或自定义身份",
    en: "Select a local engine or custom identity",
  },
  "echoes.handoff.nativeTargetEmpty": {
    "zh-CN": "暂无匹配 {engine} 的已登记 AI 引擎或身份，请先登记或切换为跨身份交接。",
    en: "No registered AI engine or identity matches {engine}. Register one first or switch to Cross-Identity Handoff.",
  },
  "echoes.handoff.targetEmpty": {
    "zh-CN": "暂无可用身份或 AI 引擎。",
    en: "No available identities or AI engines.",
  },
  "echoes.handoff.cwdLabel": {
    "zh-CN": "工作目录",
    en: "Working Directory",
  },
  "echoes.handoff.cwdHint": {
    "zh-CN": "会话将在此工作目录启动",
    en: "The session will launch in this working directory.",
  },
  "echoes.handoff.cwdPickerTitle": {
    "zh-CN": "选择会话工作目录",
    en: "Select Session Working Directory",
  },
  "echoes.handoff.newTitleLabel": {
    "zh-CN": "新会话标题（可选）",
    en: "New Session Title (Optional)",
  },
  "echoes.handoff.handoffNotePh": {
    "zh-CN": "例如：重点接着修完单元测试",
    en: "e.g., Focus on finishing the remaining unit tests",
  },
  "echoes.handoff.generatePreviewBtn": {
    "zh-CN": "生成交接预览",
    en: "Generate Handoff Preview",
  },
  "echoes.handoff.previewPromptLabel": {
    "zh-CN": "交接正文预览（可编辑）",
    en: "Handoff Prompt Preview (Editable)",
  },
  "echoes.handoff.previewPromptPh": {
    "zh-CN": "点击上方「生成交接预览」，确认无误后再提交…",
    en: "Click Generate Handoff Preview above, review it, then submit...",
  },
  "echoes.handoff.nativeFirstPromptLabel": {
    "zh-CN": "首条续接消息（可选）",
    en: "First Follow-up Message (Optional)",
  },
  "echoes.handoff.nativeFirstPromptHint": {
    "zh-CN": "留空则只接管登记会话；填写后将在后台发送并稍后同步新回复",
    en: "Leave blank to attach only; if provided, it will be sent in the background and sync replies automatically.",
  },
  "echoes.handoff.workspaceBoundDup": {
    "zh-CN": "工作区「{name}」已绑定项目组，请改选或新建独立工作区。",
    en: "Workspace \"{name}\" is bound to a project group. Pick or create a standalone workspace.",
  },
  "echoes.warnings.nativeListFailed": {
    "zh-CN": "无法读取 {engine} 的原生会话。",
    en: "Unable to read native sessions for {engine}.",
  },
  "echoes.warnings.nativeListFailedGeneric": {
    "zh-CN": "部分原生会话暂时无法读取。",
    en: "Some native sessions could not be read.",
  },
  "echoes.warnings.dismiss": {
    "zh-CN": "关闭",
    en: "Dismiss",
  },
  "echoes.handoff.nativeFirstPromptPh": {
    "zh-CN": "可选：直接发一条续接指令…",
    en: "Optional: send a follow-up instruction immediately...",
  },
  "echoes.sources.corruptTitle": {
    "zh-CN": "本地全文索引异常",
    en: "Local full-text index error",
  },
  "echoes.sources.corruptBody": {
    "zh-CN": "全文索引缓存已损坏，已按空索引降级；点击「同步索引」可重建。",
    en: "The local full-text search index cache is corrupted and fell back to an empty index. Click \"Sync search index\" to rebuild it.",
  },
  "echoes.continue.deliveryUncertain": {
    "zh-CN": "这次续接没有收到确认，暂时无法判断是否已送达。请先打开原会话查看，确认没收到再重试。",
    en: "No delivery confirmation was received for this follow-up. Check the original session before retrying.",
  },
  "echoes.continue.bgFailed": {
    "zh-CN": "后台续接未能完成：{error}",
    en: "Background follow-up failed: {error}",
  },
  "echoes.continue.bgDone": {
    "zh-CN": "后台会话回合已完成，已刷新历史记录。",
    en: "Background session turn completed; history refreshed.",
  },
  "echoes.meta.saved": {
    "zh-CN": "已保存会话标签/备注。",
    en: "Saved session tags and note.",
  },
  "echoes.distill.limitWarn": {
    "zh-CN": "单次知识提炼最多勾选 {max} 条会话，已按上限截取。",
    en: "You can distill at most {max} sessions at once; selection was capped.",
  },
  "echoes.distill.identityRequired": {
    "zh-CN": "请先选择用于执行知识提炼的身份。",
    en: "Please select an identity to run knowledge distillation.",
  },
  "echoes.distill.dispatched": {
    "zh-CN": "已派发知识提炼任务（后台生成草稿中）…",
    en: "Knowledge distillation started (generating draft in background)…",
  },
  "echoes.distill.cancelled": {
    "zh-CN": "已取消本次知识提炼。",
    en: "Knowledge distillation cancelled.",
  },
  "echoes.knowledge.savedTitle": {
    "zh-CN": "已沉淀开放知识",
    en: "Saved to Open Knowledge",
  },
  "echoes.outcome.handoff": { "zh-CN": "交接会话", en: "Handoff session" },
  "echoes.outcome.handoffStarted": { "zh-CN": "跨身份交接已发起", en: "Cross-identity handoff started" },
  "echoes.outcome.attachedNative": { "zh-CN": "接管外部原生会话", en: "Attach native session" },
  "echoes.outcome.continueStandalone": { "zh-CN": "续接独立会话", en: "Continue standalone session" },
  "echoes.outcome.dispatchedTitle": { "zh-CN": "{label}已派发（{targetId}）", en: "{label} dispatched ({targetId})" },
  "echoes.outcome.dispatchedText": {
    "zh-CN": "后台执行中，完成后将自动同步新回复并刷新历史记录。{recordPart}",
    en: "Running in background; new replies will sync automatically when finished.{recordPart}",
  },
  "echoes.outcome.recordPart": { "zh-CN": "记录：{id}", en: " Record: {id}" },
  "echoes.outcome.replyPart": { "zh-CN": "回复：{text}", en: "Reply: {text}" },
  "echoes.outcome.closedOk": { "zh-CN": "临时会话已自动关闭。", en: "Temporary session closed automatically." },
  "echoes.outcome.closedWarn": {
    "zh-CN": "消息已处理完，回复已保存在「历史会话」中。临时会话未能自动关闭，无需重发，可在会话列表中确认状态。",
    en: "Message completed and reply saved in History. The temporary session did not close automatically; no need to resend.",
  },
  "echoes.outcome.doneTitle": { "zh-CN": "{label}（{targetId}）", en: "{label} ({targetId})" },
  "echoes.relay.createdBase": {
    "zh-CN": "已摘录 {count} 条消息创建接力线程「{title}」{truncated}",
    en: "Created relay thread “{title}” with {count} excerpted messages{truncated}",
  },
  "echoes.relay.truncatedSuffix": { "zh-CN": "（超长内容已截断）", en: " (long content truncated)" },
  "echoes.relay.jumpSummary": {
    "zh-CN": "{base}，正在跳转多身份工作台。",
    en: "{base}. Opening Multi-Identity Workbench.",
  },
  "echoes.relay.jumpTitle": { "zh-CN": "已转入多身份工作台续聊", en: "Sent to Multi-Identity Workbench" },
  "echoes.relay.standaloneGuidance": {
    "zh-CN": "{base}。当前为独立窗口，请切回主窗「聊天 → 多身份工作台」打开继续对话。",
    en: "{base}. You are in a standalone window; switch to the main window (Chat → Multi-Identity Workbench) to continue.",
  },
  "echoes.relay.standaloneTitle": { "zh-CN": "接力线程已创建，请在主窗打开", en: "Relay thread created; open in main window" },
  "echoes.err.recordNotFound": {
    "zh-CN": "这条会话的原始记录已经找不到了（可能已被移动或清理）。请先刷新「历史会话」列表，或到原 AI 应用里确认。",
    en: "The original session record could not be found (it may have been moved or removed). Refresh History or check the source AI app.",
  },
  "echoes.err.permissionDenied": {
    "zh-CN": "暂时读不到这条会话的正文，Hikoo 没有权限访问该引擎的历史记录目录。请检查目录权限后重试。",
    en: "Unable to read this session's transcript because Hikoo lacks permission to access the engine's history directory. Check permissions and retry.",
  },
};

i18n.register(ECHOES_MESSAGES);

export { tr as t };
