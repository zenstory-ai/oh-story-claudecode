// 明暗主题只是这台浏览器的阅读偏好：没选过就跟随系统，点过就记住。
const THEME_KEY = "story_dashboard_theme";
const SPEECH_VOICE_KEY = "story_dashboard_speech_voice";
const SPEECH_POSITION_KEY = "story_dashboard_speech_position";
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
let themeChoice = null;
try {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === "light" || saved === "dark") themeChoice = saved;
} catch {}

function effectiveTheme() {
  return themeChoice || (systemDark.matches ? "dark" : "light");
}

function applyTheme() {
  if (themeChoice) document.documentElement.dataset.theme = themeChoice;
  else delete document.documentElement.dataset.theme;
  const button = document.querySelector("#themeButton");
  if (!button) return;
  const label = effectiveTheme() === "dark" ? "切换到浅色" : "切换到深色";
  button.title = label;
  button.setAttribute("aria-label", label);
}

applyTheme();

const state = {
  workspace: null,
  activeView: "libraries",
  activeFile: null,
  originalContent: "",
  dirty: false,
  mode: "edit",
  restored: false,
  showLineNumbers: true,
  filter: "",
  loadingFile: false,
  saving: false,
  deleting: false,
  searching: false,
  searchResults: [],
  searchTruncation: null,
  searchSequence: 0,
  searchTimer: null,
  // 记住作者手动展开/收起过的目录，重绘文件树时不要把人正在翻的章节文件夹关掉
  expandedDirs: new Set(),
  revealTreePath: null,
  collapsedDirs: new Set(),
};

const elements = {
  workspaceName: document.querySelector("#workspaceName"),
  workspacePath: document.querySelector("#workspacePath"),
  connectionStatus: document.querySelector("#connectionStatus"),
  treeSearch: document.querySelector("#treeSearch"),
  libraryCount: document.querySelector("#libraryCount"),
  projectCount: document.querySelector("#projectCount"),
  fileCount: document.querySelector("#fileCount"),
  librariesBadge: document.querySelector("#librariesBadge"),
  projectsBadge: document.querySelector("#projectsBadge"),
  archiveTabs: [...document.querySelectorAll(".archive-tabs [role='tab']")],
  treePanel: document.querySelector("#treePanel"),
  treeLoading: document.querySelector("#treeLoading"),
  fileTree: document.querySelector("#fileTree"),
  refreshButton: document.querySelector("#refreshButton"),
  themeButton: document.querySelector("#themeButton"),
  mobileBackButton: document.querySelector("#mobileBackButton"),
  editorEmpty: document.querySelector("#editorEmpty"),
  editorWorkspace: document.querySelector("#editorWorkspace"),
  editorBody: document.querySelector("#editorBody"),
  editorContainer: document.querySelector("#editorContainer"),
  lineNumbersGutter: document.querySelector("#lineNumbersGutter"),
  lineNumbersButton: document.querySelector("#lineNumbersButton"),
  editorTitle: document.querySelector("#editorTitle"),
  nextChapter: document.querySelector("#nextChapter"),
  breadcrumbs: document.querySelector("#breadcrumbs"),
  dirtyStatus: document.querySelector("#dirtyStatus"),
  documentMeta: document.querySelector("#documentMeta"),
  editorInput: document.querySelector("#editorInput"),
  previewPane: document.querySelector("#previewPane"),
  modeButtons: [...document.querySelectorAll(".mode-switch button")],
  deleteButton: document.querySelector("#deleteButton"),
  saveButton: document.querySelector("#saveButton"),
  cursorPosition: document.querySelector("#cursorPosition"),
  encodingLabel: document.querySelector("#encodingLabel"),
  toastRegion: document.querySelector("#toastRegion"),
  conflictDialog: document.querySelector("#conflictDialog"),
  reloadConflictButton: document.querySelector("#reloadConflictButton"),
  truncationNotice: null,
};

const speech = {
  button: document.querySelector("#speechButton"),
  panel: document.querySelector("#speechPlayer"),
  play: document.querySelector("#speechPlay"),
  grip: document.querySelector("#speechGrip"),
  highlight: document.querySelector("#speechHighlight"),
  close: document.querySelector("#speechClose"),
  chapter: document.querySelector("#speechChapter"),
  title: document.querySelector("#speechTitle"),
  book: document.querySelector("#speechBook"),
  progress: document.querySelector("#speechProgress"),
  fill: document.querySelector("#speechFill"),
  time: document.querySelector("#speechTime"),
  rate: document.querySelector("#speechRate"),
  voice: document.querySelector("#speechVoice"),
  status: document.querySelector("#speechStatus"),
  settings: document.querySelector("#speechSettings"),
  audio: document.querySelector("#speechAudio"),
  file: null,
  request: null,
  url: null,
  timing: null,
  marks: [],
  marked: null,
  frame: 0,
  position: null,
  drag: null,
};

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function requestJson(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    setConnection("offline", "连接中断");
    throw new ApiError(0, "network_error", "无法连接本地 Dashboard 服务");
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw new ApiError(
      response.status,
      payload?.error?.code || "request_failed",
      payload?.error?.message || `请求失败（${response.status}）`,
    );
  }
  setConnection("online", "仅本机");
  return payload;
}

function setConnection(status, label) {
  elements.connectionStatus.dataset.state = status;
  elements.connectionStatus.querySelector("span:last-child").textContent = label;
}

function showToast(message, kind = "success") {
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.dataset.kind = kind;
  const text = document.createElement("p");
  text.textContent = message;
  toast.append(text);
  elements.toastRegion.append(toast);
  window.setTimeout(() => toast.remove(), 4200);
}

function formatNumber(value) {
  return new Intl.NumberFormat("zh-CN").format(value || 0);
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function countCharacters(content) {
  return [...content.replace(/\s/g, "")].length;
}

// textarea 的 value 永远是 LF：读盘时先归一化，写盘时再换回原文件的换行符，
// 否则 CRLF 稿件会被一次改动整篇重写，而且脏标记永远对不上、清不掉。
function detectEol(content) {
  let crlf = 0;
  let lf = 0;
  let cr = 0;
  for (let index = 0; index < content.length; index += 1) {
    if (content[index] === "\r") {
      if (content[index + 1] === "\n") {
        crlf += 1;
        index += 1;
      } else {
        cr += 1;
      }
    } else if (content[index] === "\n") {
      lf += 1;
    }
  }
  // 按 LF/CRLF 的主流风格回写；只有纯 CR 文件才保留 CR。一个粘贴进来的孤立 CR
  // 不能把每个 LF 都扩散成 CR，反过来也不能让 CRLF 稿件整篇变成 LF。
  if (crlf > lf) return "\r\n";
  if (lf > 0) return "\n";
  if (cr > 0) return "\r";
  return "\n";
}

function normalizeEol(content) {
  return content.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
}

function applyEol(content, eol) {
  return !eol || eol === "\n" ? content : content.replaceAll("\n", eol);
}

function formatEolLabel(eol) {
  if (eol === "\r\n") return "UTF-8 · CRLF";
  if (eol === "\r") return "UTF-8 · CR";
  return "UTF-8 · LF";
}

function activeEol() {
  return state.activeFile?.eol || "\n";
}

function currentByteSize() {
  return new TextEncoder().encode(applyEol(elements.editorInput.value, activeEol())).length;
}

function fileExtension(name) {
  const index = name.lastIndexOf(".");
  return index >= 0 ? name.slice(index + 1) : "";
}

function iconSvg(kind) {
  if (kind === "folder") {
    return `<svg class="tree-icon folder-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 6.5h6l2 2h9v10h-17z"></path></svg>`;
  }
  return `<svg class="tree-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.5h8l4 4v13H6z"></path><path d="M14 3.5v4h4M9 12h6M9 16h5"></path></svg>`;
}

function createTreeEntry(node, depth = 0) {
  const item = document.createElement("li");
  if (node.type === "directory") {
    const details = document.createElement("details");
    details.dataset.path = node.path;
    const shouldOpen =
      state.expandedDirs.has(node.path) ||
      (depth === 0 && !state.collapsedDirs.has(node.path));
    details.open = shouldOpen;
    // 只记录作者亲手的展开/收起；首层程序化展开不算偏好。
    let recorded = shouldOpen;
    details.addEventListener("toggle", () => {
      if (details.open === recorded) return;
      recorded = details.open;
      if (details.open) {
        state.expandedDirs.add(node.path);
        state.collapsedDirs.delete(node.path);
        if (!node.loaded && !node.loading) loadDirectory(node);
      } else {
        state.expandedDirs.delete(node.path);
        state.collapsedDirs.add(node.path);
      }
    });
    const summary = document.createElement("summary");
    summary.innerHTML = iconSvg("folder");
    const label = document.createElement("span");
    label.className = "tree-label";
    label.textContent = node.name;
    summary.append(label);
    details.append(summary);

    const list = document.createElement("ul");
    node.children.forEach((child) => {
      const childItem = createTreeEntry(child, depth + 1);
      if (childItem) list.append(childItem);
    });
    if (node.loading) {
      const loading = document.createElement("li");
      loading.className = "tree-inline-status";
      loading.textContent = "正在读取目录…";
      list.append(loading);
    } else if (node.loadError) {
      const retry = document.createElement("li");
      retry.className = "tree-inline-status";
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "目录加载失败，点击重试";
      button.addEventListener("click", () => loadDirectory(node));
      retry.append(button);
      list.append(retry);
    } else if (node.loaded && node.children.length === 0) {
      const empty = document.createElement("li");
      empty.className = "tree-inline-status";
      empty.textContent = "空目录";
      list.append(empty);
    }
    if (node.nextCursor && !node.loading) {
      const more = document.createElement("li");
      more.className = "tree-inline-status";
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "加载更多";
      button.addEventListener("click", () => loadDirectory(node, { append: true }));
      more.append(button);
      list.append(more);
    }
    details.append(list);
    item.append(details);
    if (shouldOpen && !node.loaded && !node.loading && !node.loadError && !node.loadQueued) {
      node.loadQueued = true;
      window.queueMicrotask(() => {
        node.loadQueued = false;
        if (!node.loaded && !node.loading && !node.loadError) loadDirectory(node);
      });
    }
    return item;
  }

  const button = document.createElement("button");
  button.type = "button";
  button.className = "file-row";
  button.dataset.path = node.path;
  button.dataset.active = String(state.activeFile?.path === node.path);
  button.disabled = !node.editable;
  button.title = node.editable ? node.path : `${node.path}（此文件类型只展示，不可编辑）`;
  button.innerHTML = iconSvg("file");

  const label = document.createElement("span");
  label.className = "tree-label";
  label.textContent = node.name;
  button.append(label);

  const extension = document.createElement("span");
  extension.className = "file-ext";
  extension.textContent = fileExtension(node.name);
  button.append(extension);
  if (node.editable) {
    button.addEventListener("click", () => openFile(node.path));
  }
  item.append(button);
  return item;
}

function mergeDirectoryEntries(node, entries, append) {
  if (!append) {
    node.children = entries;
    return;
  }
  const existingPaths = new Set(node.children.map((entry) => entry.path));
  node.children.push(...entries.filter((entry) => !existingPaths.has(entry.path)));
}

async function loadDirectory(node, { append = false } = {}) {
  if (node.loading) return;
  node.loading = true;
  node.loadError = "";
  renderTree();
  try {
    const cursor = append && node.nextCursor ? `&cursor=${encodeURIComponent(node.nextCursor)}` : "";
    const page = await requestJson(`/api/tree?path=${encodeURIComponent(node.path)}${cursor}`);
    mergeDirectoryEntries(node, page.entries, append);
    node.nextCursor = page.nextCursor;
    node.loaded = true;
  } catch (error) {
    node.loadError = error.message;
    showToast(error.message, "error");
  } finally {
    node.loading = false;
    renderLoadedFileCount();
    renderTree();
  }
}

function loadedFileCount() {
  const paths = new Set();
  function visit(node) {
    if (node.type === "file") {
      paths.add(node.path);
      return;
    }
    node.children.forEach(visit);
  }
  state.workspace?.libraries.forEach(visit);
  state.workspace?.projects.forEach(visit);
  return paths.size;
}

function renderLoadedFileCount() {
  if (!state.workspace) return;
  const count = loadedFileCount();
  elements.fileCount.textContent = count ? `${formatNumber(count)}+` : "按需";
  elements.fileCount.title = "文稿随目录展开按需加载，不预先遍历整个工作区";
}

// 只改当前高亮行，不重建整棵树——重建会把作者正在翻的目录全部收起
function syncActiveRow() {
  const activePath = state.activeFile?.path;
  elements.fileTree.querySelectorAll(".file-row").forEach((row) => {
    row.dataset.active = String(row.dataset.path === activePath);
  });
}

function revealCurrentRow() {
  const path = state.revealTreePath;
  if (!path || state.activeFile?.path !== path || !elements.treePanel.clientHeight) return;
  const row = elements.fileTree.querySelector('.file-row[data-active="true"]');
  if (row && row.getClientRects().length) {
    row.scrollIntoView({ block: "nearest", inline: "nearest" });
    state.revealTreePath = null;
    return;
  }
  // 筛选中或文稿属于另一个标签页时先不定位，切回来再接着做。
  if (state.filter.trim() || deduceViewForPath(path) !== state.activeView) return;
  // 首次加载和刷新都从第一页开始，只给通往当前文稿的目录补页。
  const containsPath = (node) => node.type === "directory" &&
    (node.path === "." || path.startsWith(`${node.path}/`));
  let parent = state.workspace?.[state.activeView].find(containsPath);
  while (parent?.loaded && !parent.loading && !parent.loadError) {
    const child = parent.children.find((entry) => entry.path === path || containsPath(entry));
    if (!child || child.path === path) {
      // 已加载到这一行却不可见，或整个目录翻完也没有这份文稿：放弃定位。
      if (child || !parent.nextCursor) state.revealTreePath = null;
      else loadDirectory(parent, { append: true });
      return;
    }
    parent = child;
  }
  if (!parent) state.revealTreePath = null;
}

function searchTruncationMessage() {
  const status = state.searchTruncation;
  if (!status) return "";
  const messages = [];
  if (status.byResults) {
    messages.push(
      `匹配结果超过 ${formatNumber(status.limits.maxResults)} 条，仅显示最先找到的部分，请输入更精确的文件名`,
    );
  }
  if (status.byNodes) {
    messages.push(
      `搜索达到 ${formatNumber(status.limits.maxNodes)} 个节点的扫描上限，后续目录尚未检查，请直接展开目标目录查找`,
    );
  }
  if (status.byDepth) {
    messages.push(
      `部分目录超过 ${formatNumber(status.limits.maxDepth)} 层，更深处未搜索；其他项目已继续搜索`,
    );
  }
  if (status.byReadError) {
    const paths = status.scanErrors.map((entry) => entry.path).filter(Boolean);
    const shown = paths.slice(0, 3).join("、") || "部分目录";
    const more = paths.length > 3 ? `等 ${formatNumber(paths.length)} 处` : "";
    messages.push(
      `${shown}${more}无法读取，搜索结果可能不完整。请检查目录访问权限或外挂盘挂载状态`,
    );
  }
  return messages.join("；");
}

function renderTree() {
  elements.fileTree.replaceChildren();
  elements.treeLoading.hidden = true;
  const query = state.filter.trim();
  const collection = query
    ? state.searchResults
    : state.workspace?.[state.activeView] || [];

  if (query && state.searching) {
    const message = document.createElement("div");
    message.className = "tree-message";
    const text = document.createElement("p");
    text.textContent = `正在搜索“${query}”…`;
    message.append(text);
    elements.fileTree.append(message);
    return;
  }

  if (!collection.length) {
    const message = document.createElement("div");
    message.className = "tree-message";
    const text = document.createElement("p");
    text.textContent = query
      ? state.searchTruncation
        ? `搜索未完成，暂时无法确认是否存在“${query}”`
        : `没有找到“${query}”`
      : state.activeView === "libraries"
        ? "工作区里还没有拆文库。运行拆文 skill 后，档案会出现在这里。"
        : "还没有识别到写作项目。长篇需包含正文、大纲、设定或追踪目录；短篇需包含正文.md，并同时包含小节大纲.md或设定.md。";
    message.append(text);
    elements.fileTree.append(message);
    const truncation = searchTruncationMessage();
    if (query && truncation) {
      const status = document.createElement("div");
      status.className = "tree-message";
      status.setAttribute("role", "status");
      const statusText = document.createElement("p");
      statusText.textContent = truncation;
      status.append(statusText);
      elements.fileTree.append(status);
    }
    return;
  }

  const list = document.createElement("ul");
  collection.forEach((node) => {
    const item = createTreeEntry(node);
    if (item) list.append(item);
  });
  const truncation = searchTruncationMessage();
  if (query && truncation) {
    const status = document.createElement("li");
    status.className = "tree-inline-status";
    status.setAttribute("role", "status");
    status.textContent = truncation;
    list.append(status);
  }
  elements.fileTree.append(list);
  if (state.revealTreePath) window.requestAnimationFrame(revealCurrentRow);
}

function truncationMessage(scanErrors = []) {
  const paths = scanErrors.map((entry) => entry.path).filter(Boolean);
  const shown = paths.slice(0, 3).join("、") || "部分目录";
  const more = paths.length > 3 ? `等 ${formatNumber(paths.length)} 处` : "";
  return `${shown}${more}无法读取，其中的文稿没有列出。请检查这些目录的访问权限和外挂盘挂载状态，恢复后刷新目录。`;
}

function renderTruncationNotice(limits, scanErrors) {
  if (!limits?.truncated) {
    elements.truncationNotice?.remove();
    elements.truncationNotice = null;
    return;
  }
  if (!elements.truncationNotice) {
    const notice = document.createElement("div");
    notice.id = "treeTruncationNotice";
    notice.className = "tree-message";
    notice.setAttribute("role", "status");
    notice.append(document.createElement("p"));
    elements.treePanel.insertBefore(notice, elements.fileTree);
    elements.truncationNotice = notice;
  }
  elements.truncationNotice.querySelector("p").textContent = truncationMessage(scanErrors);
}

function renderWorkspace() {
  const { workspace, stats, libraries, projects, limits, scanErrors } = state.workspace;
  elements.workspaceName.textContent = workspace.name;
  elements.workspacePath.textContent = workspace.path;
  elements.workspacePath.title = workspace.path;
  elements.libraryCount.textContent = formatNumber(stats.libraries);
  elements.projectCount.textContent = formatNumber(stats.projects);
  renderLoadedFileCount();
  elements.librariesBadge.textContent = formatNumber(libraries.length);
  elements.projectsBadge.textContent = formatNumber(projects.length);
  renderTruncationNotice(limits, scanErrors);
  renderTree();
}

async function loadWorkspace({ announce = false } = {}) {
  window.clearTimeout(state.searchTimer);
  state.searchSequence += 1;
  elements.treeLoading.hidden = false;
  elements.fileTree.replaceChildren();
  setConnection("", "连接中");
  try {
    state.workspace = await requestJson("/api/workspace");
    chapterDirectoryCache.clear();
    if (state.activeFile) void updateNextChapter();
    state.searchResults = [];
    state.searchTruncation = null;
    state.searching = Boolean(state.filter.trim());
    if (state.activeFile) {
      expandParentDirs(state.activeFile.path);
      state.revealTreePath = state.activeFile.path;
    }
    renderWorkspace();
    if (!state.restored) await restoreViewState();
    if (state.filter.trim()) scheduleSearch();
    if (announce) showToast("工作区目录已刷新");
  } catch (error) {
    elements.treeLoading.hidden = true;
    const message = document.createElement("div");
    message.className = "tree-message";
    const text = document.createElement("p");
    text.textContent = error.message;
    message.append(text);
    elements.fileTree.replaceChildren(message);
    showToast(error.message, "error");
  }
}

function confirmDiscard() {
  return !state.dirty || window.confirm("当前文稿还有未保存的修改。确定放弃并打开另一份文件吗？");
}

function setDirty(dirty) {
  state.dirty = dirty;
  elements.dirtyStatus.dataset.state = dirty ? "dirty" : "saved";
  elements.dirtyStatus.querySelector("span:last-child").textContent = dirty ? "待保存" : "已保存";
  syncActionAvailability();
}

function syncActionAvailability() {
  const busy = state.loadingFile || state.saving || state.deleting;
  elements.saveButton.disabled = busy || !state.dirty;
  elements.deleteButton.disabled = busy || !state.activeFile;
  speech.button.hidden = !isSpeechManuscript(state.activeFile?.path);
  speech.button.disabled = busy;
  updateSpeechButton();
}

function isSpeechManuscript(path = "") {
  const parts = path.split("/");
  const name = parts.pop();
  return name === "正文.md" || (parts.includes("正文") && /\.(md|txt)$/i.test(name));
}

function updateSpeechButton() {
  const current = state.activeFile;
  const isCurrent = Boolean(speech.file && current?.path === speech.file.path && current.version === speech.file.version);
  speech.button.setAttribute("aria-pressed", String(isCurrent));
}

function showSpeechStatus(message, state = "") {
  speech.status.textContent = message;
  speech.status.dataset.state = state;
  speech.status.hidden = !message;
  placeSpeechPlayer();
}

function placeSpeechPlayer(position = speech.position) {
  if (speech.panel.hidden) return null;
  if (!position) {
    delete speech.panel.dataset.positioned;
    const { left, top } = speech.panel.getBoundingClientRect();
    speech.panel.toggleAttribute("data-settings-below", top < 116);
    return { left, top };
  }
  const { width, height } = speech.panel.getBoundingClientRect();
  const margin = 8;
  const left = Math.max(margin, Math.min(position.left, window.innerWidth - width - margin));
  const top = Math.max(margin, Math.min(position.top, window.innerHeight - height - margin));
  speech.panel.style.setProperty("--speech-left", `${left}px`);
  speech.panel.style.setProperty("--speech-top", `${top}px`);
  speech.panel.dataset.positioned = "";
  speech.panel.toggleAttribute("data-settings-below", top < 116);
  return { left, top };
}

function saveSpeechPosition(position) {
  speech.position = position;
  try {
    if (position) localStorage.setItem(SPEECH_POSITION_KEY, JSON.stringify(position));
    else localStorage.removeItem(SPEECH_POSITION_KEY);
  } catch {}
}

function formatSpeechTime(seconds) {
  const total = Number.isFinite(seconds) ? Math.floor(seconds) : 0;
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function renderSpeechControls() {
  const { audio, fill, play, progress, status, time } = speech;
  const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
  const retry = status.dataset.state === "error";
  const playing = !audio.paused && !audio.ended;
  const label = retry ? "重试朗读" : playing ? "暂停" : "播放";
  play.disabled = !duration && !retry;
  play.dataset.playing = String(playing);
  play.setAttribute("aria-label", label);
  play.title = label;
  progress.disabled = !duration;
  progress.max = duration;
  progress.value = duration ? audio.currentTime : 0;
  fill.value = duration ? audio.currentTime / duration : 0;
  const timeText = `${formatSpeechTime(audio.currentTime)} / ${formatSpeechTime(duration)}`;
  if (time.textContent !== timeText) {
    time.textContent = timeText;
    progress.setAttribute("aria-valuetext", timeText);
  }
}

function speechCharacters(text) {
  return [...text.matchAll(/[\p{L}\p{N}]/gu)].map(({ 0: character, index }) => ({
    key: character.normalize("NFKC").toLowerCase(),
    startOffset: index,
    endOffset: index + character.length,
  }));
}

function clearSpeechHighlight() {
  cancelAnimationFrame(speech.frame);
  speech.marks = [];
  speech.marked = null;
  speech.highlight.hidden = true;
}

function prepareSpeechHighlight() {
  clearSpeechHighlight();
  if (!speech.timing || state.mode !== "preview" || state.dirty ||
      state.activeFile?.path !== speech.file?.path || state.activeFile?.version !== speech.file?.version ||
      !elements.previewPane.getClientRects().length) return;

  const duration = speech.audio.duration;
  if (!Number.isFinite(duration) || duration <= 0) return;
  const text = document.createTreeWalker(elements.previewPane, NodeFilter.SHOW_TEXT);
  const characters = [];
  const positions = new Map();
  let normalized = "";
  for (let node = text.nextNode(); node; node = text.nextNode()) {
    if (node.parentElement.closest("pre") || node.parentElement.textContent.trimStart().startsWith("<!--")) continue;
    for (const character of speechCharacters(node.data)) {
      positions.set(normalized.length, characters.length);
      characters.push({ ...character, node, position: normalized.length });
      normalized += character.key;
    }
  }

  const cues = speech.timing.cues.length ? speech.timing.cues : [{ start: 0, end: duration, text: speech.timing.text }];
  let cursor = 0;
  for (const cue of cues) {
    const spoken = speechCharacters(cue.text);
    if (!spoken.length || !characters[cursor]) continue;
    const match = normalized.indexOf(spoken.map(({ key }) => key).join(""), characters[cursor].position);
    const aligned = positions.get(match);
    if (aligned !== undefined) cursor = aligned;
    const step = (cue.end - cue.start) / spoken.length;
    for (const [index, { key }] of spoken.entries()) {
      if (characters[cursor]?.key !== key) {
        const nearby = characters.slice(cursor, cursor + 16).findIndex((character) => character.key === key);
        if (nearby < 0) continue;
        cursor += nearby;
      }
      speech.marks.push({ ...characters[cursor++], start: cue.start + index * step, end: cue.start + (index + 1) * step });
    }
  }
  paintSpeechHighlight();
}

function positionSpeechHighlight(follow = false) {
  const mark = speech.marked;
  const highlight = speech.highlight;
  if (!mark || !mark.node.isConnected) {
    highlight.hidden = true;
    return;
  }

  const range = document.createRange();
  range.setStart(mark.node, mark.startOffset);
  range.setEnd(mark.node, mark.endOffset);
  const pane = elements.previewPane.getBoundingClientRect();
  let rect = range.getBoundingClientRect();
  if (follow && pane.height) {
    const player = speech.panel.getBoundingClientRect();
    const overlaps = rect.right > player.left && rect.left < player.right;
    const bottom = overlaps && player.top > pane.top + pane.height / 2
      ? Math.min(pane.bottom, player.top)
      : pane.bottom;
    if (rect.top < pane.top + 16 || rect.bottom > bottom - 16) {
      elements.previewPane.scrollTop += rect.top - pane.top - (bottom - pane.top) / 3;
      rect = range.getBoundingClientRect();
    }
  }

  const left = Math.max(rect.left, pane.left);
  const top = Math.max(rect.top, pane.top);
  const width = Math.min(rect.right, pane.right) - left;
  const height = Math.min(rect.bottom, pane.bottom) - top;
  highlight.hidden = width <= 0 || height <= 0;
  if (highlight.hidden) return;
  highlight.style.setProperty("--speech-highlight-left", `${left}px`);
  highlight.style.setProperty("--speech-highlight-top", `${top}px`);
  highlight.style.setProperty("--speech-highlight-width", `${width}px`);
  highlight.style.setProperty("--speech-highlight-height", `${height}px`);
  highlight.dataset.character = range.toString();
}

function paintSpeechHighlight({ follow = !speech.audio.paused } = {}) {
  cancelAnimationFrame(speech.frame);
  if (!speech.marks.length) return;
  const seconds = speech.audio.currentTime;
  let left = 0;
  let right = speech.marks.length;
  while (left < right) {
    const middle = (left + right) >>> 1;
    if (speech.marks[middle].start <= seconds) left = middle + 1;
    else right = middle;
  }
  const selected = speech.marks[left - 1];
  const mark = selected?.end > seconds ? selected : null;
  if (speech.marked !== mark || follow && speech.audio.paused) {
    speech.marked = mark;
    positionSpeechHighlight(follow);
  }
  if (!speech.audio.paused && !speech.audio.ended) {
    speech.frame = requestAnimationFrame(() => paintSpeechHighlight());
  }
}

function clearSpeechAudio() {
  speech.request?.abort();
  speech.request = null;
  speech.timing = null;
  clearSpeechHighlight();
  if (speech.url) {
    URL.revokeObjectURL(speech.url);
    speech.url = null;
    speech.audio.pause();
    speech.audio.removeAttribute("src");
    speech.audio.load();
  }
  showSpeechStatus("");
  renderSpeechControls();
}

function closeSpeech() {
  clearSpeechAudio();
  speech.file = null;
  speech.panel.hidden = true;
  speech.settings.open = false;
  updateSpeechButton();
}

async function playSpeechAudio() {
  const url = speech.url;
  try {
    await speech.audio.play();
    if (speech.url === url) showSpeechStatus("");
  } catch (error) {
    if (error.name === "NotAllowedError" && speech.url === url) {
      showSpeechStatus("点击播放继续朗读。");
    }
  }
}

async function startSpeech(file, { resumeAt = 0, autoplay = true } = {}) {
  if (!file || !isSpeechManuscript(file.path)) return;
  clearSpeechAudio();
  const request = new AbortController();
  speech.file = { path: file.path, version: file.version, name: file.name, content: file.content };
  speech.request = request;
  speech.panel.hidden = false;
  const heading = file.content.match(/^(?:\uFEFF)?#[ \t]+(.+)$/m)?.[1];
  speech.title.textContent = heading || file.name.replace(/\.(md|txt)$/i, "").replaceAll("_", " ");
  const directories = file.path.split("/").slice(0, -1);
  const bodyIndex = directories.lastIndexOf("正文");
  speech.book.textContent = (bodyIndex >= 0 ? directories[bodyIndex - 1] : directories.at(-1))
    || state.workspace?.name || "正文";
  updateSpeechButton();
  showSpeechStatus("正在载入语音…");
  try {
    const options = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: file.path, expectedVersion: file.version, voice: speech.voice.value }),
      signal: request.signal,
    };
    const timing = fetch("/api/tts?format=timings", options)
      .then((response) => response.ok ? response.json() : null).catch(() => null);
    const response = await fetch("/api/tts", options);
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new Error(payload?.error?.message || "语音生成失败，请重试。");
    }
    const audio = await response.blob();
    if (speech.request !== request) return;
    const url = URL.createObjectURL(audio);
    speech.url = url;
    void timing.then((result) => {
      if (speech.url !== url || !result) return;
      speech.timing = result;
      prepareSpeechHighlight();
    });
    if (resumeAt > 0) {
      speech.audio.addEventListener("loadedmetadata", () => {
        if (speech.url !== url) return;
        speech.audio.currentTime = Math.min(resumeAt, Math.max(0, speech.audio.duration - 0.1));
        renderSpeechControls();
      }, { once: true, signal: request.signal });
    }
    speech.audio.src = url;
    speech.audio.playbackRate = Number(speech.rate.value);
    showSpeechStatus("");
    if (autoplay) await playSpeechAudio();
  } catch (error) {
    if (speech.request !== request) return;
    showSpeechStatus(error instanceof TypeError ? "无法连接工作台，请重试。" : error.message, "error");
    renderSpeechControls();
  } finally {
    if (speech.request === request) speech.request = null;
  }
}

function setSaving(saving) {
  state.saving = saving;
  elements.dirtyStatus.dataset.state = saving ? "saving" : state.dirty ? "dirty" : "saved";
  elements.dirtyStatus.querySelector("span:last-child").textContent = saving
    ? "保存中"
    : state.dirty
      ? "待保存"
      : "已保存";
  syncActionAvailability();
}

function renderBreadcrumbs(path) {
  elements.breadcrumbs.replaceChildren();
  path.split("/").forEach((part, index, parts) => {
    const label = document.createElement("span");
    label.textContent = part;
    elements.breadcrumbs.append(label);
    if (index < parts.length - 1) {
      const divider = document.createElement("i");
      divider.textContent = "／";
      elements.breadcrumbs.append(divider);
    }
  });
}

function updateDocumentMeta() {
  if (!state.activeFile) return;
  const content = elements.editorInput.value;
  elements.documentMeta.textContent = [
    formatBytes(currentByteSize()),
    `${formatNumber(countCharacters(content))} 字符`,
    fileExtension(state.activeFile.name).toUpperCase(),
  ].join("  ·  ");
}

function updateCursorPosition() {
  const content = elements.editorInput.value;
  const caret = elements.editorInput.selectionStart;
  const before = content.slice(0, caret);
  const lines = before.split("\n");
  updateActiveGutterLine(lines.length);
  elements.cursorPosition.textContent = `第 ${lines.length} 行，第 ${[...lines.at(-1)].length + 1} 列`;
}

function updateActiveGutterLine(currentLine) {
  const prevActive = elements.lineNumbersGutter.querySelector(".gutter-line.active");
  if (prevActive && prevActive.dataset.line === String(currentLine)) return;
  if (prevActive) prevActive.classList.remove("active");
  const target = elements.lineNumbersGutter.querySelector(`.gutter-line[data-line='${currentLine}']`);
  if (target) target.classList.add("active");
}

let lineMirror = null;
function getLineMirror() {
  if (!lineMirror) {
    lineMirror = document.createElement("div");
    lineMirror.className = "editor-line-mirror";
    document.body.appendChild(lineMirror);
  }
  return lineMirror;
}

function updateLineNumbers() {
  if (!state.showLineNumbers || elements.editorContainer.hidden) return;
  const input = elements.editorInput;
  const text = input.value;
  const lines = text.split("\n");
  const count = lines.length;

  const style = window.getComputedStyle(input);
  const mirror = getLineMirror();
  mirror.style.fontFamily = style.fontFamily;
  mirror.style.fontSize = style.fontSize;
  mirror.style.fontWeight = style.fontWeight;
  mirror.style.fontStyle = style.fontStyle;
  // 与 textarea 一样使用无单位行高，避免像素小数取整在长文中累积偏移。
  mirror.style.lineHeight = String(parseFloat(style.lineHeight) / parseFloat(style.fontSize));
  mirror.style.letterSpacing = style.letterSpacing;
  mirror.style.wordSpacing = style.wordSpacing;
  mirror.style.textTransform = style.textTransform;
  mirror.style.textIndent = style.textIndent;
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.wordBreak = style.wordBreak;
  mirror.style.overflowWrap = "break-word";
  mirror.style.tabSize = style.tabSize || "4";

  const padLeft = parseFloat(style.paddingLeft) || 0;
  const padRight = parseFloat(style.paddingRight) || 0;
  const innerWidth = input.clientWidth - padLeft - padRight;
  if (innerWidth <= 0) return;
  mirror.style.width = `${innerWidth}px`;

  mirror.innerHTML = lines.map((line) => `<div>${escapeHtml(line) || "&#8203;"}</div>`).join("");

  const caret = input.selectionStart || 0;
  const beforeCaret = text.slice(0, caret);
  const activeLineIndex = beforeCaret.split("\n").length - 1;

  elements.lineNumbersGutter.style.paddingTop = style.paddingTop;
  elements.lineNumbersGutter.style.paddingBottom = style.paddingBottom;
  elements.lineNumbersGutter.style.lineHeight = style.lineHeight;
  const children = mirror.children;
  const rows = document.createDocumentFragment();
  for (let i = 0; i < count; i++) {
    const isActive = i === activeLineIndex ? " active" : "";
    const row = document.createElement("div");
    row.className = `gutter-line${isActive}`;
    row.dataset.line = String(i + 1);
    row.textContent = String(i + 1);
    row.style.height = `${children[i].getBoundingClientRect().height}px`;
    rows.append(row);
  }
  elements.lineNumbersGutter.replaceChildren(rows);
  elements.lineNumbersGutter.scrollTop = input.scrollTop;
}

let lineNumbersFrame = null;
function scheduleLineNumbers() {
  if (lineNumbersFrame !== null) return;
  lineNumbersFrame = window.requestAnimationFrame(() => {
    lineNumbersFrame = null;
    updateLineNumbers();
  });
}

function setLineNumbersVisible(visible) {
  state.showLineNumbers = visible;
  elements.editorBody.classList.toggle("show-line-numbers", visible);
  elements.lineNumbersButton.setAttribute("aria-pressed", String(visible));
  scheduleLineNumbers();
  syncViewState();
}

function viewStateKey() {
  return `story_dashboard_view:${state.workspace.workspace.path}`;
}

function syncViewState() {
  if (!state.restored) return;
  const saved = {
    view: state.activeView,
    file: state.activeFile?.path || null,
    mode: state.mode,
    showLineNumbers: state.showLineNumbers,
  };
  try {
    localStorage.setItem(viewStateKey(), JSON.stringify(saved));
  } catch {}
  const url = new URL(window.location.href);
  url.searchParams.set("view", saved.view);
  if (saved.file) {
    url.searchParams.set("file", saved.file);
    url.searchParams.set("mode", saved.mode);
  } else {
    url.searchParams.delete("file");
    url.searchParams.delete("mode");
  }
  window.history.replaceState(null, "", url);
}

function readingPane() {
  return state.mode === "preview" ? elements.previewPane : elements.editorInput;
}

function saveReadingPosition() {
  if (!state.restored || !state.activeFile) return;
  const pane = readingPane();
  if (!pane.clientHeight) return;
  const position = { file: state.activeFile.path, mode: state.mode, top: pane.scrollTop };
  if (state.mode === "edit") {
    position.start = pane.selectionStart;
    position.end = pane.selectionEnd;
  }
  try { sessionStorage.setItem(viewStateKey(), JSON.stringify(position)); } catch {}
}

window.addEventListener("pagehide", saveReadingPosition);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") saveReadingPosition();
});

function restoreReadingPosition() {
  let position;
  try { position = JSON.parse(sessionStorage.getItem(viewStateKey())); } catch {}
  const file = state.activeFile;
  if (!file || position?.file !== file.path || position.mode !== state.mode) return;
  const pane = readingPane();
  // 等本次打开文稿的聚焦和行号布局完成，再恢复阅读位置。
  window.requestAnimationFrame(() => {
    if (state.activeFile !== file || readingPane() !== pane) return;
    if (state.mode === "edit" && Number.isInteger(position.start) && Number.isInteger(position.end)) {
      pane.setSelectionRange(position.start, position.end);
      updateCursorPosition();
    }
    if (Number.isFinite(position.top)) pane.scrollTop = position.top;
  });
}

async function restoreViewState() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(viewStateKey())) || {};
  } catch {}
  const params = new URLSearchParams(window.location.search);
  // 显式链接优先于这个工作区上次打开的文稿。
  const linked = ["view", "file", "mode"].some((key) => params.has(key));
  const file = linked ? params.get("file") : saved.file;
  const mode = (linked ? params.get("mode") : saved.mode) === "preview" ? "preview" : "edit";
  const requestedView = linked ? params.get("view") : saved.view;
  const defaultView = state.workspace.libraries.length ? "libraries" : "projects";
  const view = ["libraries", "projects"].includes(requestedView)
    ? requestedView
    : typeof file === "string" ? deduceViewForPath(file) : defaultView;
  setLineNumbersVisible(saved.showLineNumbers !== false);
  setMode(mode);
  if (typeof file === "string" && file) await openFile(file, { force: true });
  setActiveView(view);
  state.restored = true;
  restoreReadingPosition();
  syncViewState();
}

// 章号从文件名读取。区间细纲读到末章后，再跳到下一个已有的细纲。
function chapterNumbers(directory, name) {
  const match = directory.endsWith("/正文") || directory === "正文"
    ? /^第(\d+)章.*\.(?:md|txt)$/i.exec(name)
    : directory.endsWith("/大纲") || directory === "大纲"
      ? /^细纲_第(\d+)(?:[-–—~～至到]第?(\d+))?章.*\.(?:md|txt)$/i.exec(name)
      : null;
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2] || match[1]);
  return Number.isSafeInteger(end) && end >= start ? { start, end } : null;
}

const chapterDirectoryCache = new Map();

async function readChapterDirectory(directory) {
  const chapters = [];
  const params = new URLSearchParams({ path: directory });
  do {
    const page = await requestJson(`/api/tree?${params}`);
    for (const entry of page.entries) {
      const numbers = entry.editable && chapterNumbers(directory, entry.name);
      if (numbers) chapters.push({ ...numbers, path: entry.path, name: entry.name });
    }
    if (!page.nextCursor) break;
    params.set("cursor", page.nextCursor);
  } while (true);
  return chapters.sort((a, b) => a.start - b.start || a.end - b.end || a.name.localeCompare(b.name));
}

async function updateNextChapter() {
  const file = state.activeFile;
  const link = elements.nextChapter;
  link.hidden = true;
  if (!file) return;
  const directory = file.path.slice(0, file.path.lastIndexOf("/"));
  const current = chapterNumbers(directory, file.name);
  if (!current) return;
  let pending = chapterDirectoryCache.get(directory);
  if (!pending) {
    pending = readChapterDirectory(directory);
    chapterDirectoryCache.set(directory, pending);
  }
  let chapters;
  try {
    chapters = await pending;
  } catch {
    if (chapterDirectoryCache.get(directory) === pending) chapterDirectoryCache.delete(directory);
    return;
  }
  if (state.activeFile !== file || chapterDirectoryCache.get(directory) !== pending) return;
  const following = current.end + 1;
  const next = chapters.find((chapter) => chapter.start <= following && chapter.end >= following) ||
    chapters.find((chapter) => chapter.start > current.end);
  if (!next) {
    // 读到最后一章时不留缓存，下次打开能看到期间新写的章节。
    chapterDirectoryCache.delete(directory);
    return;
  }
  const params = new URLSearchParams({ file: next.path, mode: state.mode });
  link.href = `?${params}`;
  link.dataset.path = next.path;
  link.textContent = file.name.startsWith("细纲_") ? "下一章细纲" : "下一章正文";
  link.title = next.name;
  link.hidden = false;
}

function expandParentDirs(filePath) {
  if (!filePath) return;
  const parts = filePath.split("/");
  let current = "";
  // 工作区根本身是项目时，首层节点路径是 "."。
  state.expandedDirs.add(".");
  state.collapsedDirs.delete(".");
  for (let i = 0; i < parts.length - 1; i++) {
    current = current ? `${current}/${parts[i]}` : parts[i];
    state.expandedDirs.add(current);
    state.collapsedDirs.delete(current);
  }
}

function deduceViewForPath(filePath) {
  if (!state.workspace || !filePath) return state.activeView;
  const containsFile = ({ path }) => path === "." || filePath.startsWith(`${path}/`);
  if (state.workspace.libraries.some(containsFile)) {
    return "libraries";
  }
  if (state.workspace.projects.some(containsFile)) {
    return "projects";
  }
  return state.activeView;
}

async function openFile(path, { force = false, selection } = {}) {
  if (state.loadingFile || state.deleting || (!force && !confirmDiscard())) return;
  state.loadingFile = true;
  syncActionAvailability();
  elements.fileTree.setAttribute("aria-busy", "true");
  try {
    const file = await requestJson(`/api/file?path=${encodeURIComponent(path)}`);
    const normalized = normalizeEol(file.content);
    file.eol = detectEol(file.content);
    file.content = normalized;
    const sameFile = state.activeFile?.path === file.path;
    const { selectionStart, selectionEnd } = selection || elements.editorInput;
    state.activeFile = file;
    void updateNextChapter();
    state.originalContent = normalized;
    elements.editorInput.value = normalized;
    if (sameFile) {
      elements.editorInput.setSelectionRange(selectionStart, selectionEnd);
    } else {
      elements.editorInput.setSelectionRange(0, 0);
      // 两个阅读面板都要在下次显示时回到新文稿开头。
      delete elements.editorInput.dataset.documentPath;
      delete elements.previewPane.dataset.documentPath;
    }
    elements.editorTitle.textContent = file.name;
    if (elements.encodingLabel) {
      elements.encodingLabel.textContent = formatEolLabel(file.eol);
    }
    renderBreadcrumbs(file.path);
    setDirty(false);
    state.revealTreePath = file.path;
    expandParentDirs(file.path);
    setActiveView(deduceViewForPath(file.path));
    updateDocumentMeta();
    updateCursorPosition();
    elements.editorEmpty.hidden = true;
    elements.editorWorkspace.hidden = false;
    document.body.classList.add("document-open");
    setMode(state.mode);
    syncActiveRow();
    syncViewState();
    scheduleLineNumbers();
    if (state.mode === "edit") window.requestAnimationFrame(() => elements.editorInput.focus());
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    state.loadingFile = false;
    syncActionAvailability();
    elements.fileTree.removeAttribute("aria-busy");
  }
}

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function inlineMarkdown(value) {
  const codeSpans = [];
  let placeholderPrefix = "\u0000CODE";
  while (value.includes(placeholderPrefix)) {
    placeholderPrefix += "X";
  }
  const masked = value.replace(/`([^`]+)`/g, (_, code) => {
    const index = codeSpans.push(`<code>${code}</code>`) - 1;
    return `${placeholderPrefix}${index}\u0000`;
  });
  const formatted = masked
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_]+)__/g, "<strong>$1</strong>")
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>");
  return codeSpans.reduce(
    (result, html, index) => result.replace(`${placeholderPrefix}${index}\u0000`, () => html),
    formatted,
  );
}

function markdownTableCells(line) {
  const cells = [];
  let cell = "";
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === "\\" && (line[i + 1] === "\\" || line[i + 1] === "|")) {
      // 成对反斜线不转义后面的列分隔符；\| 在普通文字和代码中都是单元格内容。
      cell += line[i + 1] === "|" ? "|" : "\\\\";
      i++;
    } else if (char === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += char;
    }
  }
  if (!cells.length) return null;
  cells.push(cell.trim());
  if (!cells[0] && line.trimStart().startsWith("|")) cells.shift();
  if (!cells.at(-1) && line.trimEnd().endsWith("|")) cells.pop();
  return cells;
}

function markdownToSafeHtml(markdown) {
  const lines = escapeHtml(markdown).replaceAll("\r\n", "\n").split("\n");
  const output = [];
  let inCode = false;
  let codeLines = [];
  let codeStartLine = 1;
  let listType = null;

  const closeList = () => {
    if (listType) output.push(`</${listType}>`);
    listType = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    if (line.trim().startsWith("```")) {
      closeList();
      if (inCode) {
        output.push(`<div class="preview-code-block" data-line="${codeStartLine}"><pre><code>${codeLines.join("\n")}</code></pre></div>`);
        codeLines = [];
      } else {
        codeStartLine = lineNum;
      }
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (heading) {
      closeList();
      const level = heading[1].length;
      output.push(`<h${level} data-line="${lineNum}">${inlineMarkdown(heading[2])}</h${level}>`);
    } else if (unordered || ordered) {
      const nextType = unordered ? "ul" : "ol";
      if (listType !== nextType) {
        closeList();
        listType = nextType;
        output.push(`<${listType}>`);
      }
      output.push(`<li data-line="${lineNum}">${inlineMarkdown((unordered || ordered)[1])}</li>`);
    } else if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      closeList();
      output.push(`<hr data-line="${lineNum}">`);
    } else if (line.startsWith("&gt; ")) {
      closeList();
      output.push(`<blockquote data-line="${lineNum}">${inlineMarkdown(line.slice(5))}</blockquote>`);
    } else if (line.trim()) {
      closeList();
      const header = markdownTableCells(line);
      const divider = markdownTableCells(lines[i + 1] ?? "");
      if (header?.length && header.length === divider?.length
        && divider.every((cell) => /^:?-+:?$/.test(cell))) {
        const alignments = divider.map((cell) => cell.endsWith(":")
          ? (cell.startsWith(":") ? "center" : "right") : "left");
        const tableRow = (cells, tag, sourceLine) => `<tr>${header.map((_, column) =>
          `<${tag}${tag === "th" ? ' scope="col"' : ""} data-align="${alignments[column]}"${column === 0 ? ` data-line="${sourceLine}"` : ""}>${inlineMarkdown(cells[column] ?? "")}</${tag}>`,
        ).join("")}</tr>`;
        output.push(`<div class="preview-table" tabindex="0" role="region" aria-label="表格"><table><thead>${tableRow(header, "th", lineNum)}</thead><tbody>`);
        i++; // 分隔行只定义列格式，不显示为数据行。
        while (i + 1 < lines.length) {
          const nextLine = lines[i + 1];
          if (/^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|&gt;\s|```)/.test(nextLine)) break;
          const cells = markdownTableCells(nextLine);
          if (!cells?.length) break;
          i++;
          output.push(tableRow(cells, "td", i + 1));
        }
        output.push("</tbody></table></div>");
      } else {
        output.push(`<p data-line="${lineNum}">${inlineMarkdown(line)}</p>`);
      }
    } else {
      closeList();
    }
  }
  if (inCode) output.push(`<div class="preview-code-block" data-line="${codeStartLine}"><pre><code>${codeLines.join("\n")}</code></pre></div>`);
  closeList();
  return output.join("");
}

function setMode(mode) {
  state.mode = mode;
  if (!elements.nextChapter.hidden) {
    elements.nextChapter.href = `?${new URLSearchParams({ file: elements.nextChapter.dataset.path, mode: state.mode })}`;
  }
  elements.modeButtons.forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  });
  const previewing = mode === "preview";
  elements.editorContainer.hidden = previewing;
  elements.previewPane.hidden = !previewing;
  if (previewing) {
    elements.previewPane.innerHTML = markdownToSafeHtml(elements.editorInput.value);
  } else {
    window.requestAnimationFrame(() => elements.editorInput.focus());
  }
  const pane = previewing ? elements.previewPane : elements.editorInput;
  if (state.activeFile && pane.dataset.documentPath !== state.activeFile.path) {
    pane.dataset.documentPath = state.activeFile.path;
    pane.scrollTop = 0;
    pane.scrollLeft = 0;
  }
  scheduleLineNumbers();
  syncViewState();
  prepareSpeechHighlight();
}

async function saveFile() {
  if (!state.activeFile || !state.dirty || state.saving || state.deleting) return;
  // 请求发出前就把身份和正文快照下来：保存期间作者可能换文件、也可能接着敲字，
  // 收尾只允许写回这次真正送出去的那份，绝不能落到别的文稿头上。
  const file = state.activeFile;
  const sent = elements.editorInput.value;
  setSaving(true);
  try {
    const saved = await requestJson("/api/file", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: file.path,
        content: applyEol(sent, file.eol),
        expectedVersion: file.version,
      }),
    });
    file.mtimeMs = saved.mtimeMs;
    file.version = saved.version;
    file.size = saved.size;
    file.content = sent;
    showToast(`已保存《${file.name}》`);
    if (state.activeFile !== file) return;
    state.originalContent = sent;
    // 保存途中敲进来的字仍是未保存修改，不能被这次结果抹平成「已保存」
    setDirty(elements.editorInput.value !== sent);
    updateDocumentMeta();
  } catch (error) {
    if (state.activeFile !== file) {
      showToast(`《${file.name}》保存失败：${error.message}`, "error");
      return;
    }
    setDirty(true);
    if (error instanceof ApiError && error.status === 409) {
      // 对话框关闭把焦点还给编辑区时，浏览器会把光标重置到开头，先记下来。
      const { selectionStart, selectionEnd } = elements.editorInput;
      conflictSelection = { selectionStart, selectionEnd };
      elements.conflictDialog.showModal();
    } else {
      showToast(error.message, "error");
    }
  } finally {
    setSaving(false);
  }
}

async function deleteFile() {
  if (!state.activeFile || state.saving || state.deleting) return;
  const file = state.activeFile;
  const warning = state.dirty
    ? `《${file.name}》还有未保存修改。删除会永久移除磁盘文件并丢弃这些修改，且无法撤销。确定删除吗？`
    : `确定永久删除《${file.name}》吗？此操作无法撤销。`;
  if (!window.confirm(warning)) return;

  state.deleting = true;
  syncActionAvailability();
  try {
    await requestJson("/api/file", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: file.path,
        expectedVersion: file.version,
      }),
    });
    if (state.activeFile === file) {
      state.activeFile = null;
      state.originalContent = "";
      elements.editorInput.value = "";
      elements.editorWorkspace.hidden = true;
      elements.editorEmpty.hidden = false;
      document.body.classList.remove("document-open");
      setDirty(false);
      syncViewState();
    }
    await loadWorkspace();
    showToast(`已删除《${file.name}》`);
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    state.deleting = false;
    syncActionAvailability();
  }
}

async function searchWorkspace(query, sequence) {
  state.searching = true;
  renderTree();
  try {
    const result = await requestJson(
      `/api/search?q=${encodeURIComponent(query)}&scope=${encodeURIComponent(state.activeView)}`,
    );
    if (sequence !== state.searchSequence) return;
    state.searchResults = result.results;
    state.searchTruncation = result.truncated
      ? {
          ...(result.truncation || {
            byResults: true,
            byNodes: false,
            byDepth: false,
            byReadError: false,
          }),
          scanErrors: result.scanErrors || [],
          limits: result.limits,
        }
      : null;
  } catch (error) {
    if (sequence !== state.searchSequence) return;
    state.searchResults = [];
    state.searchTruncation = null;
    showToast(error.message, "error");
  } finally {
    if (sequence === state.searchSequence) {
      state.searching = false;
      renderTree();
    }
  }
}

function scheduleSearch() {
  window.clearTimeout(state.searchTimer);
  const query = state.filter.trim();
  state.searchSequence += 1;
  const sequence = state.searchSequence;
  if (!query) {
    state.searching = false;
    state.searchResults = [];
    state.searchTruncation = null;
    renderTree();
    return;
  }
  state.searching = true;
  renderTree();
  state.searchTimer = window.setTimeout(() => searchWorkspace(query, sequence), 180);
}

function setActiveView(view) {
  state.activeView = view;
  elements.archiveTabs.forEach((tab) => {
    const selected = tab.dataset.view === view;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
  });
  elements.treePanel.setAttribute(
    "aria-labelledby",
    view === "libraries" ? "librariesTab" : "projectsTab",
  );
  if (state.filter.trim()) {
    scheduleSearch();
  } else {
    renderTree();
  }
  syncViewState();
}

elements.archiveTabs.forEach((tab) => {
  tab.addEventListener("click", () => setActiveView(tab.dataset.view));
  tab.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    const direction = event.key === "ArrowRight" ? 1 : -1;
    const current = elements.archiveTabs.indexOf(event.currentTarget);
    const next = elements.archiveTabs.at(
      (current + direction + elements.archiveTabs.length) % elements.archiveTabs.length,
    );
    setActiveView(next.dataset.view);
    next.focus();
  });
});

elements.treeSearch.addEventListener("input", (event) => {
  state.filter = event.currentTarget.value;
  scheduleSearch();
});

elements.treeSearch.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.currentTarget.value = "";
    state.filter = "";
    scheduleSearch();
  }
});

elements.refreshButton.addEventListener("click", () => loadWorkspace({ announce: true }));

elements.themeButton.addEventListener("click", () => {
  themeChoice = effectiveTheme() === "dark" ? "light" : "dark";
  try {
    localStorage.setItem(THEME_KEY, themeChoice);
  } catch {}
  applyTheme();
});

systemDark.addEventListener("change", applyTheme);
elements.mobileBackButton.addEventListener("click", () => {
  saveReadingPosition();
  document.body.classList.remove("document-open");
  prepareSpeechHighlight();
  state.revealTreePath = state.activeFile?.path;
  window.requestAnimationFrame(() => {
    elements.treeSearch.focus({ preventScroll: true });
    revealCurrentRow();
  });
});
elements.nextChapter.addEventListener("click", (event) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (!state.saving) void openFile(elements.nextChapter.dataset.path);
});
try {
  const voice = localStorage.getItem(SPEECH_VOICE_KEY);
  if ([...speech.voice.options].some((option) => option.value === voice)) speech.voice.value = voice;
} catch {}

try {
  const position = JSON.parse(localStorage.getItem(SPEECH_POSITION_KEY));
  if (Number.isFinite(position?.left) && Number.isFinite(position.top)) speech.position = position;
} catch {}

speech.grip.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary || event.button !== 0) return;
  const { left, top } = speech.panel.getBoundingClientRect();
  speech.drag = { id: event.pointerId, x: event.clientX - left, y: event.clientY - top };
  speech.settings.open = false;
  speech.grip.dataset.dragging = "";
  speech.grip.setPointerCapture(event.pointerId);
});
speech.grip.addEventListener("pointermove", (event) => {
  if (speech.drag?.id !== event.pointerId) return;
  speech.position = placeSpeechPlayer({ left: event.clientX - speech.drag.x, top: event.clientY - speech.drag.y });
});
speech.grip.addEventListener("lostpointercapture", (event) => {
  if (speech.drag?.id !== event.pointerId) return;
  speech.drag = null;
  delete speech.grip.dataset.dragging;
  saveSpeechPosition(speech.position);
});
speech.grip.addEventListener("keydown", (event) => {
  if (event.key === "Home") {
    event.preventDefault();
    saveSpeechPosition(null);
    placeSpeechPlayer();
    return;
  }
  const delta = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, -12], ArrowDown: [0, 12] }[event.key];
  if (!delta) return;
  event.preventDefault();
  const { left, top } = speech.panel.getBoundingClientRect();
  saveSpeechPosition(placeSpeechPlayer({ left: left + delta[0], top: top + delta[1] }));
});
window.addEventListener("resize", () => {
  placeSpeechPlayer();
  positionSpeechHighlight();
});
elements.previewPane.addEventListener("scroll", () => positionSpeechHighlight());

speech.button.addEventListener("click", () => {
  const file = state.activeFile;
  if (!file) return;
  if (state.mode !== "preview" && !state.dirty) setMode("preview");
  const same = speech.file?.path === file.path && speech.file.version === file.version;
  if (same && (speech.url || speech.request)) {
    if (speech.url && speech.audio.paused) void playSpeechAudio();
    speech.play.focus();
  } else {
    void startSpeech(file);
  }
});
speech.chapter.addEventListener("click", async () => {
  const path = speech.file?.path;
  if (!path) return;
  if (state.activeFile?.path !== path || !document.body.classList.contains("document-open")) await openFile(path);
  if (state.activeFile?.path === path && !state.dirty) setMode("preview");
});
speech.close.addEventListener("click", () => {
  closeSpeech();
  if (!speech.button.hidden && speech.button.getClientRects().length) speech.button.focus();
});
speech.play.addEventListener("click", () => {
  if (speech.status.dataset.state === "error") void startSpeech(speech.file);
  else if (speech.audio.paused) void playSpeechAudio();
  else speech.audio.pause();
});
speech.voice.addEventListener("change", () => {
  try { localStorage.setItem(SPEECH_VOICE_KEY, speech.voice.value); } catch {}
  void startSpeech(speech.file, {
    resumeAt: speech.audio.ended ? 0 : speech.audio.currentTime,
    autoplay: !speech.url || !speech.audio.paused,
  });
});
document.addEventListener("pointerdown", (event) => {
  if (speech.settings.open && !speech.settings.contains(event.target)) speech.settings.open = false;
});
speech.settings.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !speech.settings.open) return;
  speech.settings.open = false;
  speech.settings.querySelector("summary").focus();
});

speech.rate.addEventListener("change", () => {
  speech.audio.playbackRate = Number(speech.rate.value);
});
speech.progress.addEventListener("input", () => {
  if (Number.isFinite(speech.audio.duration)) {
    speech.audio.currentTime = Number(speech.progress.value);
    renderSpeechControls();
    paintSpeechHighlight({ follow: true });
  }
});
for (const event of ["loadedmetadata", "timeupdate", "play", "pause", "ended", "emptied"]) {
  speech.audio.addEventListener(event, renderSpeechControls);
}
speech.audio.addEventListener("loadedmetadata", prepareSpeechHighlight);
for (const event of ["playing", "pause", "ended", "timeupdate"]) {
  speech.audio.addEventListener(event, () => paintSpeechHighlight());
}
speech.audio.addEventListener("seeked", () => paintSpeechHighlight({ follow: true }));
speech.audio.addEventListener("error", () => {
  if (!speech.url) return;
  showSpeechStatus("无法读取音频，请重试。", "error");
  renderSpeechControls();
});

elements.saveButton.addEventListener("click", saveFile);
elements.deleteButton.addEventListener("click", deleteFile);

elements.editorInput.addEventListener("input", () => {
  setDirty(elements.editorInput.value !== state.originalContent);
  updateDocumentMeta();
  updateCursorPosition();
  scheduleLineNumbers();
});

elements.editorInput.addEventListener("scroll", () => {
  elements.lineNumbersGutter.scrollTop = elements.editorInput.scrollTop;
}, { passive: true });

elements.lineNumbersButton.addEventListener("click", () => {
  setLineNumbersVisible(!state.showLineNumbers);
});

new ResizeObserver(scheduleLineNumbers).observe(elements.editorInput);
document.fonts.ready.then(scheduleLineNumbers);

["click", "keyup", "select"].forEach((eventName) => {
  elements.editorInput.addEventListener(eventName, updateCursorPosition);
});

elements.modeButtons.forEach((button) => {
  button.addEventListener("click", () => setMode(button.dataset.mode));
});

let conflictSelection;
elements.conflictDialog.addEventListener("close", () => {
  if (elements.conflictDialog.returnValue === "reload" && state.activeFile) {
    openFile(state.activeFile.path, { force: true, selection: conflictSelection });
  }
});

document.addEventListener("keydown", (event) => {
  const modifier = event.metaKey || event.ctrlKey;
  if (modifier && event.key.toLocaleLowerCase() === "s") {
    event.preventDefault();
    saveFile();
  }
  if (modifier && event.key.toLocaleLowerCase() === "k") {
    event.preventDefault();
    elements.treeSearch.focus();
    elements.treeSearch.select();
  }
});

window.addEventListener("beforeunload", (event) => {
  if (state.dirty) {
    event.preventDefault();
    event.returnValue = "";
  }
});

loadWorkspace();

window.addEventListener("load", () => {
  const desk = document.querySelector(".desk");
  const shell = document.querySelector(".app-shell");
  const divider = document.querySelector("#paneDivider");
  const panel = document.querySelector("#archivePanel");
  const key = "oh-story.directory-width-ratio";
  let ratio;
  try { ratio = Number(localStorage.getItem(key)); } catch {}
  if (ratio > 0 && ratio < 1) shell.style.setProperty("--directory-width", ratio * 100 + "%");

  function updateValue() {
    const width = desk.clientWidth;
    if (width <= 0 || !divider.offsetWidth) return;
    divider.setAttribute("aria-valuemin", Math.round(18000 / width));
    divider.setAttribute("aria-valuemax", Math.round(100 * (width - 330) / width));
    divider.setAttribute("aria-valuenow", Math.round(100 * panel.offsetWidth / width));
  }

  function resize(pixels) {
    const width = desk.clientWidth;
    ratio = Math.max(180, Math.min(width - 330, pixels)) / width;
    shell.style.setProperty("--directory-width", ratio * 100 + "%");
    updateValue();
  }

  function persist() {
    try { localStorage.setItem(key, String(ratio)); } catch {}
  }

  let grabOffset = 0;
  divider.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    grabOffset = event.clientX - divider.getBoundingClientRect().left;
    divider.setPointerCapture(event.pointerId);
    divider.dataset.dragging = "";
  });
  divider.addEventListener("pointermove", (event) => {
    if (divider.hasPointerCapture(event.pointerId)) {
      resize(event.clientX - desk.getBoundingClientRect().left - grabOffset);
    }
  });
  divider.addEventListener("lostpointercapture", () => {
    delete divider.dataset.dragging;
    if (ratio > 0) persist();
  });
  divider.addEventListener("keydown", (event) => {
    const step = event.shiftKey ? 64 : 16;
    const widths = { ArrowLeft: panel.offsetWidth - step, ArrowRight: panel.offsetWidth + step,
      Home: 180, End: desk.clientWidth - 330 };
    if (!Object.hasOwn(widths, event.key)) return;
    event.preventDefault();
    resize(widths[event.key]);
    persist();
  });
  new ResizeObserver(updateValue).observe(desk);
});
