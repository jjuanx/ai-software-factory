(() => {
  const MODE_LABELS = {
    discover: '1 · Discover',
    spec: '2 · Spec',
    plan: '3 · Plan Atómico',
    'test-gen': '4 · Tests TDD',
    build: '5 · Build',
    'build-pro': '5 · Build Pro',
    qa: '6 · QA Funcional',
    audit: '7 · Audit Final',
  };

  const AGENT_META = {
    gemini: { label: 'Gemini (AI Pro)', short: 'Gemini Pro', family: 'gemini', icon: '#icon-gemini' },
    sonnet: { label: 'Claude Sonnet', short: 'Claude Sonnet', family: 'claude', icon: '#icon-claude' },
    opus: { label: 'Claude Opus', short: 'Claude Opus', family: 'claude', icon: '#icon-claude' },
  };

  const EFFORT_LABELS = {
    low: 'Bajo',
    medium: 'Medio',
    high: 'Alto',
    max: 'Máx',
  };

  const PIPELINE_ORDER = ['discover', 'spec', 'plan', 'test-gen', 'build', 'qa', 'audit'];
  const TAB_ORDER = ['intent', 'spec', 'plan', 'qa', 'diff', 'attachments'];
  const MULTI_ENGINE_MODES = new Set(['discover', 'spec', 'plan', 'test-gen', 'build', 'qa', 'audit']);
  const DEFAULT_PHASE_AGENTS = {
    discover: 'gemini',
    spec: 'opus',
    plan: 'gemini',
    'test-gen': 'gemini',
    build: 'gemini',
    qa: 'gemini',
    audit: 'opus',
  };
  const DEFAULT_PHASE_EFFORTS = {
    discover: 'medium',
    spec: 'high',
    plan: 'medium',
    'test-gen': 'medium',
    build: 'medium',
    qa: 'medium',
    audit: 'high',
  };
  const DEFAULT_LAYOUT_WIDTHS = { sidebar: 276, inspector: 436 };
  const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;
  const LONG_PASTE_LINE_THRESHOLD = 150;

  function loadSavedPhaseAgents() {
    try {
      const raw = JSON.parse(localStorage.getItem('ai-factory:phase-agents') || '{}');
      return { ...DEFAULT_PHASE_AGENTS, ...(raw && typeof raw === 'object' ? raw : {}) };
    } catch {
      return { ...DEFAULT_PHASE_AGENTS };
    }
  }

  function savePhaseAgents(map) {
    try {
      localStorage.setItem('ai-factory:phase-agents', JSON.stringify(map));
    } catch {
      // Ignore storage quota errors
    }
  }

  function loadSavedOpenTabs() {
    try {
      const parsed = JSON.parse(localStorage.getItem('ai-factory:open-tabs') || '[]');
      return Array.isArray(parsed) ? parsed.filter((p) => typeof p === 'string' && p.trim()) : [];
    } catch {
      return [];
    }
  }

  function saveOpenTabs(tabs) {
    try {
      localStorage.setItem('ai-factory:open-tabs', JSON.stringify(tabs.slice(0, 16)));
    } catch {
      // Ignore storage quota errors
    }
  }

  const state = {
    theme: localStorage.getItem('ai-factory:theme') || 'dark',
    activeWorkspace: null,
    workspaces: [],
    basePaths: [],
    workspaceFilter: '',
    expandedProjects: new Set(),
    gitInfo: null,
    worktrees: [],
    activeRunsByWorkspace: new Map(),
    runsPollTimerId: null,
    pendingAttachments: [],
    currentRunId: null,
    abortController: null,
    streamStartMs: 0,
    streamTimerId: null,
    dirty: { intent: false, spec: false, plan: false, qa: false },
    artifactViews: { intent: 'preview', spec: 'preview', qa: 'preview', plan: 'checklist' },
    lastArtifacts: null,
    effort: 'medium',
    preset: 'pattern-a',
    presetsCatalog: [],
    phaseAgents: loadSavedPhaseAgents(),
    phaseEfforts: { ...DEFAULT_PHASE_EFFORTS },
    projectRoots: [],
    autopilot: { enabled: false, pauseAfter: ['discover', 'spec'], buildAll: true },
    autopilotTimerId: null,
    openTabs: loadSavedOpenTabs(),
    gridOpen: false,
    gridFilter: 'all',
    allRunsList: [],
    lastRunsStructureSig: '',
    lastGridStructureSig: '',
    unseenDoneWorkspaces: new Set(),
    settingsDraft: null,
    pendingLongPasteText: null,
    afterBranchCreatedCallback: null,
    afterWorktreeCreatedCallback: null,
  };

  const el = {
    appShell: document.getElementById('appShell'),
    sidebar: document.getElementById('sidebar'),
    workspaceList: document.getElementById('workspaceList'),
    workspaceSearch: document.getElementById('workspaceSearch'),
    workspaceCount: document.getElementById('workspaceCount'),
    activeWsName: document.getElementById('activeWsName'),
    activeWsPath: document.getElementById('activeWsPath'),
    gitBranchBadge: document.getElementById('gitBranchBadge'),
    gitBranchText: document.getElementById('gitBranchText'),
    btnNewBranch: document.getElementById('btnNewBranch'),
    btnWorktrees: document.getElementById('btnWorktrees'),
    btnWorktreesLabel: document.getElementById('btnWorktreesLabel'),
    presetQuickSelect: document.getElementById('presetQuickSelect'),
    btnOpenSettings: document.getElementById('btnOpenSettings'),
    btnToggleGrid: document.getElementById('btnToggleGrid'),
    btnTabBarGrid: document.getElementById('btnTabBarGrid'),
    sessionTabsList: document.getElementById('sessionTabsList'),
    missionGridView: document.getElementById('missionGridView'),
    missionGridFilters: document.getElementById('missionGridFilters'),
    missionGridCards: document.getElementById('missionGridCards'),
    activeSessionView: document.getElementById('activeSessionView'),
    btnAutopilotToggle: document.getElementById('btnAutopilotToggle'),
    btnAutopilotLabel: document.getElementById('btnAutopilotLabel'),
    splitterLeft: document.getElementById('splitterLeft'),
    splitterRight: document.getElementById('splitterRight'),
    headerEngineChip: document.getElementById('headerEngineChip'),
    headerEngineIcon: document.getElementById('headerEngineIcon'),
    headerEngineLabel: document.getElementById('headerEngineLabel'),
    btnThemeToggle: document.getElementById('btnThemeToggle'),
    themeToggleIcon: document.getElementById('themeToggleIcon'),
    pipelineSteps: document.getElementById('pipelineSteps'),
    btnNextPhase: document.getElementById('btnNextPhase'),
    chatMessages: document.getElementById('chatMessages'),
    welcomeCard: document.getElementById('welcomeCard'),
    dropZone: document.getElementById('dropZone'),
    composerBox: document.getElementById('composerBox'),
    attachmentsBar: document.getElementById('attachmentsBar'),
    pasteLongBanner: document.getElementById('pasteLongBanner'),
    pasteLongText: document.getElementById('pasteLongText'),
    btnConvertPasteToFile: document.getElementById('btnConvertPasteToFile'),
    btnKeepPasteText: document.getElementById('btnKeepPasteText'),
    promptInput: document.getElementById('promptInput'),
    fileInput: document.getElementById('fileInput'),
    modeSelect: document.getElementById('modeSelect'),
    agentSegmented: document.getElementById('agentSegmented'),
    engineFixedBadge: document.getElementById('engineFixedBadge'),
    effortSegmented: document.getElementById('effortSegmented'),
    buildAllWrap: document.getElementById('buildAllWrap'),
    buildAllCheck: document.getElementById('buildAllCheck'),
    btnAttach: document.getElementById('btnAttach'),
    btnSend: document.getElementById('btnSend'),
    btnStop: document.getElementById('btnStop'),
    btnClearChat: document.getElementById('btnClearChat'),
    btnToggleInspector: document.getElementById('btnToggleInspector'),
    btnToggleSidebar: document.getElementById('btnToggleSidebar'),
    inspector: document.getElementById('inspector'),
    btnRefreshArtifacts: document.getElementById('btnRefreshArtifacts'),
    intentPreview: document.getElementById('intentPreview'),
    intentEditor: document.getElementById('intentEditor'),
    intentSaveStatus: document.getElementById('intentSaveStatus'),
    btnSaveIntent: document.getElementById('btnSaveIntent'),
    specPreview: document.getElementById('specPreview'),
    specEditor: document.getElementById('specEditor'),
    specSaveStatus: document.getElementById('specSaveStatus'),
    btnSaveSpec: document.getElementById('btnSaveSpec'),
    planViewSegmented: document.getElementById('planViewSegmented'),
    planProgressLabel: document.getElementById('planProgressLabel'),
    planProgressFill: document.getElementById('planProgressFill'),
    planChecklist: document.getElementById('planChecklist'),
    planPreview: document.getElementById('planPreview'),
    planEditor: document.getElementById('planEditor'),
    btnSavePlan: document.getElementById('btnSavePlan'),
    qaPreview: document.getElementById('qaPreview'),
    qaEditor: document.getElementById('qaEditor'),
    qaSaveStatus: document.getElementById('qaSaveStatus'),
    btnSaveQa: document.getElementById('btnSaveQa'),
    inspectorAttachmentsList: document.getElementById('inspectorAttachmentsList'),
    gitStatusBox: document.getElementById('gitStatusBox'),
    diffViewer: document.getElementById('diffViewer'),
    btnOpenFolder: document.getElementById('btnOpenFolder'),
    btnNewProject: document.getElementById('btnNewProject'),
    modalOpenFolder: document.getElementById('modalOpenFolder'),
    modalNewProject: document.getElementById('modalNewProject'),
    modalNewBranch: document.getElementById('modalNewBranch'),
    modalConfirmProtected: document.getElementById('modalConfirmProtected'),
    modalWorktrees: document.getElementById('modalWorktrees'),
    worktreeList: document.getElementById('worktreeList'),
    formNewWorktree: document.getElementById('formNewWorktree'),
    newWorktreeInput: document.getElementById('newWorktreeInput'),
    modalSettings: document.getElementById('modalSettings'),
    settingsPresetGrid: document.getElementById('settingsPresetGrid'),
    settingsPhaseMatrix: document.getElementById('settingsPhaseMatrix'),
    settingsRootsList: document.getElementById('settingsRootsList'),
    settingsNewRootInput: document.getElementById('settingsNewRootInput'),
    btnSettingsPickRoot: document.getElementById('btnSettingsPickRoot'),
    btnSettingsAddRoot: document.getElementById('btnSettingsAddRoot'),
    settingsAutopilotEnabled: document.getElementById('settingsAutopilotEnabled'),
    settingsAutopilotBuildAll: document.getElementById('settingsAutopilotBuildAll'),
    settingsAutopilotPauses: document.getElementById('settingsAutopilotPauses'),
    btnSaveSettings: document.getElementById('btnSaveSettings'),
    formOpenFolder: document.getElementById('formOpenFolder'),
    formNewProject: document.getElementById('formNewProject'),
    formNewBranch: document.getElementById('formNewBranch'),
    openFolderPath: document.getElementById('openFolderPath'),
    btnPickOpenFolder: document.getElementById('btnPickOpenFolder'),
    newProjectBase: document.getElementById('newProjectBase'),
    btnPickNewBase: document.getElementById('btnPickNewBase'),
    newProjectName: document.getElementById('newProjectName'),
    newProjectStack: document.getElementById('newProjectStack'),
    basePathsList: document.getElementById('basePathsList'),
    newBranchInput: document.getElementById('newBranchInput'),
    protectedBuildLabel: document.getElementById('protectedBuildLabel'),
    protectedBranchLabel: document.getElementById('protectedBranchLabel'),
    btnProtectedClose: document.getElementById('btnProtectedClose'),
    btnProtectedCancel: document.getElementById('btnProtectedCancel'),
    btnProtectedRunAnyway: document.getElementById('btnProtectedRunAnyway'),
    btnProtectedCreateBranch: document.getElementById('btnProtectedCreateBranch'),
    btnProtectedCreateWorktree: document.getElementById('btnProtectedCreateWorktree'),
    toast: document.getElementById('toast'),
  };

  /* ========================
     THEME & ENGINE ACCENT
     ======================== */
  function applyTheme(theme) {
    const clean = theme === 'light' ? 'light' : 'dark';
    state.theme = clean;
    document.documentElement.setAttribute('data-theme', clean);
    localStorage.setItem('ai-factory:theme', clean);
    const iconHref = clean === 'dark' ? '#icon-sun' : '#icon-moon';
    el.themeToggleIcon.innerHTML = `<use href="${iconHref}"></use>`;
  }

  function getActiveAgentForMode(mode) {
    if (mode === 'build-pro') return 'opus';
    if (MULTI_ENGINE_MODES.has(mode)) {
      return state.phaseAgents[mode] || DEFAULT_PHASE_AGENTS[mode] || 'gemini';
    }
    return 'gemini';
  }

  function syncEngineAccent() {
    const mode = el.modeSelect.value;
    const agentKey = getActiveAgentForMode(mode);
    const meta = AGENT_META[agentKey] || AGENT_META.gemini;
    document.documentElement.setAttribute('data-engine', meta.family);
    el.headerEngineIcon.innerHTML = `<use href="${meta.icon}"></use>`;
    el.headerEngineLabel.textContent = meta.label;
  }

  /* ========================
     UTILITIES & MARKDOWN RENDERER
     ======================== */
  function showToast(msg, duration = 2800) {
    el.toast.textContent = msg;
    el.toast.classList.remove('hidden');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.toast.classList.add('hidden'), duration);
  }

  function flashComposerPaste() {
    el.composerBox.classList.add('paste-flash');
    clearTimeout(flashComposerPaste._timer);
    flashComposerPaste._timer = setTimeout(() => el.composerBox.classList.remove('paste-flash'), 480);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatInlineMarkdown(escapedLine) {
    const inlineCodes = [];
    let out = escapedLine.replace(/`([^`]+)`/g, (_m, code) => {
      const idx = inlineCodes.length;
      inlineCodes.push(`<code class="inline-code">${code}</code>`);
      return `\u0001ICODE_${idx}\u0001`;
    });

    out = out
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/~~([^~]+)~~/g, '<del>$1</del>')
      .replace(/(^|[\s(])\*([^*]+)\*(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+|#[^\s)]*)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

    return out.replace(/\u0001ICODE_(\d+)\u0001/g, (_m, idx) => inlineCodes[Number(idx)] || '');
  }

  function renderMarkdown(raw) {
    const text = String(raw || '').replace(/\r\n/g, '\n');
    if (!text.trim()) {
      return '<div class="empty-hint">Sin contenido todavía.</div>';
    }

    const codeBlocks = [];
    const tokenized = text.replace(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g, (_m, lang, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push({ lang: lang || 'code', code: code.replace(/\n$/, '') });
      return `\n\u0000CODEBLOCK_${idx}\u0000\n`;
    });

    const rawLines = tokenized.split('\n');
    const html = [];
    let listType = null; // 'ul' | 'ol'
    let tableRows = [];

    const closeList = () => {
      if (listType) {
        html.push(`</${listType}>`);
        listType = null;
      }
    };

    const flushTable = () => {
      if (tableRows.length === 0) return;
      if (tableRows.length >= 2 && /^[\s|:-]+$/.test(tableRows[1])) {
        const parseRow = (r) =>
          r
            .trim()
            .replace(/^\||\|$/g, '')
            .split('|')
            .map((c) => formatInlineMarkdown(escapeHtml(c.trim())));
        const headers = parseRow(tableRows[0]);
        const bodyRows = tableRows.slice(2).map(parseRow);
        html.push('<div class="md-table-wrap"><table class="md-table"><thead><tr>');
        headers.forEach((h) => html.push(`<th>${h}</th>`));
        html.push('</tr></thead><tbody>');
        bodyRows.forEach((cols) => {
          html.push('<tr>');
          cols.forEach((c) => html.push(`<td>${c}</td>`));
          html.push('</tr>');
        });
        html.push('</tbody></table></div>');
      } else {
        tableRows.forEach((r) => html.push(`<p>${formatInlineMarkdown(escapeHtml(r))}</p>`));
      }
      tableRows = [];
    };

    for (const rawLine of rawLines) {
      const trimmed = rawLine.trim();

      if (trimmed.startsWith('\u0000CODEBLOCK_')) {
        closeList();
        flushTable();
        const match = trimmed.match(/\u0000CODEBLOCK_(\d+)\u0000/);
        if (match) {
          const blk = codeBlocks[Number(match[1])];
          const encoded = encodeURIComponent(blk.code);
          html.push(
            `<div class="code-block"><div class="code-block-header"><span>${escapeHtml(
              blk.lang
            )}</span><button type="button" class="copy-code-btn" data-code="${encoded}"><svg width="12" height="12" aria-hidden="true"><use href="#icon-copy"></use></svg><span>Copiar</span></button></div><pre><code>${escapeHtml(
              blk.code
            )}</code></pre></div>`
          );
        }
        continue;
      }

      if (trimmed.startsWith('<!--') && trimmed.endsWith('-->')) {
        continue;
      }

      if (/^\|.+\|$/.test(trimmed)) {
        closeList();
        tableRows.push(trimmed);
        continue;
      }
      flushTable();

      if (trimmed === '') {
        closeList();
        continue;
      }

      const esc = escapeHtml(rawLine);

      if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
        closeList();
        html.push('<hr />');
        continue;
      }

      const headingMatch = esc.match(/^\s*(#{1,4})\s+(.*)$/);
      if (headingMatch) {
        closeList();
        const level = headingMatch[1].length;
        html.push(`<h${level}>${formatInlineMarkdown(headingMatch[2])}</h${level}>`);
        continue;
      }

      if (/^\s*&gt;\s?/.test(esc)) {
        closeList();
        html.push(`<blockquote>${formatInlineMarkdown(esc.replace(/^\s*&gt;\s?/, ''))}</blockquote>`);
        continue;
      }

      const taskMatch = esc.match(/^\s*(?:[-*]|\d+\.)\s+\[([ xX])\]\s+(.*)$/);
      if (taskMatch) {
        if (listType !== 'ul') {
          closeList();
          html.push('<ul>');
          listType = 'ul';
        }
        const checked = taskMatch[1].toLowerCase() === 'x';
        html.push(
          `<li class="md-task-li"><span class="md-task-box ${checked ? 'checked' : ''}"></span><span>${formatInlineMarkdown(
            taskMatch[2]
          )}</span></li>`
        );
        continue;
      }

      const ulMatch = esc.match(/^\s*[-*]\s+(.*)$/);
      if (ulMatch) {
        if (!ulMatch[1].trim()) continue;
        if (listType !== 'ul') {
          closeList();
          html.push('<ul>');
          listType = 'ul';
        }
        html.push(`<li>${formatInlineMarkdown(ulMatch[1])}</li>`);
        continue;
      }

      const olMatch = esc.match(/^\s*\d+\.\s+(.*)$/);
      if (olMatch) {
        if (!olMatch[1].trim()) continue;
        if (listType !== 'ol') {
          closeList();
          html.push('<ol>');
          listType = 'ol';
        }
        html.push(`<li>${formatInlineMarkdown(olMatch[1])}</li>`);
        continue;
      }

      closeList();
      html.push(`<p>${formatInlineMarkdown(esc)}</p>`);
    }

    closeList();
    flushTable();
    return `<div class="md-body">${html.join('')}</div>`;
  }

  function formatElapsedSeconds(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const secs = String(totalSec % 60).padStart(2, '0');
    return `${mins}:${secs}s`;
  }

  function isImageAttachment(att) {
    if (!att) return false;
    if (att.mimetype && String(att.mimetype).startsWith('image/')) return true;
    return IMAGE_EXT_RE.test(att.name || att.relativePath || '');
  }

  function getAttachmentUrl(att) {
    if (!state.activeWorkspace || !att || !att.name) return '';
    return `/api/attachments/file?workspace=${encodeURIComponent(state.activeWorkspace)}&name=${encodeURIComponent(att.name)}`;
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (!n) return '';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  async function apiJson(url, options = {}) {
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Error HTTP ${res.status}`);
    }
    return data;
  }

  /* ========================
     CHAT HISTORY & MESSAGE RENDERING
     ======================== */
  function chatStorageKey(workspacePath) {
    return `ai-factory:chat:${workspacePath || 'none'}`;
  }

  function loadChatHistory(workspacePath) {
    if (!workspacePath) return [];
    try {
      const parsed = JSON.parse(localStorage.getItem(chatStorageKey(workspacePath)) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveChatHistory(workspacePath, messages) {
    if (!workspacePath) return;
    try {
      localStorage.setItem(chatStorageKey(workspacePath), JSON.stringify(messages.slice(-80)));
    } catch {
      // Ignore storage quota overflow
    }
  }

  function renderAttachmentChipContent(att) {
    if (isImageAttachment(att) && state.activeWorkspace && att.name) {
      return `<img class="msg-chip-thumb" src="${escapeHtml(getAttachmentUrl(att))}" alt="${escapeHtml(att.name)}" loading="lazy" /><span>${escapeHtml(
        att.name
      )}</span>`;
    }
    return `<svg width="13" height="13" aria-hidden="true"><use href="#icon-file"></use></svg><span>${escapeHtml(
      att.relativePath || att.name
    )}</span>`;
  }

  function renderChatMessageNode(msg) {
    const agentKey = msg.agent || getActiveAgentForMode(msg.mode || 'discover');
    const agentMeta = AGENT_META[agentKey] || AGENT_META.gemini;
    const wrapper = document.createElement('div');
    wrapper.className = `msg ${msg.role === 'user' ? 'msg-user' : `msg-assistant is-${agentMeta.family}`}`;

    const header = document.createElement('div');
    header.className = 'msg-header';

    if (msg.role === 'assistant') {
      const avatar = document.createElement('span');
      avatar.className = `agent-avatar avatar-${agentMeta.family}`;
      avatar.innerHTML = `<svg width="14" height="14" aria-hidden="true"><use href="${agentMeta.icon}"></use></svg>`;
      header.appendChild(avatar);

      const agentName = document.createElement('span');
      agentName.className = 'agent-name-badge';
      agentName.textContent = agentMeta.label;
      header.appendChild(agentName);
    }

    const phaseBadge = document.createElement('span');
    phaseBadge.className = 'phase-badge';
    phaseBadge.textContent =
      msg.role === 'user'
        ? `Tú · ${MODE_LABELS[msg.mode] || msg.mode}`
        : MODE_LABELS[msg.mode] || 'Factory';
    header.appendChild(phaseBadge);

    if (msg.effort) {
      const eff = document.createElement('span');
      eff.className = 'effort-badge';
      eff.textContent = EFFORT_LABELS[msg.effort] || msg.effort;
      header.appendChild(eff);
    }

    if (msg.durationSec) {
      const dur = document.createElement('span');
      dur.className = 'msg-time';
      dur.textContent = `${msg.durationSec}s`;
      header.appendChild(dur);
    } else if (msg.timestamp) {
      const time = document.createElement('span');
      time.className = 'msg-time';
      time.textContent = new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      header.appendChild(time);
    }

    wrapper.appendChild(header);

    if (msg.role === 'user') {
      const bubble = document.createElement('div');
      bubble.className = 'msg-bubble';
      bubble.textContent = msg.content || `Ejecutar ${MODE_LABELS[msg.mode] || msg.mode}`;
      wrapper.appendChild(bubble);

      if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
        const attWrap = document.createElement('div');
        attWrap.className = 'msg-attachments';
        for (const att of msg.attachments) {
          const chip = document.createElement('span');
          chip.className = 'msg-chip';
          chip.innerHTML = renderAttachmentChipContent(att);
          attWrap.appendChild(chip);
        }
        wrapper.appendChild(attWrap);
      }
    } else {
      if (msg.streaming) {
        const activity = document.createElement('div');
        activity.className = 'activity-banner';
        const elapsed = state.streamStartMs ? formatElapsedSeconds(Date.now() - state.streamStartMs) : '00:00s';
        activity.innerHTML = `
          <div class="activity-left">
            <span class="pulse-dot"></span>
            <span>Ejecutando ${escapeHtml(agentMeta.label)} en el workspace…</span>
          </div>
          <span class="activity-timer" data-live-timer>${elapsed}</span>
        `;
        wrapper.appendChild(activity);
      }

      if (msg.logs) {
        const details = document.createElement('details');
        details.className = 'exec-log';
        if (msg.streaming && !msg.content) details.open = true;
        const summary = document.createElement('summary');
        summary.innerHTML = `<svg width="13" height="13" aria-hidden="true"><use href="#icon-terminal"></use></svg><span>${
          msg.streaming ? 'Salida de terminal y herramientas (en vivo)…' : 'Ver salida cruda de terminal y herramientas'
        }</span>`;
        const pre = document.createElement('pre');
        pre.textContent = msg.logs;
        details.appendChild(summary);
        details.appendChild(pre);
        wrapper.appendChild(details);
      }

      if (msg.content || !msg.streaming) {
        const bubble = document.createElement('div');
        bubble.className = 'msg-bubble';
        bubble.innerHTML = renderMarkdown(msg.content || 'Sin salida de texto.');
        wrapper.appendChild(bubble);
      }
    }

    return wrapper;
  }

  function renderChatForWorkspace() {
    el.chatMessages.innerHTML = '';
    const history = loadChatHistory(state.activeWorkspace);
    if (history.length === 0) {
      el.chatMessages.appendChild(el.welcomeCard);
      return;
    }
    for (const msg of history) {
      el.chatMessages.appendChild(renderChatMessageNode(msg));
    }
    el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
  }

  /* ========================
     GIT BRANCH INDICATOR & MAIN/MASTER PROTECTION
     ======================== */
  function renderGitBranchUI() {
    const info = state.gitInfo;
    if (!state.activeWorkspace || !info || !info.isGit || !info.branch) {
      el.gitBranchBadge.classList.add('hidden');
      el.btnNewBranch.classList.add('hidden');
      el.btnWorktrees.classList.add('hidden');
      return;
    }

    el.gitBranchText.textContent = info.branch;
    el.gitBranchBadge.classList.remove('hidden');
    el.gitBranchBadge.classList.toggle('is-protected', Boolean(info.isProtected));
    el.gitBranchBadge.title = info.isProtected
      ? `Rama principal (${info.branch}) — haz clic para crear una rama feat/…`
      : `Rama Git activa: ${info.branch} (clic para crear nueva rama)`;

    el.btnNewBranch.classList.toggle('hidden', !info.isProtected);
    el.btnWorktrees.classList.remove('hidden');
    const wtCount = Array.isArray(state.worktrees) ? state.worktrees.length : 0;
    el.btnWorktreesLabel.textContent = wtCount > 1 ? `Worktrees (${wtCount})` : 'Worktrees';
  }

  async function refreshWorktrees() {
    if (!state.activeWorkspace) {
      state.worktrees = [];
      renderGitBranchUI();
      return [];
    }
    try {
      const data = await apiJson(`/api/git/worktrees?workspace=${encodeURIComponent(state.activeWorkspace)}`);
      state.worktrees = data.isGit && Array.isArray(data.worktrees) ? data.worktrees : [];
      renderGitBranchUI();
      if (!el.modalWorktrees.classList.contains('hidden')) {
        renderWorktreesModalList();
      }
      return state.worktrees;
    } catch {
      state.worktrees = [];
      return [];
    }
  }

  function renderWorktreesModalList() {
    el.worktreeList.innerHTML = '';
    if (!state.worktrees || state.worktrees.length === 0) {
      el.worktreeList.innerHTML = '<div class="empty-hint">Este workspace no es un repositorio Git.</div>';
      return;
    }

    for (const wt of state.worktrees) {
      const row = document.createElement('div');
      row.className = `worktree-row ${wt.isCurrent ? 'is-current' : ''}`;
      const branchLabel = wt.branch || (wt.detached ? `HEAD (${(wt.head || '').slice(0, 7)})` : 'sin rama');
      const liveRun = state.activeRunsByWorkspace.get(wt.path) || wt.activeRun;

      row.innerHTML = `
        <div class="worktree-row-info">
          <div class="worktree-row-top">
            <span class="worktree-branch">${escapeHtml(branchLabel)}</span>
            ${wt.isMain ? '<span class="badge">main</span>' : '<span class="badge worktree">worktree</span>'}
            ${wt.isCurrent ? '<span class="badge factory">activo</span>' : ''}
            ${liveRun ? `<span class="badge running"><span class="badge-pulse-dot"></span>${escapeHtml(liveRun.mode)}</span>` : ''}
          </div>
          <div class="worktree-path" title="${escapeHtml(wt.path)}">${escapeHtml(wt.path)}</div>
        </div>
        <div class="worktree-row-actions">
          ${wt.isCurrent ? '' : '<button type="button" class="btn btn-secondary btn-xs" data-wt-open>Abrir</button>'}
          ${wt.isMain ? '' : '<button type="button" class="btn btn-ghost btn-xs" data-wt-remove>Eliminar</button>'}
        </div>
      `;

      const openBtn = row.querySelector('[data-wt-open]');
      if (openBtn) {
        openBtn.addEventListener('click', async () => {
          el.modalWorktrees.classList.add('hidden');
          await selectWorkspace(wt.path);
        });
      }

      const rmBtn = row.querySelector('[data-wt-remove]');
      if (rmBtn) {
        rmBtn.addEventListener('click', async () => {
          rmBtn.disabled = true;
          const performRemove = async (forceFlag) =>
            apiJson('/api/git/worktrees/remove', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ workspace: state.activeWorkspace, worktreePath: wt.path, force: forceFlag }),
            });

          try {
            let res;
            try {
              res = await performRemove(false);
            } catch (firstErr) {
              const msg = String(firstErr.message || '');
              if (/modified or untracked|--force/i.test(msg)) {
                const ok = window.confirm(
                  `El worktree "${wt.name}" contiene archivos sin confirmar (ej. docs/factory/). ¿Eliminarlo igualmente?`
                );
                if (!ok) {
                  rmBtn.disabled = false;
                  return;
                }
                res = await performRemove(true);
              } else {
                throw firstErr;
              }
            }
            state.worktrees = res.worktrees || [];
            state.workspaces = (res.state && res.state.workspaces) || state.workspaces;
            removeOpenTabWithoutSwitch(wt.path);
            renderWorktreesModalList();
            renderWorkspaces();
            renderGitBranchUI();
            showToast(`Worktree eliminado: ${wt.name}`);
            if (wt.isCurrent && res.fallbackWorkspace) {
              el.modalWorktrees.classList.add('hidden');
              await selectWorkspace(res.fallbackWorkspace);
            }
          } catch (err) {
            showToast(err.message);
            rmBtn.disabled = false;
          }
        });
      }

      el.worktreeList.appendChild(row);
    }
  }

  async function openWorktreesModal(afterCreatedCallback = null) {
    if (!state.activeWorkspace) {
      showToast('Selecciona un workspace primero.');
      return;
    }
    state.afterWorktreeCreatedCallback = typeof afterCreatedCallback === 'function' ? afterCreatedCallback : null;
    el.modalWorktrees.classList.remove('hidden');
    el.worktreeList.innerHTML = '<div class="empty-hint">Cargando worktrees…</div>';
    await refreshWorktrees();
    renderWorktreesModalList();
    requestAnimationFrame(() => el.newWorktreeInput.focus());
  }

  async function refreshGitBranch() {
    if (!state.activeWorkspace) {
      state.gitInfo = null;
      renderGitBranchUI();
      return null;
    }
    try {
      const data = await apiJson(`/api/git/branch?workspace=${encodeURIComponent(state.activeWorkspace)}`);
      state.gitInfo = data;
      renderGitBranchUI();
      return data;
    } catch {
      state.gitInfo = null;
      renderGitBranchUI();
      return null;
    }
  }

  function openNewBranchModal(afterCreatedCallback = null) {
    if (!state.activeWorkspace) {
      showToast('Selecciona un workspace primero.');
      return;
    }
    state.afterBranchCreatedCallback = typeof afterCreatedCallback === 'function' ? afterCreatedCallback : null;
    el.newBranchInput.value = 'feat/';
    el.modalNewBranch.classList.remove('hidden');
    requestAnimationFrame(() => {
      el.newBranchInput.focus();
      const len = el.newBranchInput.value.length;
      el.newBranchInput.setSelectionRange(len, len);
    });
  }

  function normalizeNewBranchName(input) {
    let clean = String(input || '')
      .trim()
      .replace(/\s+/g, '-');
    if (!clean || clean === 'feat/' || clean === 'feat') return '';
    if (!clean.includes('/')) {
      clean = `feat/${clean}`;
    }
    return clean;
  }

  function confirmBuildOnProtectedBranch(mode, agentKey, branchName) {
    return new Promise((resolve) => {
      const agentLabel = (AGENT_META[agentKey] || AGENT_META.sonnet).label;
      el.protectedBuildLabel.textContent = `${MODE_LABELS[mode] || 'Build'} con ${agentLabel}`;
      el.protectedBranchLabel.textContent = branchName;
      el.modalConfirmProtected.classList.remove('hidden');

      const cleanup = (decision) => {
        el.modalConfirmProtected.classList.add('hidden');
        el.btnProtectedRunAnyway.removeEventListener('click', onProceed);
        el.btnProtectedCreateBranch.removeEventListener('click', onCreate);
        el.btnProtectedCreateWorktree.removeEventListener('click', onCreateWorktree);
        el.btnProtectedCancel.removeEventListener('click', onCancel);
        el.btnProtectedClose.removeEventListener('click', onCancel);
        document.removeEventListener('keydown', onEsc);
        resolve(decision);
      };

      const onProceed = () => cleanup('proceed');
      const onCreate = () => cleanup('create-branch');
      const onCreateWorktree = () => cleanup('create-worktree');
      const onCancel = () => cleanup('cancel');
      const onEsc = (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          cleanup('cancel');
        }
      };

      el.btnProtectedRunAnyway.addEventListener('click', onProceed);
      el.btnProtectedCreateBranch.addEventListener('click', onCreate);
      el.btnProtectedCreateWorktree.addEventListener('click', onCreateWorktree);
      el.btnProtectedCancel.addEventListener('click', onCancel);
      el.btnProtectedClose.addEventListener('click', onCancel);
      document.addEventListener('keydown', onEsc);
    });
  }

  /* ========================
     PIPELINE STEPPER & ARTIFACTS
     ======================== */
  function isRealContent(text, templateMarker) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return false;
    if (templateMarker && trimmed.includes(templateMarker) && trimmed.length < 320) return false;
    return true;
  }

  function computeRecommendedPhase(arts) {
    if (!arts) return 'discover';
    const hasIntent = isRealContent(arts.intent, '<!-- Describe el problema actual');
    const hasSpec = isRealContent(arts.spec, '<!-- Flujo de datos');
    const hasPlan = Boolean(arts.planStats && arts.planStats.total > 0);
    const hasPendingTasks = Boolean(arts.planStats && arts.planStats.pending > 0);
    const hasQa = Boolean(String(arts.qaReport || '').trim());

    if (!hasIntent) return 'discover';
    if (!hasSpec) return 'spec';
    if (!hasPlan) return 'plan';
    if (hasPendingTasks) return 'build';
    if (!hasQa) return 'qa';
    return 'audit';
  }

  function computeNextAfterSuccess(completedMode, arts) {
    if (completedMode === 'build' || completedMode === 'build-pro') {
      if (arts && arts.planStats && arts.planStats.pending > 0) {
        return 'build';
      }
      return 'qa';
    }
    const idx = PIPELINE_ORDER.indexOf(completedMode);
    if (idx >= 0 && idx < PIPELINE_ORDER.length - 1) {
      return PIPELINE_ORDER[idx + 1];
    }
    return 'audit';
  }

  function updatePipelineUI() {
    const currentMode = el.modeSelect.value;
    const isBuild = currentMode === 'build' || currentMode === 'build-pro';
    const supportsEngineChoice = MULTI_ENGINE_MODES.has(currentMode);

    el.buildAllWrap.classList.toggle('hidden', !isBuild);
    el.agentSegmented.classList.toggle('hidden', !supportsEngineChoice);
    el.engineFixedBadge.classList.toggle('hidden', supportsEngineChoice);

    if (supportsEngineChoice) {
      const selectedAgent = getActiveAgentForMode(currentMode);
      el.agentSegmented.querySelectorAll('.engine-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.agent === selectedAgent);
      });
    }

    const phaseEffort = state.phaseEfforts[currentMode] || state.effort || 'medium';
    state.effort = phaseEffort;
    el.effortSegmented.querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.effort === phaseEffort);
    });

    if (el.presetQuickSelect && state.preset) {
      el.presetQuickSelect.value = state.preset;
    }

    if (el.btnAutopilotToggle) {
      el.btnAutopilotToggle.classList.toggle('is-on', Boolean(state.autopilot && state.autopilot.enabled));
      if (el.btnAutopilotLabel) {
        el.btnAutopilotLabel.textContent = state.autopilot && state.autopilot.enabled ? 'Autopilot: ON' : 'Autopilot';
      }
    }

    syncEngineAccent();

    const arts = state.lastArtifacts;
    const hasIntent = arts && isRealContent(arts.intent, '<!-- Describe el problema actual');
    const hasSpec = arts && isRealContent(arts.spec, '<!-- Flujo de datos');
    const hasPlan = arts && arts.planStats && arts.planStats.total > 0;
    const allTasksDone = hasPlan && arts.planStats.pending === 0;
    const hasQa = arts && Boolean(String(arts.qaReport || '').trim());

    const doneMap = {
      discover: hasIntent,
      spec: hasSpec,
      plan: hasPlan,
      'test-gen': hasPlan && Boolean(arts && arts.gitDiff),
      build: allTasksDone,
      qa: hasQa,
      audit: false,
    };

    const normalizedActive = currentMode === 'build-pro' ? 'build' : currentMode;
    el.pipelineSteps.querySelectorAll('.step-pill').forEach((pill) => {
      const m = pill.dataset.mode;
      pill.classList.toggle('active', m === normalizedActive);
      pill.classList.toggle('done', Boolean(doneMap[m]));
    });

    const recommended = computeRecommendedPhase(arts);
    el.btnNextPhase.dataset.nextMode = recommended;
    el.btnNextPhase.querySelector('span').textContent = `Siguiente: ${MODE_LABELS[recommended]}`;
  }

  function syncArtifactViewMode(key) {
    if (key === 'plan') {
      const v = state.artifactViews.plan;
      el.planChecklist.classList.toggle('hidden', v !== 'checklist');
      el.planPreview.classList.toggle('hidden', v !== 'preview');
      el.planEditor.classList.toggle('hidden', v !== 'edit');
      el.btnSavePlan.classList.toggle('hidden', v !== 'edit');
      el.planViewSegmented.querySelectorAll('.seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.planView === v);
      });
      if (v === 'preview') {
        el.planPreview.innerHTML = renderMarkdown(el.planEditor.value);
      }
      return;
    }

    const view = state.artifactViews[key] || 'preview';
    const previewEl = el[`${key}Preview`];
    const editorEl = el[`${key}Editor`];
    if (!previewEl || !editorEl) return;

    previewEl.classList.toggle('hidden', view !== 'preview');
    editorEl.classList.toggle('hidden', view !== 'edit');

    const toggleGroup = document.querySelector(`[data-preview-toggle="${key}"]`);
    if (toggleGroup) {
      toggleGroup.querySelectorAll('.seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.view === view);
      });
    }

    const saveBtnMap = {
      intent: el.btnSaveIntent,
      spec: el.btnSaveSpec,
      qa: el.btnSaveQa,
    };
    const saveBtn = saveBtnMap[key];
    if (saveBtn) {
      saveBtn.classList.toggle('hidden', view !== 'edit' && !state.dirty[key]);
    }

    if (view === 'preview') {
      const raw = editorEl.value;
      const isIntentTemplate = key === 'intent' && raw.trim() && !isRealContent(raw, '<!-- Describe el problema actual');
      const isSpecTemplate = key === 'spec' && raw.trim() && !isRealContent(raw, '<!-- Flujo de datos');
      const noticeHtml = isIntentTemplate
        ? '<div class="artifact-template-notice">Plantilla inicial sin rellenar. Ejecuta <strong>Discover</strong> o <strong>Spec</strong> para generarla, o pulsa <strong>Editar</strong> para escribirla manualmente.</div>'
        : isSpecTemplate
          ? '<div class="artifact-template-notice">Plantilla inicial sin rellenar. Ejecuta <strong>Spec</strong> para generarla, o pulsa <strong>Editar</strong> para escribirla manualmente.</div>'
          : '';
      previewEl.innerHTML = `${noticeHtml}${renderMarkdown(raw)}`;
    }
  }

  function renderPlanChecklist(planContent) {
    const lines = String(planContent || '').split('\n');
    const tasks = [];
    let currentTask = null;

    lines.forEach((line, idx) => {
      const m = line.match(/^(\s*(?:[-*]|\d+\.)\s*)\[([ xX])\](\s+)(.*)$/);
      if (m) {
        currentTask = {
          lineIndex: idx,
          done: m[2].toLowerCase() === 'x',
          title: m[4],
          details: [],
        };
        tasks.push(currentTask);
      } else if (currentTask && line.trim() !== '' && /^\s{2,}/.test(line)) {
        currentTask.details.push(line.trim());
      } else if (line.trim() !== '') {
        currentTask = null;
      }
    });

    el.planChecklist.innerHTML = '';
    if (tasks.length === 0) {
      el.planChecklist.innerHTML = '<div class="empty-hint">No hay tareas [ ] / [x] en docs/factory/plan.md todavía.</div>';
      return;
    }

    for (const task of tasks) {
      const card = document.createElement('div');
      card.className = `plan-task-item ${task.done ? 'done' : ''}`;

      const label = document.createElement('label');
      label.className = 'plan-task-header';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = task.done;
      cb.addEventListener('change', async () => {
        const allLines = String(el.planEditor.value || planContent).split('\n');
        const target = allLines[task.lineIndex];
        if (target) {
          allLines[task.lineIndex] = target.replace(/\[([ xX])\]/, cb.checked ? '[x]' : '[ ]');
          const updated = allLines.join('\n');
          el.planEditor.value = updated;
          await saveArtifact('plan', updated, el.planProgressLabel);
          await refreshArtifacts();
        }
      });

      const titleSpan = document.createElement('span');
      titleSpan.className = 'plan-task-title';
      titleSpan.textContent = task.title;
      label.appendChild(cb);
      label.appendChild(titleSpan);
      card.appendChild(label);

      if (task.details.length > 0) {
        const meta = document.createElement('div');
        meta.className = 'plan-task-meta';
        meta.textContent = task.details.join('\n');
        card.appendChild(meta);
      }

      el.planChecklist.appendChild(card);
    }
  }

  function formatDiff(diffText) {
    if (!diffText || !diffText.trim()) {
      return '<div class="diff-empty">Sin cambios pendientes en Git.</div>';
    }
    return diffText
      .split('\n')
      .map((line) => {
        const esc = escapeHtml(line);
        if (line.startsWith('diff --git')) {
          return `<span class="diff-line-file">${esc}</span>`;
        }
        if (line.startsWith('+') && !line.startsWith('+++')) {
          return `<span class="diff-line-add">${esc}</span>`;
        }
        if (line.startsWith('-') && !line.startsWith('---')) {
          return `<span class="diff-line-del">${esc}</span>`;
        }
        if (line.startsWith('@@')) {
          return `<span class="diff-line-hunk">${esc}</span>`;
        }
        return `<span class="diff-line">${esc}</span>`;
      })
      .join('');
  }

  async function saveArtifact(name, content, statusEl) {
    if (!state.activeWorkspace) return;
    try {
      await apiJson(`/api/artifacts/${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: state.activeWorkspace, content }),
      });
      const key = name === 'qa-report' ? 'qa' : name;
      state.dirty[key] = false;
      if (statusEl && name !== 'plan') statusEl.textContent = 'Guardado';
      syncArtifactViewMode(key);
      showToast(`${name}.md guardado.`);
    } catch (err) {
      showToast(err.message);
    }
  }

  async function refreshArtifacts(options = {}) {
    if (!state.activeWorkspace) {
      state.gitInfo = null;
      renderGitBranchUI();
      return null;
    }

    const force = Boolean(options && options.force);
    try {
      const [data] = await Promise.all([
        apiJson(`/api/artifacts?workspace=${encodeURIComponent(state.activeWorkspace)}`),
        refreshGitBranch(),
        refreshWorktrees(),
      ]);

      state.lastArtifacts = data;

      if (force || !state.dirty.intent) {
        el.intentEditor.value = data.intent || '';
        el.intentSaveStatus.textContent = '';
        state.dirty.intent = false;
        syncArtifactViewMode('intent');
      }
      if (force || !state.dirty.spec) {
        el.specEditor.value = data.spec || '';
        el.specSaveStatus.textContent = '';
        state.dirty.spec = false;
        syncArtifactViewMode('spec');
      }
      if (force || !state.dirty.plan) {
        el.planEditor.value = data.plan || '';
        state.dirty.plan = false;
      }
      if (force || !state.dirty.qa) {
        el.qaEditor.value = data.qaReport || '';
        el.qaSaveStatus.textContent = '';
        state.dirty.qa = false;
        syncArtifactViewMode('qa');
      }

      const stats = data.planStats || { done: 0, total: 0 };
      el.planProgressLabel.textContent = `${stats.done} / ${stats.total} tareas`;
      const pct = stats.total > 0 ? Math.round((stats.done / stats.total) * 100) : 0;
      el.planProgressFill.style.width = `${pct}%`;
      renderPlanChecklist(data.plan || '');
      syncArtifactViewMode('plan');

      el.inspectorAttachmentsList.innerHTML = '';
      if (!data.attachments || data.attachments.length === 0) {
        el.inspectorAttachmentsList.innerHTML = '<div class="empty-hint">No hay archivos en docs/factory/attachments/</div>';
      } else {
        for (const att of data.attachments) {
          const row = document.createElement('div');
          row.className = 'att-row';
          const visual = isImageAttachment(att)
            ? `<img class="att-row-thumb" src="${escapeHtml(getAttachmentUrl(att))}" alt="${escapeHtml(att.name)}" loading="lazy" />`
            : '<span class="attach-icon-box"><svg width="15" height="15" aria-hidden="true"><use href="#icon-file"></use></svg></span>';
          row.innerHTML = `
            <div class="att-row-left">
              ${visual}
              <div style="min-width:0">
                <div class="att-row-name">${escapeHtml(att.name)}</div>
                <div class="att-row-meta">${escapeHtml(att.relativePath)} · ${formatBytes(att.size)}</div>
              </div>
            </div>
            <button type="button" class="btn btn-secondary btn-xs">Usar</button>
          `;
          row.querySelector('button').addEventListener('click', () => {
            if (!state.pendingAttachments.some((a) => a.relativePath === att.relativePath)) {
              state.pendingAttachments.push(att);
              renderPendingAttachments();
              showToast(`${att.name} añadido al prompt.`);
            }
          });
          el.inspectorAttachmentsList.appendChild(row);
        }
      }

      if (!data.isGit) {
        el.gitStatusBox.textContent = 'Este directorio aún no es un repositorio Git.';
        el.diffViewer.innerHTML = '<div class="diff-empty">Repositorio Git no inicializado.</div>';
      } else {
        el.gitStatusBox.textContent = data.gitStatus || 'Working tree limpio.';
        el.diffViewer.innerHTML = formatDiff(data.gitDiff);
      }

      updatePipelineUI();
      return data;
    } catch (err) {
      showToast(err.message);
      return null;
    }
  }

  /* ========================
     WORKSPACES
     ======================== */
  function findWorkspaceEntry(targetPath) {
    if (!targetPath) return null;
    for (const ws of state.workspaces) {
      if (ws.path === targetPath) return { workspace: ws, parent: null };
      if (Array.isArray(ws.worktrees)) {
        for (const wt of ws.worktrees) {
          if (wt.path === targetPath) return { workspace: wt, parent: ws };
        }
      }
    }
    return null;
  }

  function renderWorkspaces() {
    el.workspaceList.innerHTML = '';
    const query = String(state.workspaceFilter || '').trim().toLowerCase();

    const filtered = state.workspaces.filter((ws) => {
      if (!query) return true;
      const inMain =
        (ws.name || '').toLowerCase().includes(query) ||
        (ws.path || '').toLowerCase().includes(query) ||
        (ws.branch || '').toLowerCase().includes(query);
      if (inMain) return true;
      return (
        Array.isArray(ws.worktrees) &&
        ws.worktrees.some(
          (wt) =>
            (wt.name || '').toLowerCase().includes(query) ||
            (wt.branch || '').toLowerCase().includes(query) ||
            (wt.path || '').toLowerCase().includes(query)
        )
      );
    });

    if (el.workspaceCount) {
      el.workspaceCount.textContent = query ? `${filtered.length}/${state.workspaces.length}` : String(state.workspaces.length);
    }

    if (!filtered.length) {
      el.workspaceList.innerHTML = query
        ? '<div class="empty-hint">Ningún proyecto coincide con el filtro.</div>'
        : '<div class="empty-hint">No se detectaron proyectos Git aún.</div>';
      return;
    }

    for (const ws of filtered) {
      const worktrees = Array.isArray(ws.worktrees) ? ws.worktrees : [];
      const activeRun = state.activeRunsByWorkspace.get(ws.path) || ws.activeRun;
      const childHasActiveRun = worktrees.some((wt) => Boolean(state.activeRunsByWorkspace.get(wt.path) || wt.activeRun));
      const childIsActive = worktrees.some((wt) => wt.path === state.activeWorkspace);
      const isExpanded =
        worktrees.length > 0 &&
        (state.expandedProjects.has(ws.path) || childIsActive || childHasActiveRun || Boolean(query));

      const group = document.createElement('div');
      group.className = 'ws-project-group';
      group.setAttribute('role', 'listitem');

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ws-item ${ws.path === state.activeWorkspace ? 'active' : ''} ${activeRun || childHasActiveRun ? 'has-running' : ''}`;
      btn.title = `${ws.name}${ws.branch ? ` (${ws.branch})` : ''}\n${ws.path}${worktrees.length ? `\n${worktrees.length} worktree(s)` : ''}`;
      btn.innerHTML = `
        <div class="ws-item-top">
          <div class="ws-name-wrap">
            <svg class="ws-folder-icon" width="14" height="14" aria-hidden="true"><use href="#icon-folder"></use></svg>
            <span class="ws-name">${escapeHtml(ws.name)}</span>
          </div>
          <span class="ws-badges">
            ${activeRun ? `<span class="badge running" title="Agente activo (${escapeHtml(activeRun.mode)} · ${escapeHtml(activeRun.agent)})"><span class="badge-pulse-dot"></span>${escapeHtml(activeRun.mode)}</span>` : ''}
            ${!activeRun && childHasActiveRun ? '<span class="badge running" title="Agente activo en un worktree"><span class="badge-pulse-dot"></span>wt</span>' : ''}
            ${worktrees.length > 0 ? `<span class="ws-wt-toggle" data-wt-toggle title="Mostrar/ocultar ${worktrees.length} worktree(s)">${isExpanded ? '▾' : '▸'} ${worktrees.length} wt</span>` : ''}
            ${ws.initialized ? '<span class="badge factory">factory</span>' : ''}
            ${ws.isGit && worktrees.length === 0 ? '<span class="badge">git</span>' : ''}
          </span>
        </div>
        <div class="ws-path">${escapeHtml(ws.branch ? `${ws.branch} · ${ws.path}` : ws.path)}</div>
      `;

      const toggleEl = btn.querySelector('[data-wt-toggle]');
      if (toggleEl) {
        toggleEl.addEventListener('click', (e) => {
          e.stopPropagation();
          if (state.expandedProjects.has(ws.path)) {
            state.expandedProjects.delete(ws.path);
          } else {
            state.expandedProjects.add(ws.path);
          }
          renderWorkspaces();
        });
      }

      btn.addEventListener('click', () => selectWorkspace(ws.path));
      group.appendChild(btn);

      if (isExpanded && worktrees.length > 0) {
        const visibleWorktrees = query
          ? worktrees.filter(
              (wt) =>
                (wt.name || '').toLowerCase().includes(query) ||
                (wt.branch || '').toLowerCase().includes(query) ||
                (wt.path || '').toLowerCase().includes(query) ||
                (ws.name || '').toLowerCase().includes(query)
            )
          : worktrees;
        const list = document.createElement('div');
        list.className = 'ws-worktree-children';
        for (const wt of visibleWorktrees) {
          const wtRun = state.activeRunsByWorkspace.get(wt.path) || wt.activeRun;
          const wtBtn = document.createElement('button');
          wtBtn.type = 'button';
          wtBtn.className = `ws-wt-item ${wt.path === state.activeWorkspace ? 'active' : ''}`;
          wtBtn.title = wt.path;
          wtBtn.innerHTML = `
            <span class="ws-wt-name">
              <svg width="12" height="12" aria-hidden="true"><use href="#icon-git-branch"></use></svg>
              <span>${escapeHtml(wt.branch || wt.name)}</span>
            </span>
            <span class="ws-badges">
              ${wtRun ? `<span class="badge running"><span class="badge-pulse-dot"></span>${escapeHtml(wtRun.mode)}</span>` : ''}
            </span>
          `;
          wtBtn.addEventListener('click', () => selectWorkspace(wt.path));
          list.appendChild(wtBtn);
        }
        group.appendChild(list);
      }

      el.workspaceList.appendChild(group);
    }
    renderSessionTabs();
    if (state.gridOpen) renderMissionGrid();
  }

  async function refreshRunsStatus(options = {}) {
    const forceRender = Boolean(options && options.forceRender);
    try {
      const data = await apiJson('/api/runs');
      const prevRunning = new Set(state.activeRunsByWorkspace.keys());
      const nextMap = new Map();
      state.allRunsList = Array.isArray(data.runs) ? data.runs : [];
      for (const r of state.allRunsList) {
        if (r.status === 'running') {
          nextMap.set(r.workspace, r);
          ensureOpenTab(r.workspace);
        }
      }
      // Mark background workspaces that just finished while user wasn't looking (Herdr purple "Done" dot)
      for (const wsPath of prevRunning) {
        if (!nextMap.has(wsPath) && wsPath !== state.activeWorkspace) {
          state.unseenDoneWorkspaces.add(wsPath);
        }
      }
      state.activeRunsByWorkspace = nextMap;

      const structureSig = state.allRunsList
        .map((r) => `${r.runId}:${r.workspace}:${r.status}:${r.mode}`)
        .join('|');
      const structureChanged = structureSig !== state.lastRunsStructureSig;
      state.lastRunsStructureSig = structureSig;

      if (forceRender || structureChanged) {
        renderWorkspaces();
      } else if (state.gridOpen) {
        renderMissionGrid();
      }

      if (nextMap.size > 0 && !state.runsPollTimerId) {
        state.runsPollTimerId = setInterval(() => {
          refreshRunsStatus();
        }, 2500);
      } else if (nextMap.size === 0 && state.runsPollTimerId) {
        clearInterval(state.runsPollTimerId);
        state.runsPollTimerId = null;
      }
      return state.allRunsList;
    } catch {
      return [];
    }
  }

  function handleRunSuccessFollowup(mode, runWorkspace, latestArts) {
    const nextMode = computeNextAfterSuccess(mode, latestArts);
    el.modeSelect.value = nextMode;
    updatePipelineUI();

    if (state.autopilot && state.autopilot.enabled) {
      const pauses = Array.isArray(state.autopilot.pauseAfter) ? state.autopilot.pauseAfter : [];
      if (mode === 'audit') {
        showToast('⚡ Autopilot completado: pipeline finalizado en Audit.', 4000);
      } else if (pauses.includes(mode)) {
        showToast(`⚡ Autopilot pausado tras ${MODE_LABELS[mode]} para tu revisión.`, 4200);
      } else {
        showToast(`⚡ Autopilot: lanzando ${MODE_LABELS[nextMode]} en 2s…`, 2200);
        cancelAutopilotCountdown();
        state.autopilotTimerId = setTimeout(() => {
          state.autopilotTimerId = null;
          if (state.activeWorkspace !== runWorkspace || !state.autopilot.enabled) return;
          runFactoryPhase({
            fromAutopilot: true,
            overrideBuildAll: nextMode === 'build' ? Boolean(state.autopilot.buildAll) : false,
          });
        }, 1800);
      }
    } else {
      showToast(`Completado. Siguiente paso: ${MODE_LABELS[nextMode]}`);
    }
  }

  function cancelAutopilotCountdown() {
    if (state.autopilotTimerId) {
      clearTimeout(state.autopilotTimerId);
      state.autopilotTimerId = null;
    }
  }

  function detachActiveStreamViewer() {
    cancelAutopilotCountdown();
    if (state.abortController) {
      state.abortController.abort();
      state.abortController = null;
    }
    state.currentRunId = null;
    setRunningUI(false);
  }

  async function reattachWorkspaceRunIfAny(workspacePath) {
    if (!workspacePath) return;
    const activeRun = state.activeRunsByWorkspace.get(workspacePath);
    const history = loadChatHistory(workspacePath);

    // Sync any background runs that finished while viewing another workspace
    let reconciled = false;
    for (const msg of history) {
      if (msg.role === 'assistant' && msg.streaming && msg.runId && (!activeRun || activeRun.runId !== msg.runId)) {
        try {
          const finished = await apiJson(`/api/runs/${encodeURIComponent(msg.runId)}`);
          if (finished && finished.status !== 'running') {
            msg.content =
              finished.assistantText ||
              msg.content ||
              (finished.status === 'completed'
                ? 'Ejecución completada correctamente.'
                : finished.status === 'stopped'
                  ? 'Ejecución detenida manualmente.'
                  : `El proceso finalizó con código ${finished.exitCode ?? '?'}.`);
            msg.logs = finished.logsText || msg.logs;
            msg.streaming = false;
            if (finished.startedAt && finished.endedAt) {
              const ms = new Date(finished.endedAt).getTime() - new Date(finished.startedAt).getTime();
              if (ms > 0) msg.durationSec = (ms / 1000).toFixed(1);
            }
            reconciled = true;
          }
        } catch {
          msg.streaming = false;
          reconciled = true;
        }
      }
    }
    if (reconciled) {
      saveChatHistory(workspacePath, history);
      if (state.activeWorkspace === workspacePath) {
        renderChatForWorkspace();
      }
    }

    if (!activeRun || activeRun.status !== 'running') return;
    if (state.currentRunId === activeRun.runId) return;

    let assistantMsg = history.find((m) => m.role === 'assistant' && m.runId === activeRun.runId);
    if (!assistantMsg) {
      assistantMsg = {
        role: 'assistant',
        runId: activeRun.runId,
        mode: activeRun.mode,
        agent: activeRun.agent,
        effort: activeRun.effort,
        content: '',
        logs: '',
        streaming: true,
        timestamp: activeRun.startedAt,
      };
      history.push(assistantMsg);
    } else {
      assistantMsg.streaming = true;
    }

    if (el.welcomeCard.parentNode === el.chatMessages) {
      el.chatMessages.innerHTML = '';
    }
    renderChatForWorkspace();
    let assistantNodeRef = el.chatMessages.lastElementChild;
    if (!assistantNodeRef) {
      assistantNodeRef = renderChatMessageNode(assistantMsg);
      el.chatMessages.appendChild(assistantNodeRef);
    }

    const controller = new AbortController();
    state.abortController = controller;
    state.currentRunId = activeRun.runId;
    const startedAtMs = new Date(activeRun.startedAt).getTime() || Date.now();
    setRunningUI(true, startedAtMs);

    const rerenderLive = () => {
      if (state.activeWorkspace !== workspacePath) return;
      const fresh = renderChatMessageNode(assistantMsg);
      assistantNodeRef.replaceWith(fresh);
      assistantNodeRef = fresh;
      el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
    };

    let completedSuccessfully = false;
    let detachedByNavigation = false;

    try {
      const response = await fetch(`/api/runs/${encodeURIComponent(activeRun.runId)}/stream`, {
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`No se pudo reconectar a la ejecución (${response.status})`);

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let idx;
        while ((idx = buffer.indexOf('\n\n')) !== -1) {
          const rawEvent = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          let eventType = 'message';
          let dataLine = '';
          for (const line of rawEvent.split('\n')) {
            if (line.startsWith('event:')) eventType = line.slice(6).trim();
            if (line.startsWith('data:')) dataLine += line.slice(5).trim();
          }
          if (!dataLine) continue;
          const payload = JSON.parse(dataLine);

          if (eventType === 'snapshot') {
            assistantMsg.content = payload.assistantText || '';
            assistantMsg.logs = payload.logsText || '';
            assistantMsg.streaming = payload.status === 'running';
            rerenderLive();
          } else if (eventType === 'chunk') {
            if (payload.stream === 'assistant') assistantMsg.content += payload.text;
            else assistantMsg.logs += payload.text;
            rerenderLive();
          } else if (eventType === 'done') {
            assistantMsg.streaming = false;
            assistantMsg.durationSec = ((Date.now() - startedAtMs) / 1000).toFixed(1);
            if (payload.code === 0) {
              completedSuccessfully = true;
              if (!assistantMsg.content.trim()) assistantMsg.content = 'Ejecución completada correctamente.';
            }
            rerenderLive();
          }
        }
      }
    } catch (err) {
      if (err.name === 'AbortError') {
        detachedByNavigation = true;
      } else {
        assistantMsg.streaming = false;
        assistantMsg.logs += `\n[Error reconexión] ${err.message}\n`;
        rerenderLive();
      }
    } finally {
      if (!detachedByNavigation) {
        assistantMsg.streaming = false;
        saveChatHistory(workspacePath, history);
        if (state.currentRunId === activeRun.runId) {
          state.currentRunId = null;
          state.abortController = null;
          setRunningUI(false);
        }
        await refreshRunsStatus({ forceRender: true });
        if (state.activeWorkspace === workspacePath) {
          const latestArts = await refreshArtifacts();
          if (completedSuccessfully) {
            handleRunSuccessFollowup(activeRun.mode, workspacePath, latestArts);
          }
        }
      } else {
        saveChatHistory(workspacePath, history);
      }
    }
  }

  function updateHeaderWorkspace() {
    const found = findWorkspaceEntry(state.activeWorkspace);
    if (found && found.parent) {
      el.activeWsName.textContent = `${found.parent.name} · wt`;
      el.activeWsPath.textContent = found.workspace.path;
    } else if (found && found.workspace) {
      el.activeWsName.textContent = found.workspace.name;
      el.activeWsPath.textContent = found.workspace.path;
    } else if (state.activeWorkspace) {
      el.activeWsName.textContent = state.activeWorkspace.split(/[\\/]/).pop();
      el.activeWsPath.textContent = state.activeWorkspace;
    } else {
      el.activeWsName.textContent = 'Sin workspace seleccionado';
      el.activeWsPath.textContent = 'Selecciona o crea un proyecto en la barra lateral';
    }
  }

  function renderBasePathsDatalist() {
    el.basePathsList.innerHTML = '';
    for (const p of state.basePaths) {
      const opt = document.createElement('option');
      opt.value = p;
      el.basePathsList.appendChild(opt);
    }
    if (!el.newProjectBase.value && state.basePaths.length > 0) {
      el.newProjectBase.value = state.basePaths[0];
    }
  }

  async function refreshWorkspaces(options = {}) {
    const data = await apiJson('/api/workspaces');
    state.activeWorkspace = data.activeWorkspace;
    state.workspaces = data.workspaces || [];
    state.basePaths = data.basePaths || [];
    if (state.activeWorkspace) ensureOpenTab(state.activeWorkspace);
    await refreshRunsStatus({ forceRender: true });
    pruneStaleOpenTabs();
    renderBasePathsDatalist();
    updateHeaderWorkspace();
    if (!options.keepActiveChat) {
      renderChatForWorkspace();
    }
    if (state.activeWorkspace) {
      await refreshArtifacts({ force: Boolean(options.forceArtifacts) });
      reattachWorkspaceRunIfAny(state.activeWorkspace);
    } else {
      renderGitBranchUI();
      updatePipelineUI();
    }
  }

  async function selectWorkspace(targetPath) {
    try {
      // Detach viewer from previous workspace stream WITHOUT stopping the background agent
      detachActiveStreamViewer();
      const data = await apiJson('/api/workspaces/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: targetPath }),
      });
      state.activeWorkspace = data.workspace.path;
      state.workspaces = data.state.workspaces || [];
      state.unseenDoneWorkspaces.delete(state.activeWorkspace);
      ensureOpenTab(state.activeWorkspace);
      if (state.gridOpen) setMissionGridOpen(false);
      state.pendingAttachments = [];
      state.dirty = { intent: false, spec: false, plan: false, qa: false };
      renderPendingAttachments();
      await refreshRunsStatus({ forceRender: true });
      updateHeaderWorkspace();
      renderChatForWorkspace();
      await refreshArtifacts();
      reattachWorkspaceRunIfAny(state.activeWorkspace);
      el.sidebar.classList.remove('open');
    } catch (err) {
      if (/no existe|no es un directorio/i.test(String(err.message || ''))) {
        removeOpenTabWithoutSwitch(targetPath);
        renderSessionTabs();
        if (state.gridOpen) renderMissionGrid({ forceRebuild: true });
      }
      showToast(err.message);
    }
  }

  /* ========================
     COMPOSER ATTACHMENTS & UPLOAD
     ======================== */
  function renderPendingAttachments() {
    el.attachmentsBar.innerHTML = '';
    state.pendingAttachments.forEach((att, idx) => {
      const chip = document.createElement('div');
      chip.className = 'attach-chip';
      const preview = isImageAttachment(att)
        ? `<img class="attach-thumb" src="${escapeHtml(getAttachmentUrl(att))}" alt="${escapeHtml(att.name)}" />`
        : '<span class="attach-icon-box"><svg width="14" height="14" aria-hidden="true"><use href="#icon-file"></use></svg></span>';

      chip.innerHTML = `
        ${preview}
        <div class="attach-meta">
          <span class="attach-name" title="${escapeHtml(att.name)}">${escapeHtml(att.name)}</span>
          ${att.size ? `<span class="attach-size">${formatBytes(att.size)}</span>` : ''}
        </div>
        <button type="button" class="attach-remove" aria-label="Quitar ${escapeHtml(att.name)}" title="Quitar adjunto">
          <svg width="13" height="13" aria-hidden="true"><use href="#icon-close"></use></svg>
        </button>
      `;
      chip.querySelector('.attach-remove').addEventListener('click', () => {
        state.pendingAttachments.splice(idx, 1);
        renderPendingAttachments();
      });
      el.attachmentsBar.appendChild(chip);
    });
  }

  function normalizeClipboardFiles(rawFiles) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    return Array.from(rawFiles).map((file, idx) => {
      if (file.name && file.name !== 'image.png' && file.name !== 'blob') {
        return file;
      }
      const ext = file.type && file.type.includes('/') ? file.type.split('/')[1].replace('jpeg', 'jpg') : 'bin';
      const named = `clipboard-${stamp}-${idx + 1}.${ext}`;
      return new File([file], named, { type: file.type || 'application/octet-stream' });
    });
  }

  async function uploadFiles(fileList, sourceLabel = 'adjuntado(s)') {
    if (!state.activeWorkspace) {
      showToast('Selecciona o crea un workspace antes de subir archivos.');
      return;
    }
    if (!fileList || fileList.length === 0) return;

    const normalized = normalizeClipboardFiles(fileList);
    const formData = new FormData();
    for (const file of normalized) {
      formData.append('files', file);
    }

    try {
      const res = await fetch(`/api/upload?workspace=${encodeURIComponent(state.activeWorkspace)}`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error subiendo archivos');
      for (const att of data.attachments || []) {
        state.pendingAttachments.push(att);
      }
      renderPendingAttachments();
      flashComposerPaste();
      await refreshArtifacts();
      showToast(`${data.attachments.length} archivo(s) ${sourceLabel}.`);
    } catch (err) {
      showToast(err.message);
    }
  }

  /* ========================
     PHASE EXECUTION (SSE + STREAM TIMER + PROTECTED BRANCH GUARD)
     ======================== */
  function setRunningUI(isRunning, customStartMs = null) {
    el.btnSend.disabled = isRunning;
    el.btnNextPhase.disabled = isRunning;
    el.btnStop.classList.toggle('hidden', !isRunning);

    clearInterval(state.streamTimerId);
    if (isRunning) {
      state.streamStartMs = customStartMs || Date.now();
      state.streamTimerId = setInterval(() => {
        const label = formatElapsedSeconds(Date.now() - state.streamStartMs);
        document.querySelectorAll('[data-live-timer]').forEach((node) => {
          node.textContent = label;
        });
      }, 1000);
    } else {
      state.streamStartMs = 0;
    }
  }

  async function runFactoryPhase(options = {}) {
    if (!state.activeWorkspace) {
      showToast('Selecciona o crea un workspace primero.');
      return;
    }
    const mode = el.modeSelect.value;
    const prompt = options.fromAutopilot ? '' : el.promptInput.value.trim();
    const buildAll =
      typeof options.overrideBuildAll === 'boolean'
        ? options.overrideBuildAll
        : Boolean(el.buildAllCheck && el.buildAllCheck.checked);
    const effort = state.effort || 'medium';
    const agent = getActiveAgentForMode(mode);

    if (mode === 'discover' && !prompt) {
      showToast('Describe tu idea inicial para ejecutar Discover.');
      el.promptInput.focus();
      return;
    }

    // Protected main/master confirmation before Build / Build Pro
    if ((mode === 'build' || mode === 'build-pro') && !options.skipBranchConfirm) {
      await refreshGitBranch();
      if (state.gitInfo && state.gitInfo.isGit && state.gitInfo.isProtected) {
        const decision = await confirmBuildOnProtectedBranch(mode, agent, state.gitInfo.branch);
        if (decision === 'cancel') return;
        if (decision === 'create-branch') {
          openNewBranchModal(() => runFactoryPhase({ skipBranchConfirm: true }));
          return;
        }
        if (decision === 'create-worktree') {
          openWorktreesModal(() => runFactoryPhase({ skipBranchConfirm: true }));
          return;
        }
      }
    }

    const runWorkspace = state.activeWorkspace;
    dismissLongPasteBanner();
    const attachments = [...state.pendingAttachments];
    const history = loadChatHistory(runWorkspace);
    const startedAtMs = Date.now();

    const userMsg = {
      role: 'user',
      mode,
      agent,
      effort,
      content: prompt,
      attachments,
      timestamp: new Date().toISOString(),
    };
    const assistantMsg = {
      role: 'assistant',
      mode,
      agent,
      effort,
      content: '',
      logs: '',
      streaming: true,
      timestamp: new Date().toISOString(),
    };

    history.push(userMsg, assistantMsg);
    saveChatHistory(state.activeWorkspace, history);

    el.promptInput.value = '';
    el.promptInput.style.height = 'auto';
    state.pendingAttachments = [];
    renderPendingAttachments();

    if (el.welcomeCard.parentNode === el.chatMessages) {
      el.chatMessages.innerHTML = '';
    }
    el.chatMessages.appendChild(renderChatMessageNode(userMsg));
    let assistantNodeRef = renderChatMessageNode(assistantMsg);
    el.chatMessages.appendChild(assistantNodeRef);
    el.chatMessages.scrollTop = el.chatMessages.scrollHeight;

    const controller = new AbortController();
    state.abortController = controller;
    setRunningUI(true);

    const rerenderLive = () => {
      if (state.activeWorkspace !== runWorkspace) return;
      const fresh = renderChatMessageNode(assistantMsg);
      assistantNodeRef.replaceWith(fresh);
      assistantNodeRef = fresh;
      el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
    };

    let completedSuccessfully = false;
    let detachedByNavigation = false;

    try {
      const response = await fetch('/api/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          workspace: runWorkspace,
          mode,
          prompt,
          attachments,
          buildAll,
          effort,
          agent,
        }),
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || `Error HTTP ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let idx;
        while ((idx = buffer.indexOf('\n\n')) !== -1) {
          const rawEvent = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          let eventType = 'message';
          let dataLine = '';

          for (const line of rawEvent.split('\n')) {
            if (line.startsWith('event:')) eventType = line.slice(6).trim();
            if (line.startsWith('data:')) dataLine += line.slice(5).trim();
          }

          if (!dataLine) continue;
          const payload = JSON.parse(dataLine);

          if (eventType === 'start') {
            state.currentRunId = payload.runId;
            assistantMsg.runId = payload.runId;
            if (payload.agent) assistantMsg.agent = payload.agent;
            assistantMsg.logs += `$ ${payload.command}\n`;
            saveChatHistory(runWorkspace, history);
            refreshRunsStatus();
            rerenderLive();
          } else if (eventType === 'chunk') {
            if (payload.stream === 'assistant') {
              assistantMsg.content += payload.text;
            } else {
              assistantMsg.logs += payload.text;
            }
            rerenderLive();
          } else if (eventType === 'error') {
            assistantMsg.logs += `\n[Error] ${payload.message}\n`;
            rerenderLive();
          } else if (eventType === 'done') {
            assistantMsg.streaming = false;
            assistantMsg.durationSec = ((Date.now() - startedAtMs) / 1000).toFixed(1);
            if (payload.code === 0) {
              completedSuccessfully = true;
              if (!assistantMsg.content.trim()) {
                assistantMsg.content = 'Ejecución completada correctamente.';
              }
            } else if (payload.status === 'stopped') {
              if (!assistantMsg.content.trim()) {
                assistantMsg.content = 'Ejecución detenida manualmente.';
              }
            } else if (!assistantMsg.content.trim()) {
              assistantMsg.content = `El proceso finalizó con código ${payload.code}. Revisa la salida de terminal.`;
            }
            rerenderLive();
          }
        }
      }
    } catch (err) {
      if (err.name === 'AbortError') {
        // Viewer detached (workspace switched) — agent continues running in background!
        detachedByNavigation = true;
      } else {
        assistantMsg.streaming = false;
        assistantMsg.durationSec = ((Date.now() - startedAtMs) / 1000).toFixed(1);
        assistantMsg.logs += `\n[Error] ${err.message}\n`;
        assistantMsg.content = assistantMsg.content || `Error: ${err.message}`;
        rerenderLive();
      }
    } finally {
      if (!detachedByNavigation) {
        assistantMsg.streaming = false;
        if (state.activeWorkspace === runWorkspace) {
          state.currentRunId = null;
          state.abortController = null;
          setRunningUI(false);
        }
        saveChatHistory(runWorkspace, history);
        await refreshRunsStatus({ forceRender: true });
        if (state.activeWorkspace === runWorkspace) {
          const latestArts = await refreshArtifacts();
          if (completedSuccessfully) {
            handleRunSuccessFollowup(mode, runWorkspace, latestArts);
          }
        }
      } else {
        saveChatHistory(runWorkspace, history);
      }
    }
  }

  async function stopRunningPhase() {
    cancelAutopilotCountdown();
    if (state.currentRunId) {
      try {
        await fetch('/api/run/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ runId: state.currentRunId }),
        });
        showToast('Deteniendo ejecución…');
      } catch {
        // Ignore
      }
    }
  }

  /* ========================
     INSPECTOR & EVENT LISTENERS
     ======================== */
  function activateInspectorTab(tabName) {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tabName));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${tabName}`));
    if (window.innerWidth <= 780) {
      el.inspector.classList.add('open');
    } else {
      el.appShell.classList.remove('inspector-collapsed');
      // If Inspector was minimized to vertical rail, expand it cleanly when clicking a tab
      if (el.inspector.classList.contains('is-compact')) {
        const cur = loadLayoutWidths();
        const expanded = applyLayoutWidths({ ...cur, inspector: state.lastExpandedInspectorWidth || DEFAULT_LAYOUT_WIDTHS.inspector });
        saveLayoutWidths(expanded);
      }
    }
  }

  function dismissLongPasteBanner() {
    state.pendingLongPasteText = null;
    el.pasteLongBanner.classList.add('hidden');
  }

  function offerLongPasteConversion(pastedText) {
    const lineCount = pastedText.split(/\r?\n/).length;
    if (lineCount <= LONG_PASTE_LINE_THRESHOLD) return;
    state.pendingLongPasteText = pastedText;
    el.pasteLongText.textContent = `Pegaste ${lineCount} líneas de texto. ¿Convertirlo en adjunto .txt para mantener limpio el chat?`;
    el.pasteLongBanner.classList.remove('hidden');
  }

  // Global Cmd+V Paste Handler
  document.addEventListener('paste', async (e) => {
    const active = document.activeElement;
    const isModalOrInspectorInput =
      active &&
      active !== el.promptInput &&
      (active.closest('.modal') || active.closest('.inspector'));
    if (isModalOrInspectorInput) return;

    const cd = e.clipboardData;
    if (!cd) return;

    const directFiles = cd.files && cd.files.length > 0 ? Array.from(cd.files) : [];
    const itemFiles = [];
    if (directFiles.length === 0 && cd.items) {
      for (const item of cd.items) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) itemFiles.push(f);
        }
      }
    }
    const filesToUpload = directFiles.length > 0 ? directFiles : itemFiles;

    if (filesToUpload.length > 0) {
      e.preventDefault();
      await uploadFiles(filesToUpload, 'pegado(s) con Cmd+V');
      return;
    }

    const plain = cd.getData('text/plain');
    if (plain && plain.split(/\r?\n/).length > LONG_PASTE_LINE_THRESHOLD) {
      if (active !== el.promptInput) {
        e.preventDefault();
        el.promptInput.value = el.promptInput.value ? `${el.promptInput.value}\n${plain}` : plain;
        el.promptInput.focus();
      }
      flashComposerPaste();
      offerLongPasteConversion(plain);
    }
  });

  el.btnConvertPasteToFile.addEventListener('click', async () => {
    const text = state.pendingLongPasteText;
    if (!text) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const file = new File([text], `pasted-${stamp}.txt`, { type: 'text/plain' });
    if (el.promptInput.value.includes(text)) {
      el.promptInput.value = el.promptInput.value.replace(text, '').trim();
      el.promptInput.style.height = 'auto';
    }
    dismissLongPasteBanner();
    await uploadFiles([file], 'convertido a adjunto .txt');
  });

  el.btnKeepPasteText.addEventListener('click', dismissLongPasteBanner);

  // Theme Toggle
  el.btnThemeToggle.addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  });

  // Git Branch Badge, "+ Nueva rama" & Worktrees Manager
  el.btnNewBranch.addEventListener('click', () => openNewBranchModal());
  el.gitBranchBadge.addEventListener('click', () => openNewBranchModal());
  el.btnWorktrees.addEventListener('click', () => openWorktreesModal());

  el.formNewWorktree.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawName = el.newWorktreeInput.value.trim();
    if (!rawName) return;
    const submitBtn = el.formNewWorktree.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    try {
      const res = await apiJson('/api/git/worktrees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace: state.activeWorkspace,
          name: rawName,
        }),
      });
      el.newWorktreeInput.value = '';
      el.modalWorktrees.classList.add('hidden');
      showToast(`Worktree creado: ${res.worktree.branch}`);
      await selectWorkspace(res.workspace.path);
      const pendingCb = state.afterWorktreeCreatedCallback;
      state.afterWorktreeCreatedCallback = null;
      if (pendingCb) pendingCb();
    } catch (err) {
      showToast(err.message);
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  el.formNewBranch.addEventListener('submit', async (e) => {
    e.preventDefault();
    const normalized = normalizeNewBranchName(el.newBranchInput.value);
    if (!normalized) {
      showToast('Introduce un nombre válido (ej: feat/pagos-stripe).');
      el.newBranchInput.focus();
      return;
    }
    try {
      const res = await apiJson('/api/git/branch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace: state.activeWorkspace,
          branch: normalized,
        }),
      });
      state.gitInfo = res;
      renderGitBranchUI();
      el.modalNewBranch.classList.add('hidden');
      showToast(`Rama creada y activa: ${res.branch}`);
      await refreshArtifacts();

      const pendingCb = state.afterBranchCreatedCallback;
      state.afterBranchCreatedCallback = null;
      if (pendingCb) pendingCb();
    } catch (err) {
      showToast(err.message);
    }
  });

  // Effort & Multi-Engine Segmented Controls
  el.effortSegmented.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    const mode = el.modeSelect.value;
    state.effort = btn.dataset.effort;
    if (mode && state.phaseEfforts[mode] !== undefined) {
      state.phaseEfforts[mode] = btn.dataset.effort;
      persistQuickConfig({ phaseEfforts: state.phaseEfforts });
    }
    el.effortSegmented.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
  });

  el.agentSegmented.addEventListener('click', (e) => {
    const btn = e.target.closest('.engine-btn');
    if (!btn) return;
    const mode = el.modeSelect.value;
    if (MULTI_ENGINE_MODES.has(mode)) {
      state.phaseAgents[mode] = btn.dataset.agent;
      savePhaseAgents(state.phaseAgents);
      state.preset = detectMatchingPreset(state.phaseAgents);
      persistQuickConfig({ preset: state.preset, phaseAgents: state.phaseAgents });
    }
    updatePipelineUI();
  });

  /* ========================
     PATTERN PRESETS, SETTINGS MODAL & RESIZABLE SPLITTERS
     ======================== */
  function detectMatchingPreset(phaseAgentsMap) {
    for (const preset of state.presetsCatalog || []) {
      const target = preset.phaseAgents || {};
      const keys = Object.keys(target);
      if (keys.length > 0 && keys.every((k) => phaseAgentsMap[k] === target[k])) {
        return preset.id;
      }
    }
    return 'custom';
  }

  async function persistQuickConfig(partial) {
    try {
      const res = await apiJson('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(partial),
      });
      if (res.config) {
        applyServerConfig(res.config, res.presets);
      }
    } catch {
      // Keep local state even if background save fails
    }
  }

  function applyServerConfig(config, presets) {
    if (Array.isArray(presets) && presets.length > 0) {
      state.presetsCatalog = presets;
    }
    if (!config) return;
    state.preset = config.preset || 'pattern-a';
    if (config.phaseAgents) {
      state.phaseAgents = { ...DEFAULT_PHASE_AGENTS, ...config.phaseAgents };
      savePhaseAgents(state.phaseAgents);
    }
    if (config.phaseEfforts) {
      state.phaseEfforts = { ...DEFAULT_PHASE_EFFORTS, ...config.phaseEfforts };
    }
    if (Array.isArray(config.projectRoots)) {
      state.projectRoots = [...config.projectRoots];
    }
    if (config.autopilot && typeof config.autopilot === 'object') {
      state.autopilot = {
        enabled: Boolean(config.autopilot.enabled),
        pauseAfter: Array.isArray(config.autopilot.pauseAfter) ? [...config.autopilot.pauseAfter] : ['discover', 'spec'],
        buildAll: config.autopilot.buildAll !== false,
      };
    }
    updatePipelineUI();
  }

  async function loadServerConfig() {
    try {
      const data = await apiJson('/api/config');
      applyServerConfig(data.config, data.presets);
    } catch {
      // Fall back to local defaults
    }
  }

  if (el.presetQuickSelect) {
    el.presetQuickSelect.addEventListener('change', async () => {
      const chosen = el.presetQuickSelect.value;
      if (chosen === 'custom') {
        openSettingsModal();
        return;
      }
      try {
        const res = await apiJson('/api/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ preset: chosen }),
        });
        applyServerConfig(res.config, res.presets);
        const found = (res.presets || []).find((p) => p.id === chosen);
        showToast(`Patrón activo: ${found ? found.name : chosen}`);
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  function renderSettingsModalContent() {
    const draft = state.settingsDraft;
    if (!draft) return;

    // 1. Preset cards
    el.settingsPresetGrid.innerHTML = '';
    for (const p of state.presetsCatalog) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `preset-card ${draft.preset === p.id ? 'active' : ''}`;
      const specA = (AGENT_META[p.phaseAgents.spec] || AGENT_META.opus).short;
      const buildA = (AGENT_META[p.phaseAgents.build] || AGENT_META.gemini).short;
      const auditA = (AGENT_META[p.phaseAgents.audit] || AGENT_META.opus).short;
      card.innerHTML = `
        <div class="preset-card-top">
          <span class="preset-card-name">${escapeHtml(p.name)}</span>
          <span class="badge ${p.id === 'pattern-a' ? 'factory' : ''}">${escapeHtml(p.badge || '')}</span>
        </div>
        <div class="preset-card-desc">${escapeHtml(p.description)}</div>
        <div class="preset-card-summary">
          <span class="badge">Spec: ${escapeHtml(specA)}</span>
          <span class="badge">Build: ${escapeHtml(buildA)}</span>
          <span class="badge">Audit: ${escapeHtml(auditA)}</span>
        </div>
      `;
      card.addEventListener('click', () => {
        draft.preset = p.id;
        draft.phaseAgents = { ...p.phaseAgents };
        draft.phaseEfforts = { ...p.phaseEfforts };
        renderSettingsModalContent();
      });
      el.settingsPresetGrid.appendChild(card);
    }

    // 2. 7-phase matrix
    el.settingsPhaseMatrix.innerHTML = '';
    for (const mode of PIPELINE_ORDER) {
      const row = document.createElement('div');
      row.className = 'phase-matrix-row';
      const curAgent = draft.phaseAgents[mode] || 'gemini';
      const curEffort = draft.phaseEfforts[mode] || 'medium';
      row.innerHTML = `
        <span class="phase-matrix-label">${escapeHtml(MODE_LABELS[mode] || mode)}</span>
        <select class="phase-matrix-select" data-matrix-agent="${mode}">
          <option value="gemini" ${curAgent === 'gemini' ? 'selected' : ''}>Gemini Pro (Neon / agy)</option>
          <option value="sonnet" ${curAgent === 'sonnet' ? 'selected' : ''}>Claude Sonnet</option>
          <option value="opus" ${curAgent === 'opus' ? 'selected' : ''}>Claude Opus</option>
        </select>
        <select class="phase-matrix-select" data-matrix-effort="${mode}">
          <option value="low" ${curEffort === 'low' ? 'selected' : ''}>Bajo</option>
          <option value="medium" ${curEffort === 'medium' ? 'selected' : ''}>Medio</option>
          <option value="high" ${curEffort === 'high' ? 'selected' : ''}>Alto</option>
          <option value="max" ${curEffort === 'max' ? 'selected' : ''}>Máximo</option>
        </select>
      `;
      row.querySelector('[data-matrix-agent]').addEventListener('change', (e) => {
        draft.phaseAgents[mode] = e.target.value;
        draft.preset = detectMatchingPreset(draft.phaseAgents);
        renderSettingsModalContent();
      });
      row.querySelector('[data-matrix-effort]').addEventListener('change', (e) => {
        draft.phaseEfforts[mode] = e.target.value;
      });
      el.settingsPhaseMatrix.appendChild(row);
    }

    // 3. Project roots
    el.settingsRootsList.innerHTML = '';
    if (!draft.projectRoots.length) {
      el.settingsRootsList.innerHTML = '<span class="field-hint" style="margin:0">Usando rutas automáticas por defecto (C:\\PROYECTOS, ~/Projects, etc.).</span>';
    } else {
      draft.projectRoots.forEach((rootPath, idx) => {
        const chip = document.createElement('span');
        chip.className = 'root-chip';
        chip.innerHTML = `<span>${escapeHtml(rootPath)}</span><button type="button" title="Quitar carpeta" aria-label="Quitar ${escapeHtml(rootPath)}">&times;</button>`;
        chip.querySelector('button').addEventListener('click', () => {
          draft.projectRoots.splice(idx, 1);
          renderSettingsModalContent();
        });
        el.settingsRootsList.appendChild(chip);
      });
    }

    // 4. Autopilot settings
    if (el.settingsAutopilotEnabled && draft.autopilot) {
      el.settingsAutopilotEnabled.checked = Boolean(draft.autopilot.enabled);
    }
    if (el.settingsAutopilotBuildAll && draft.autopilot) {
      el.settingsAutopilotBuildAll.checked = Boolean(draft.autopilot.buildAll);
    }
    if (el.settingsAutopilotPauses && draft.autopilot) {
      el.settingsAutopilotPauses.innerHTML = '';
      for (const phase of PIPELINE_ORDER.slice(0, -1)) {
        const label = document.createElement('label');
        label.className = 'autopilot-pause-chip';
        const checked = draft.autopilot.pauseAfter.includes(phase);
        label.innerHTML = `<input type="checkbox" ${checked ? 'checked' : ''} /><span>${escapeHtml(MODE_LABELS[phase])}</span>`;
        label.querySelector('input').addEventListener('change', (e) => {
          const set = new Set(draft.autopilot.pauseAfter);
          if (e.target.checked) set.add(phase);
          else set.delete(phase);
          draft.autopilot.pauseAfter = Array.from(set);
        });
        el.settingsAutopilotPauses.appendChild(label);
      }
    }
  }

  async function openSettingsModal() {
    if (!state.presetsCatalog.length) {
      await loadServerConfig();
    }
    state.settingsDraft = {
      preset: state.preset,
      phaseAgents: { ...state.phaseAgents },
      phaseEfforts: { ...state.phaseEfforts },
      projectRoots: [...state.projectRoots],
      autopilot: {
        enabled: Boolean(state.autopilot.enabled),
        pauseAfter: [...(state.autopilot.pauseAfter || [])],
        buildAll: Boolean(state.autopilot.buildAll),
      },
    };
    renderSettingsModalContent();
    el.modalSettings.classList.remove('hidden');
  }

  if (el.settingsAutopilotEnabled) {
    el.settingsAutopilotEnabled.addEventListener('change', () => {
      if (state.settingsDraft && state.settingsDraft.autopilot) {
        state.settingsDraft.autopilot.enabled = el.settingsAutopilotEnabled.checked;
      }
    });
  }

  if (el.settingsAutopilotBuildAll) {
    el.settingsAutopilotBuildAll.addEventListener('change', () => {
      if (state.settingsDraft && state.settingsDraft.autopilot) {
        state.settingsDraft.autopilot.buildAll = el.settingsAutopilotBuildAll.checked;
      }
    });
  }

  if (el.btnAutopilotToggle) {
    el.btnAutopilotToggle.addEventListener('click', async () => {
      const nextEnabled = !state.autopilot.enabled;
      if (!nextEnabled) cancelAutopilotCountdown();
      state.autopilot.enabled = nextEnabled;
      updatePipelineUI();
      await persistQuickConfig({ autopilot: state.autopilot });
      showToast(
        nextEnabled
          ? `⚡ Autopilot activado (pausa tras: ${(state.autopilot.pauseAfter || []).join(', ') || 'ninguna'})`
          : 'Autopilot desactivado.'
      );
    });
  }

  /* ========================
     HERDR-STYLE SESSION TABS & MISSION CONTROL GRID (Alt+G)
     ======================== */
  function ensureOpenTab(workspacePath) {
    if (!workspacePath) return;
    if (!state.openTabs.includes(workspacePath)) {
      state.openTabs.push(workspacePath);
      saveOpenTabs(state.openTabs);
    }
  }

  function removeOpenTabWithoutSwitch(workspacePath) {
    if (!workspacePath) return;
    const idx = state.openTabs.indexOf(workspacePath);
    if (idx !== -1) {
      state.openTabs.splice(idx, 1);
      saveOpenTabs(state.openTabs);
    }
    state.unseenDoneWorkspaces.delete(workspacePath);
  }

  function pruneStaleOpenTabs() {
    if (!state.workspaces.length || !state.openTabs.length) return;
    const known = new Set();
    if (state.activeWorkspace) known.add(state.activeWorkspace);
    for (const ws of state.workspaces) {
      known.add(ws.path);
      if (Array.isArray(ws.worktrees)) {
        for (const wt of ws.worktrees) known.add(wt.path);
      }
    }
    for (const r of state.allRunsList || []) {
      if (r && r.workspace && r.status === 'running') known.add(r.workspace);
    }
    const nextTabs = state.openTabs.filter((p) => known.has(p));
    if (nextTabs.length !== state.openTabs.length) {
      state.openTabs = nextTabs;
      saveOpenTabs(state.openTabs);
      renderSessionTabs();
      if (state.gridOpen) renderMissionGrid({ forceRebuild: true });
    }
  }

  function closeOpenTab(workspacePath) {
    const idx = state.openTabs.indexOf(workspacePath);
    if (idx === -1) return;
    state.openTabs.splice(idx, 1);
    saveOpenTabs(state.openTabs);
    state.unseenDoneWorkspaces.delete(workspacePath);
    renderSessionTabs();
    if (state.gridOpen) renderMissionGrid({ forceRebuild: true });
    if (state.activeWorkspace === workspacePath && state.openTabs.length > 0) {
      const next = state.openTabs[Math.min(idx, state.openTabs.length - 1)];
      selectWorkspace(next);
    }
  }

  function getLatestRunForWorkspace(workspacePath) {
    return (state.allRunsList || []).find((r) => r.workspace === workspacePath) || null;
  }

  function getWorkspaceVitalState(workspacePath) {
    const activeRun = state.activeRunsByWorkspace.get(workspacePath);
    if (activeRun) {
      return { status: 'working', label: `Trabajando · ${activeRun.mode}`, run: activeRun };
    }
    const latest = getLatestRunForWorkspace(workspacePath);
    if (latest && latest.status === 'failed') {
      return { status: 'failed', label: `Error · ${latest.mode}`, run: latest };
    }
    if (state.unseenDoneWorkspaces.has(workspacePath) || (latest && latest.status === 'completed' && workspacePath !== state.activeWorkspace)) {
      return { status: 'done', label: latest ? `Listo · ${latest.mode}` : 'Listo', run: latest };
    }
    return { status: 'idle', label: 'Inactivo', run: latest };
  }

  function getTabLabelInfo(workspacePath) {
    const found = findWorkspaceEntry(workspacePath);
    if (found && found.parent) {
      return {
        title: `${found.parent.name} · ${found.workspace.branch || found.workspace.name}`,
        branch: found.workspace.branch || found.workspace.name,
        isWorktree: true,
      };
    }
    if (found && found.workspace) {
      return {
        title: found.workspace.name,
        branch: found.workspace.branch || '',
        isWorktree: false,
      };
    }
    return {
      title: workspacePath.split(/[\\/]/).pop() || workspacePath,
      branch: '',
      isWorktree: false,
    };
  }

  function renderSessionTabs() {
    if (!el.sessionTabsList) return;
    el.sessionTabsList.innerHTML = '';

    const tabs = [...state.openTabs];
    if (state.activeWorkspace && !tabs.includes(state.activeWorkspace)) {
      tabs.unshift(state.activeWorkspace);
    }

    for (const wsPath of tabs) {
      const info = getTabLabelInfo(wsPath);
      const vital = getWorkspaceVitalState(wsPath);
      const tab = document.createElement('div');
      tab.className = `session-tab ${!state.gridOpen && wsPath === state.activeWorkspace ? 'active' : ''}`;
      tab.setAttribute('role', 'tab');
      tab.title = `${info.title}${info.branch ? ` (${info.branch})` : ''} — ${vital.label}\n${wsPath}`;
      tab.innerHTML = `
        <span class="status-dot is-${vital.status}"></span>
        <span class="session-tab-title">${escapeHtml(info.title)}</span>
        ${tabs.length > 1 ? '<button type="button" class="session-tab-close" title="Cerrar pestaña" aria-label="Cerrar pestaña">&times;</button>' : ''}
      `;
      tab.addEventListener('click', (e) => {
        if (e.target.closest('.session-tab-close')) return;
        selectWorkspace(wsPath);
      });
      const closeBtn = tab.querySelector('.session-tab-close');
      if (closeBtn) {
        closeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          closeOpenTab(wsPath);
        });
      }
      el.sessionTabsList.appendChild(tab);
    }
  }

  function setMissionGridOpen(open) {
    state.gridOpen = Boolean(open);
    el.missionGridView.classList.toggle('hidden', !state.gridOpen);
    el.activeSessionView.classList.toggle('hidden', state.gridOpen);
    if (el.btnToggleGrid) el.btnToggleGrid.classList.toggle('is-active', state.gridOpen);
    if (el.btnTabBarGrid) el.btnTabBarGrid.classList.toggle('is-active', state.gridOpen);
    renderSessionTabs();
    if (state.gridOpen) {
      refreshRunsStatus().then(() => renderMissionGrid({ forceRebuild: true }));
    }
  }

  function renderMissionGrid(options = {}) {
    if (!el.missionGridCards) return;
    const forceRebuild = Boolean(options && options.forceRebuild);
    const candidateSet = new Set(state.openTabs);
    if (state.activeWorkspace) candidateSet.add(state.activeWorkspace);
    for (const r of state.allRunsList || []) {
      if (r && r.workspace) candidateSet.add(r.workspace);
    }

    const items = Array.from(candidateSet).map((wsPath) => ({
      path: wsPath,
      info: getTabLabelInfo(wsPath),
      vital: getWorkspaceVitalState(wsPath),
    }));

    const orderWeight = { working: 0, failed: 1, done: 2, idle: 3 };
    items.sort((a, b) => (orderWeight[a.vital.status] ?? 9) - (orderWeight[b.vital.status] ?? 9));

    const visible = items.filter((item) => {
      if (state.gridFilter === 'all') return true;
      if (state.gridFilter === 'done') return item.vital.status === 'done' || item.vital.status === 'failed';
      return item.vital.status === state.gridFilter;
    });

    const gridSig = `${state.gridFilter}::${visible
      .map((i) => `${i.path}|${i.vital.status}|${i.vital.label}|${i.vital.run ? i.vital.run.runId : ''}`)
      .join('||')}`;

    const computePreview = (wsPath, run) => {
      const history = loadChatHistory(wsPath);
      const lastMsg = history.length ? history[history.length - 1] : null;
      return (
        (run && run.previewTail) ||
        (lastMsg && (lastMsg.content || lastMsg.logs) ? String(lastMsg.content || lastMsg.logs).trim().slice(-280) : '') ||
        'Sin actividad reciente en esta sesión.'
      );
    };

    // If card structure/status hasn't changed, update previews in-place to preserve scroll and text selection
    if (!forceRebuild && gridSig === state.lastGridStructureSig && visible.length > 0) {
      const existingCards = el.missionGridCards.querySelectorAll('.mg-card');
      if (existingCards.length === visible.length) {
        visible.forEach((item, idx) => {
          const pre = existingCards[idx].querySelector('.mg-card-preview');
          if (!pre) return;
          const nextText = computePreview(item.path, item.vital.run);
          if (pre.textContent !== nextText) {
            pre.textContent = nextText;
          }
        });
        return;
      }
    }

    state.lastGridStructureSig = gridSig;
    el.missionGridCards.innerHTML = '';
    if (!visible.length) {
      el.missionGridCards.innerHTML = '<div class="empty-hint">No hay sesiones en este estado. Selecciona proyectos en la barra lateral para abrir pestañas.</div>';
      return;
    }

    for (const item of visible) {
      const { path: wsPath, info, vital } = item;
      const run = vital.run;
      const agentMeta = run && AGENT_META[run.agent] ? AGENT_META[run.agent] : null;
      const preview = computePreview(wsPath, run);

      const card = document.createElement('article');
      card.className = `mg-card is-${vital.status}`;
      card.dataset.mgPath = wsPath;
      card.innerHTML = `
        <div class="mg-card-top">
          <div class="mg-card-title-wrap">
            <div class="mg-card-title">${escapeHtml(info.title)}</div>
            <div class="mg-card-branch">${escapeHtml(info.branch || wsPath)}</div>
          </div>
          <span class="mg-status-pill is-${vital.status}">
            <span class="status-dot is-${vital.status}"></span>
            <span>${escapeHtml(vital.label)}</span>
          </span>
        </div>
        <div class="mg-card-meta">
          ${info.isWorktree ? '<span class="badge worktree">worktree</span>' : '<span class="badge">proyecto</span>'}
          ${agentMeta ? `<span class="badge">${escapeHtml(agentMeta.short)}</span>` : ''}
          ${run && run.effort ? `<span class="badge">${escapeHtml(EFFORT_LABELS[run.effort] || run.effort)}</span>` : ''}
        </div>
        <pre class="mg-card-preview">${escapeHtml(preview)}</pre>
        <div class="mg-card-footer">
          <span class="mg-card-branch" title="${escapeHtml(wsPath)}">${escapeHtml(wsPath)}</span>
          <div class="mg-card-actions">
            ${vital.status === 'working' && run ? '<button type="button" class="btn btn-danger btn-xs" data-mg-stop>Detener</button>' : ''}
            <button type="button" class="btn btn-secondary btn-xs" data-mg-open>Abrir</button>
          </div>
        </div>
      `;

      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-mg-stop]')) return;
        selectWorkspace(wsPath);
      });

      const stopBtn = card.querySelector('[data-mg-stop]');
      if (stopBtn && run) {
        stopBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          stopBtn.disabled = true;
          await fetch('/api/run/stop', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ runId: run.runId }),
          }).catch(() => {});
          showToast(`Deteniendo ${info.title}…`);
          setTimeout(() => refreshRunsStatus(), 400);
        });
      }

      el.missionGridCards.appendChild(card);
    }
  }

  if (el.btnToggleGrid) {
    el.btnToggleGrid.addEventListener('click', () => setMissionGridOpen(!state.gridOpen));
  }
  if (el.btnTabBarGrid) {
    el.btnTabBarGrid.addEventListener('click', () => setMissionGridOpen(!state.gridOpen));
  }
  if (el.missionGridFilters) {
    el.missionGridFilters.addEventListener('click', (e) => {
      const btn = e.target.closest('.mg-filter-btn');
      if (!btn) return;
      state.gridFilter = btn.dataset.mgFilter || 'all';
      el.missionGridFilters.querySelectorAll('.mg-filter-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderMissionGrid();
    });
  }

  if (el.btnOpenSettings) {
    el.btnOpenSettings.addEventListener('click', openSettingsModal);
  }

  if (el.btnSettingsPickRoot) {
    el.btnSettingsPickRoot.addEventListener('click', () => {
      pickFolderIntoInput(el.settingsNewRootInput, el.btnSettingsPickRoot);
    });
  }

  if (el.btnSettingsAddRoot) {
    el.btnSettingsAddRoot.addEventListener('click', () => {
      const val = el.settingsNewRootInput.value.trim();
      if (!val || !state.settingsDraft) return;
      if (!state.settingsDraft.projectRoots.includes(val)) {
        state.settingsDraft.projectRoots.push(val);
        renderSettingsModalContent();
      }
      el.settingsNewRootInput.value = '';
    });
  }

  if (el.btnSaveSettings) {
    el.btnSaveSettings.addEventListener('click', async () => {
      if (!state.settingsDraft) return;
      el.btnSaveSettings.disabled = true;
      try {
        const res = await apiJson('/api/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(state.settingsDraft),
        });
        applyServerConfig(res.config, res.presets);
        if (res.state && Array.isArray(res.state.workspaces)) {
          state.workspaces = res.state.workspaces;
          state.basePaths = res.state.basePaths || state.basePaths;
          renderWorkspaces();
          renderBasePathsDatalist();
        }
        el.modalSettings.classList.add('hidden');
        showToast('Configuración guardada.');
      } catch (err) {
        showToast(err.message);
      } finally {
        el.btnSaveSettings.disabled = false;
      }
    });
  }

  // Draggable Resizable Layout Splitters (Sidebar <-> Main <-> Inspector)
  function loadLayoutWidths() {
    try {
      const saved = JSON.parse(localStorage.getItem('ai-factory:layout-widths') || '{}');
      return {
        sidebar: Number(saved.sidebar) || DEFAULT_LAYOUT_WIDTHS.sidebar,
        inspector: Number(saved.inspector) || DEFAULT_LAYOUT_WIDTHS.inspector,
      };
    } catch {
      return { ...DEFAULT_LAYOUT_WIDTHS };
    }
  }

  function applyLayoutWidths(widths) {
    const sb = Math.min(480, Math.max(62, Math.round(widths.sidebar || DEFAULT_LAYOUT_WIDTHS.sidebar)));
    const ins = Math.min(780, Math.max(48, Math.round(widths.inspector || DEFAULT_LAYOUT_WIDTHS.inspector)));
    el.appShell.style.setProperty('--sidebar-width', `${sb}px`);
    el.appShell.style.setProperty('--inspector-width', `${ins}px`);
    el.sidebar.classList.toggle('is-compact', sb < 145);
    el.inspector.classList.toggle('is-compact', ins < 185);
    if (ins >= 220) {
      state.lastExpandedInspectorWidth = ins;
    }
    return { sidebar: sb, inspector: ins };
  }

  function saveLayoutWidths(widths) {
    try {
      localStorage.setItem('ai-factory:layout-widths', JSON.stringify(widths));
    } catch {
      // Ignore storage quota errors
    }
  }

  function attachSplitter(splitterEl, side) {
    if (!splitterEl) return;

    splitterEl.addEventListener('dblclick', () => {
      const current = loadLayoutWidths();
      current[side] = DEFAULT_LAYOUT_WIDTHS[side];
      const clamped = applyLayoutWidths(current);
      saveLayoutWidths(clamped);
      showToast(`Ancho de ${side === 'sidebar' ? 'proyectos' : 'artefactos'} restaurado.`);
    });

    splitterEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      splitterEl.setPointerCapture(e.pointerId);
      splitterEl.classList.add('is-dragging');
      document.body.classList.add('is-resizing');

      const startX = e.clientX;
      const startWidths = loadLayoutWidths();
      let latest = { ...startWidths };

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        if (side === 'sidebar') {
          latest.sidebar = startWidths.sidebar + dx;
        } else {
          latest.inspector = startWidths.inspector - dx;
        }
        latest = applyLayoutWidths(latest);
      };

      const onUp = () => {
        splitterEl.classList.remove('is-dragging');
        document.body.classList.remove('is-resizing');
        splitterEl.removeEventListener('pointermove', onMove);
        splitterEl.removeEventListener('pointerup', onUp);
        splitterEl.removeEventListener('pointercancel', onUp);
        saveLayoutWidths(latest);
      };

      splitterEl.addEventListener('pointermove', onMove);
      splitterEl.addEventListener('pointerup', onUp);
      splitterEl.addEventListener('pointercancel', onUp);
    });
  }

  applyLayoutWidths(loadLayoutWidths());
  attachSplitter(el.splitterLeft, 'sidebar');
  attachSplitter(el.splitterRight, 'inspector');

  // Phase Select & Pipeline Stepper
  el.modeSelect.addEventListener('change', updatePipelineUI);

  el.pipelineSteps.addEventListener('click', (e) => {
    const pill = e.target.closest('.step-pill');
    if (!pill) return;
    el.modeSelect.value = pill.dataset.mode;
    updatePipelineUI();
  });

  document.querySelectorAll('.welcome-phase-card[data-jump-mode]').forEach((card) => {
    card.addEventListener('click', () => {
      el.modeSelect.value = card.dataset.jumpMode;
      updatePipelineUI();
      el.promptInput.focus();
    });
  });

  el.btnNextPhase.addEventListener('click', () => {
    const nextMode = el.btnNextPhase.dataset.nextMode || computeRecommendedPhase(state.lastArtifacts);
    el.modeSelect.value = nextMode;
    updatePipelineUI();
    if (['plan', 'test-gen', 'build', 'qa', 'audit'].includes(nextMode)) {
      runFactoryPhase();
    } else {
      el.promptInput.focus();
      showToast(`Fase activa: ${MODE_LABELS[nextMode]}. Escribe tu requerimiento y envía.`);
    }
  });

  // File Attachment & Drag-and-Drop
  el.btnAttach.addEventListener('click', () => el.fileInput.click());
  el.fileInput.addEventListener('change', () => {
    uploadFiles(el.fileInput.files);
    el.fileInput.value = '';
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    el.dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      el.dropZone.classList.add('drag-over');
    });
  });

  ['dragleave', 'drop'].forEach((evt) => {
    el.dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (evt === 'drop' && e.dataTransfer && e.dataTransfer.files.length > 0) {
        uploadFiles(e.dataTransfer.files, 'soltado(s)');
      }
      if (evt === 'drop' || !el.dropZone.contains(e.relatedTarget)) {
        el.dropZone.classList.remove('drag-over');
      }
    });
  });

  el.promptInput.addEventListener('input', () => {
    el.promptInput.style.height = 'auto';
    el.promptInput.style.height = `${Math.min(el.promptInput.scrollHeight, 190)}px`;
  });

  el.promptInput.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!el.btnSend.disabled) runFactoryPhase();
    }
  });

  // Keyboard Shortcuts (Cmd+1..6, Cmd+Enter, Cmd+S, Alt+G, Esc)
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!el.modalConfirmProtected.classList.contains('hidden')) return;
      document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach((m) => m.classList.add('hidden'));
      state.afterBranchCreatedCallback = null;
      state.afterWorktreeCreatedCallback = null;
      dismissLongPasteBanner();
      return;
    }

    if (e.altKey && !e.metaKey && !e.ctrlKey && (e.code === 'KeyG' || e.key.toLowerCase() === 'g')) {
      const tag = document.activeElement && document.activeElement.tagName;
      const isEditable = tag === 'INPUT' || tag === 'TEXTAREA' || (document.activeElement && document.activeElement.isContentEditable);
      const openModal = document.querySelector('.modal-backdrop:not(.hidden)');
      if (!isEditable && !openModal) {
        e.preventDefault();
        setMissionGridOpen(!state.gridOpen);
      }
      return;
    }

    if (!(e.metaKey || e.ctrlKey)) return;

    if (e.key >= '1' && e.key <= '6') {
      const idx = Number(e.key) - 1;
      if (TAB_ORDER[idx]) {
        e.preventDefault();
        activateInspectorTab(TAB_ORDER[idx]);
      }
      return;
    }

    if (e.key === 'Enter' && document.activeElement !== el.promptInput) {
      const openModal = document.querySelector('.modal-backdrop:not(.hidden)');
      if (!openModal && !el.btnSend.disabled) {
        e.preventDefault();
        runFactoryPhase();
      }
      return;
    }

    if (e.key.toLowerCase() === 's') {
      const active = document.activeElement;
      if (active === el.intentEditor) {
        e.preventDefault();
        saveArtifact('intent', el.intentEditor.value, el.intentSaveStatus);
      } else if (active === el.specEditor) {
        e.preventDefault();
        saveArtifact('spec', el.specEditor.value, el.specSaveStatus);
      } else if (active === el.planEditor) {
        e.preventDefault();
        saveArtifact('plan', el.planEditor.value, el.planProgressLabel).then(refreshArtifacts);
      } else if (active === el.qaEditor) {
        e.preventDefault();
        saveArtifact('qa-report', el.qaEditor.value, el.qaSaveStatus);
      }
    }
  });

  el.btnSend.addEventListener('click', () => runFactoryPhase());
  el.btnStop.addEventListener('click', stopRunningPhase);

  el.btnClearChat.addEventListener('click', () => {
    if (!state.activeWorkspace) return;
    localStorage.removeItem(chatStorageKey(state.activeWorkspace));
    renderChatForWorkspace();
    showToast('Historial de chat limpiado.');
  });

  el.btnToggleInspector.addEventListener('click', () => {
    if (window.innerWidth <= 780) {
      el.inspector.classList.toggle('open');
    } else {
      el.appShell.classList.toggle('inspector-collapsed');
    }
  });

  el.btnToggleSidebar.addEventListener('click', () => {
    if (window.innerWidth <= 780) {
      el.sidebar.classList.toggle('open');
    } else {
      el.appShell.classList.toggle('sidebar-collapsed');
    }
  });

  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => activateInspectorTab(tab.dataset.tab));
  });

  // Artifact Preview / Edit Toggles
  document.querySelectorAll('[data-preview-toggle]').forEach((group) => {
    group.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      const key = group.dataset.previewToggle;
      state.artifactViews[key] = btn.dataset.view;
      syncArtifactViewMode(key);
      if (btn.dataset.view === 'edit') {
        el[`${key}Editor`].focus();
      }
    });
  });

  el.planViewSegmented.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    state.artifactViews.plan = btn.dataset.planView;
    syncArtifactViewMode('plan');
    if (btn.dataset.planView === 'edit') {
      el.planEditor.focus();
    }
  });

  el.btnRefreshArtifacts.addEventListener('click', async () => {
    if (el.btnRefreshArtifacts.classList.contains('is-spinning')) return;
    const hasDirty = Object.values(state.dirty).some(Boolean);
    const forceArtifacts =
      !hasDirty ||
      window.confirm('Tienes cambios sin guardar en los artefactos. ¿Sobrescribirlos con la versión en disco?');
    el.btnRefreshArtifacts.classList.add('is-spinning');
    try {
      await refreshWorkspaces({ keepActiveChat: true, forceArtifacts });
      showToast(
        state.activeWorkspace
          ? forceArtifacts
            ? 'Artefactos, Git y proyectos actualizados.'
            : 'Git y proyectos actualizados (se conservaron tus cambios sin guardar).'
          : 'Lista de proyectos actualizada.'
      );
    } catch (err) {
      showToast(err.message || 'No se pudo refrescar.');
    } finally {
      setTimeout(() => el.btnRefreshArtifacts.classList.remove('is-spinning'), 350);
    }
  });

  el.intentEditor.addEventListener('input', () => {
    state.dirty.intent = true;
    el.intentSaveStatus.textContent = 'Sin guardar';
  });
  el.specEditor.addEventListener('input', () => {
    state.dirty.spec = true;
    el.specSaveStatus.textContent = 'Sin guardar';
  });
  el.planEditor.addEventListener('input', () => {
    state.dirty.plan = true;
  });
  el.qaEditor.addEventListener('input', () => {
    state.dirty.qa = true;
    el.qaSaveStatus.textContent = 'Sin guardar';
  });

  el.btnSaveIntent.addEventListener('click', () => saveArtifact('intent', el.intentEditor.value, el.intentSaveStatus));
  el.btnSaveSpec.addEventListener('click', () => saveArtifact('spec', el.specEditor.value, el.specSaveStatus));
  el.btnSaveQa.addEventListener('click', () => saveArtifact('qa-report', el.qaEditor.value, el.qaSaveStatus));
  el.btnSavePlan.addEventListener('click', async () => {
    await saveArtifact('plan', el.planEditor.value, el.planProgressLabel);
    await refreshArtifacts();
  });

  // Delegated Copy Code Button Handler (Works in both Chat & Artifact Previews!)
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.copy-code-btn');
    if (!btn) return;
    const code = decodeURIComponent(btn.dataset.code || '');
    navigator.clipboard.writeText(code).then(() => {
      btn.innerHTML = '<svg width="12" height="12" aria-hidden="true"><use href="#icon-check"></use></svg><span>Copiado</span>';
      setTimeout(() => {
        btn.innerHTML = '<svg width="12" height="12" aria-hidden="true"><use href="#icon-copy"></use></svg><span>Copiar</span>';
      }, 1500);
    });
  });

  // Modals: Open Folder & Create Project
  async function pickFolderIntoInput(targetInput, triggerBtn) {
    const prevLabel = triggerBtn.textContent;
    triggerBtn.disabled = true;
    triggerBtn.textContent = 'Abriendo…';
    try {
      const data = await apiJson('/api/system/pick-folder', { method: 'POST' });
      if (!data.cancelled && data.path) {
        targetInput.value = data.path;
        targetInput.focus();
      }
    } catch (err) {
      showToast(err.message);
    } finally {
      triggerBtn.disabled = false;
      triggerBtn.textContent = prevLabel;
    }
  }

  el.btnPickOpenFolder.addEventListener('click', () => pickFolderIntoInput(el.openFolderPath, el.btnPickOpenFolder));
  el.btnPickNewBase.addEventListener('click', () => pickFolderIntoInput(el.newProjectBase, el.btnPickNewBase));

  el.btnOpenFolder.addEventListener('click', () => {
    el.modalOpenFolder.classList.remove('hidden');
    el.openFolderPath.focus();
  });

  el.btnNewProject.addEventListener('click', () => {
    el.modalNewProject.classList.remove('hidden');
    el.newProjectName.focus();
  });

  document.querySelectorAll('.modal-close').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.close).classList.add('hidden');
      state.afterBranchCreatedCallback = null;
      state.afterWorktreeCreatedCallback = null;
    });
  });

  el.formOpenFolder.addEventListener('submit', async (e) => {
    e.preventDefault();
    const targetPath = el.openFolderPath.value.trim();
    if (!targetPath) return;
    await selectWorkspace(targetPath);
    el.openFolderPath.value = '';
    el.modalOpenFolder.classList.add('hidden');
  });

  el.formNewProject.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = await apiJson('/api/workspaces/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          basePath: el.newProjectBase.value.trim(),
          name: el.newProjectName.value.trim(),
          stack: el.newProjectStack.value.trim(),
        }),
      });
      state.activeWorkspace = data.workspace.path;
      state.workspaces = data.state.workspaces || [];
      ensureOpenTab(state.activeWorkspace);
      renderWorkspaces();
      updateHeaderWorkspace();
      renderChatForWorkspace();
      await refreshArtifacts();
      el.newProjectName.value = '';
      el.newProjectStack.value = '';
      el.modalNewProject.classList.add('hidden');
      showToast(`Proyecto ${data.workspace.name} inicializado.`);
    } catch (err) {
      showToast(err.message);
    }
  });

  if (el.workspaceSearch) {
    el.workspaceSearch.addEventListener('input', () => {
      state.workspaceFilter = el.workspaceSearch.value;
      renderWorkspaces();
    });
  }

  // Bootstrap
  if (/Win/i.test(navigator.platform || navigator.userAgent || '')) {
    document.body.classList.add('is-win');
    el.btnPickOpenFolder.textContent = 'Explorador…';
    el.btnPickNewBase.textContent = 'Explorador…';
    if (el.btnSettingsPickRoot) el.btnSettingsPickRoot.textContent = 'Explorador…';
    el.openFolderPath.placeholder = 'C:\\Proyectos\\mi-proyecto';
    el.newProjectBase.placeholder = 'C:\\Proyectos';
    if (el.settingsNewRootInput) el.settingsNewRootInput.placeholder = 'Ej: D:\\MisProyectos';
    document.querySelectorAll('.welcome-shortcuts kbd').forEach((node) => {
      if (node.textContent === 'Cmd') node.textContent = 'Ctrl';
    });
    document.querySelectorAll('.inspector .tab[title]').forEach((tab) => {
      tab.title = tab.title.replace('Cmd+', 'Ctrl+');
    });
  }
  applyTheme(state.theme);
  updatePipelineUI();
  loadServerConfig().then(() => refreshWorkspaces()).catch((err) => showToast(err.message));
})();
