// Py-num IDE - giao diện (renderer)
{
  'use strict';
  const api = window.pynum;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const basename = (p) => String(p).split(/[\\/]/).pop();
  const dirname = (p) => String(p).replace(/[\\/][^\\/]*$/, '');
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  let INFO = {}, S = {}, SEP = '/';
  let monaco = null, editor = null;
  const tabs = [];
  let active = null, tabSeq = 0, untitledSeq = 1;
  let treeData = [], selectedPath = null;
  const treeOpen = new Set();
  let currentRun = null;
  let trace = null, traceDecor = [], errDecor = [];
  let ghUser = null;
  let upd = { state: 'idle' };
  let lastPuzzle = -1;
  const join = (a, b) => a.replace(/[\\/]+$/, '') + SEP + b;

  // ================= Khởi động =================
  boot();
  async function boot() {
    hydrateIcons();
    INFO = await api.app.info();
    S = await api.settings.get();
    SEP = INFO.platform === 'win32' ? '\\' : '/';
    document.body.classList.add(INFO.platform === 'win32' ? 'win' : INFO.platform === 'darwin' ? 'mac' : 'linux');
    document.documentElement.dataset.theme = S.theme;
    document.documentElement.style.setProperty('--side', `${S.sidebarWidth}px`);
    document.documentElement.style.setProperty('--panel-h', `${S.panelHeight}px`);
    $('#sbVersion').textContent = `Py-num IDE ${INFO.version}`;
    bindUI();
    showWelcome();
    loadTree();
    api.fs.watch(S.workspace);
    api.fs.onChanged(() => loadTree());
    api.app.pythonVersion().then(showPython);
    refreshAccount();
    api.update.onEvent(onUpdateEvent);
    api.app.onBeforeClose(onBeforeClose);
    renderSync();
    window.MonacoEnvironment = { getWorkerUrl: () => 'monaco-worker.js' };
    window.require.config({ paths: { vs: '../node_modules/monaco-editor/min/vs' } });
    window.require(['vs/editor/editor.main'], () => { monaco = window.monaco; initEditor(); restoreSession(); });
  }

  function showPython(v) {
    const el = $('#sbPython');
    if (!v) { el.innerHTML = '<span style="color:var(--red)">Không tìm thấy Python</span>'; return; }
    el.textContent = `${v} · ${INFO.bundledPython ? 'kèm app' : 'của máy'}`;
  }

  // ================= Editor =================
  function initEditor() {
    monaco.editor.defineTheme('pynum-dark', {
      base: 'vs-dark', inherit: true,
      rules: [
        { token: 'keyword', foreground: 'f5c542' }, { token: 'string', foreground: '9ccf7a' },
        { token: 'number', foreground: 'ff9e64' }, { token: 'comment', foreground: '6b7280', fontStyle: 'italic' },
        { token: 'type', foreground: '5b9cff' }, { token: 'delimiter', foreground: 'a9b0bf' }, { token: 'identifier', foreground: 'e7e9ef' },
      ],
      colors: {
        'editor.background': '#101216', 'editor.lineHighlightBackground': '#171a21', 'editor.lineHighlightBorder': '#00000000',
        'editorLineNumber.foreground': '#454b58', 'editorLineNumber.activeForeground': '#c9ced8', 'editorCursor.foreground': '#f5c542',
        'editor.selectionBackground': '#2b4a7a99', 'editorIndentGuide.background1': '#21252e', 'editorIndentGuide.activeBackground1': '#3a404d',
        'editorWidget.background': '#1c1f27', 'editorWidget.border': '#272b35', 'editorSuggestWidget.background': '#1c1f27',
        'editorSuggestWidget.selectedBackground': '#27324a', 'editorGutter.background': '#101216', 'scrollbarSlider.background': '#ffffff12',
        'scrollbarSlider.hoverBackground': '#ffffff22', 'editorBracketMatch.background': '#f5c54222', 'editorBracketMatch.border': '#f5c54266',
      },
    });
    monaco.editor.defineTheme('pynum-light', {
      base: 'vs', inherit: true,
      rules: [
        { token: 'keyword', foreground: 'a86b00', fontStyle: 'bold' }, { token: 'string', foreground: '1f7a3a' },
        { token: 'number', foreground: 'c24d00' }, { token: 'comment', foreground: '8a8f99', fontStyle: 'italic' }, { token: 'type', foreground: '2563eb' },
      ],
      colors: {
        'editor.background': '#f6f6f3', 'editor.lineHighlightBackground': '#ecebe5', 'editor.lineHighlightBorder': '#00000000',
        'editorGutter.background': '#f6f6f3', 'editorCursor.foreground': '#c48f00', 'editorLineNumber.foreground': '#b3b5ba',
      },
    });
    editor = monaco.editor.create($('#editor'), {
      model: null, theme: S.theme === 'light' ? 'pynum-light' : 'pynum-dark',
      fontFamily: getComputedStyle(document.body).getPropertyValue('--mono'), fontSize: S.fontSize, fontLigatures: true,
      minimap: { enabled: S.minimap }, wordWrap: S.wordWrap ? 'on' : 'off', automaticLayout: true,
      tabSize: 4, insertSpaces: true, detectIndentation: false, scrollBeyondLastLine: false, smoothScrolling: true,
      cursorBlinking: 'smooth', cursorSmoothCaretAnimation: 'on', renderLineHighlight: 'all', padding: { top: 10, bottom: 10 },
      glyphMargin: true, bracketPairColorization: { enabled: true }, guides: { bracketPairs: 'active', indentation: true },
      fixedOverflowWidgets: true, renderWhitespace: 'selection', mouseWheelZoom: true, suggest: { showWords: true },
    });
    editor.onDidChangeCursorPosition((e) => { $('#sbPos').textContent = `Dòng ${e.position.lineNumber}, Cột ${e.position.column}`; });
    registerCompletions();
  }

  const KEYWORDS = ['False', 'None', 'True', 'and', 'as', 'assert', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield'];
  const BUILTINS = ['print', 'input', 'len', 'range', 'int', 'float', 'str', 'bool', 'list', 'dict', 'set', 'tuple', 'sum', 'min', 'max', 'abs', 'round', 'sorted', 'reversed', 'enumerate', 'zip', 'map', 'filter', 'open', 'type', 'isinstance', 'bin', 'hex', 'oct', 'ord', 'chr', 'any', 'all', 'pow', 'divmod'];
  const SNIPPETS = [
    ['for', 'for ${1:i} in range(${2:n}):\n\t${0:pass}', 'Vòng for với range'],
    ['fori', 'for ${1:x} in ${2:a}:\n\t${0:pass}', 'Duyệt từng phần tử'],
    ['while', 'while ${1:dieu_kien}:\n\t${0:pass}', 'Vòng while'],
    ['if', 'if ${1:dieu_kien}:\n\t${0:pass}', 'Câu lệnh if'],
    ['ifelse', 'if ${1:dieu_kien}:\n\t${2:pass}\nelse:\n\t${0:pass}', 'if … else'],
    ['def', 'def ${1:ten_ham}(${2:x}):\n\t${0:return x}', 'Định nghĩa hàm'],
    ['main', 'def main():\n\t${0:pass}\n\n\nif __name__ == "__main__":\n\tmain()', 'Hàm main'],
    ['inputint', '${1:n} = int(input(${2:"Nhập n: "}))', 'Nhập số nguyên'],
    ['inputlist', '${1:a} = list(map(int, input().split()))', 'Nhập dãy số trên một dòng'],
    ['class', 'class ${1:TenLop}:\n\tdef __init__(self${2:, x}):\n\t\t${0:self.x = x}', 'Định nghĩa lớp'],
    ['try', 'try:\n\t${1:pass}\nexcept ${2:Exception} as e:\n\t${0:print(e)}', 'Bắt lỗi'],
  ];
  function registerCompletions() {
    monaco.languages.registerCompletionItemProvider('python', {
      provideCompletionItems(model, position) {
        const w = model.getWordUntilPosition(position);
        const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: w.startColumn, endColumn: w.endColumn };
        const K = monaco.languages.CompletionItemKind;
        const Rule = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;
        return {
          suggestions: [
            ...KEYWORDS.map((k) => ({ label: k, kind: K.Keyword, insertText: k, range })),
            ...BUILTINS.map((b) => ({ label: b, kind: K.Function, insertText: `${b}($0)`, insertTextRules: Rule, range, detail: 'hàm có sẵn' })),
            ...SNIPPETS.map(([l, t, d]) => ({ label: l, kind: K.Snippet, insertText: t, insertTextRules: Rule, range, detail: d, sortText: '0' + l })),
          ],
        };
      },
    });
  }

  const langFor = (name) => {
    const ext = (String(name).split('.').pop() || '').toLowerCase();
    return { py: 'python', pyw: 'python', json: 'json', md: 'markdown', html: 'html', css: 'css', js: 'javascript', lua: 'lua', luau: 'lua' }[ext] || 'plaintext';
  };
  const isDirty = (t) => t.model.getAlternativeVersionId() !== t.saved;

  function newTab({ path = null, name = null, content = '', select = true, clean = false }) {
    const id = `t${++tabSeq}`;
    const nm = name || basename(path);
    const model = monaco.editor.createModel(content, langFor(nm), monaco.Uri.parse(`inmemory://pynum/${id}/${encodeURIComponent(nm)}`));
    const tab = { id, path, name: nm, model, saved: model.getAlternativeVersionId(), view: null };
    if (!path && !clean && content) tab.saved = -1;
    model.onDidChangeContent(() => onContentChange(tab));
    tabs.push(tab);
    if (select) activate(tab); else renderTabs();
    persistSession();
    return tab;
  }

  function activate(tab) {
    if (active && active !== tab && editor) active.view = editor.saveViewState();
    active = tab;
    editor.setModel(tab.model);
    if (tab.view) editor.restoreViewState(tab.view);
    $('#welcome').hidden = true;
    $('#runFile').textContent = tab.name;
    selectedPath = tab.path;
    renderTabs(); renderTree(); applyTraceDecor();
    editor.focus();
    persistSession();
  }

  function onContentChange(tab) {
    renderTabs();
    if (tab === active) clearErr();
    if (trace && trace.tab === tab) {
      $('#staleBar').hidden = tab.model.getAlternativeVersionId() === trace.version;
      applyTraceDecor();
    }
    if (S.autoSave && tab.path) autoSave(tab);
    persistSession();
  }
  const autoSaveTimers = new Map();
  function autoSave(tab) {
    clearTimeout(autoSaveTimers.get(tab.id));
    autoSaveTimers.set(tab.id, setTimeout(() => { if (tabs.includes(tab) && isDirty(tab)) saveTab(tab, false, true); }, 900));
  }

  function renderTabs() {
    const host = $('#tabs');
    host.innerHTML = tabs.map((t) => `<div class="tab ${t === active ? 'active' : ''} ${isDirty(t) ? 'dirty' : ''}" data-id="${t.id}" title="${esc(t.path || 'Chưa lưu')}">${icon(langFor(t.name) === 'python' ? 'py' : 'file')}<span>${esc(t.name)}</span><span class="x" data-close="${t.id}">${icon('close')}</span></div>`).join('');
    if (!tabs.length) showWelcome();
  }

  async function closeTab(tab) {
    if (isDirty(tab)) {
      const r = await modal({ title: `Lưu thay đổi trong “${tab.name}”?`, text: 'Nếu không lưu, thay đổi sẽ bị mất.', buttons: [{ label: 'Hủy', value: null, kind: 'ghost' }, { label: 'Không lưu', value: 'discard' }, { label: 'Lưu', value: 'save', kind: 'primary' }] });
      if (!r) return false;
      if (r === 'save' && !(await saveTab(tab))) return false;
    }
    const i = tabs.indexOf(tab);
    tabs.splice(i, 1);
    if (trace && trace.tab === tab) resetTrace();
    if (active === tab) {
      active = null;
      const next = tabs[Math.min(i, tabs.length - 1)];
      if (next) activate(next); else { editor.setModel(null); showWelcome(); }
    }
    tab.model.dispose();
    renderTabs(); persistSession();
    return true;
  }

  async function openFile(p) {
    const ex = tabs.find((t) => t.path && t.path.toLowerCase() === p.toLowerCase());
    if (ex) { activate(ex); return ex; }
    try {
      const text = await api.fs.read(p);
      const t = newTab({ path: p, content: text });
      addRecent(p);
      return t;
    } catch (e) { toast(`Không mở được tệp: ${e.message || e}`, 'err'); return null; }
  }

  async function saveTab(tab, saveAs = false, quiet = false) {
    let p = tab.path;
    if (!p || saveAs) {
      p = await api.dialog.saveAs(join(S.workspace, tab.path ? basename(tab.path) : /\.\w+$/.test(tab.name) ? tab.name : `${tab.name}.py`));
      if (!p) return false;
    }
    try {
      await api.fs.write(p, tab.model.getValue());
      tab.saved = tab.model.getAlternativeVersionId();
      if (tab.path !== p) {
        tab.path = p; tab.name = basename(p);
        monaco.editor.setModelLanguage(tab.model, langFor(tab.name));
        addRecent(p);
        if (tab === active) $('#runFile').textContent = tab.name;
      }
      renderTabs(); persistSession();
      if (!quiet) toast(`Đã lưu ${tab.name}`, 'ok', 1600);
      return true;
    } catch (e) { toast(`Lưu thất bại: ${e.message || e}`, 'err'); return false; }
  }

  function newUntitled() { newTab({ name: `chua_dat_ten_${untitledSeq++}.py`, clean: true }); }

  function addRecent(p) {
    S.recent = [p, ...(S.recent || []).filter((x) => x !== p)].slice(0, 8);
    api.settings.set({ recent: S.recent });
  }

  const persistSession = debounce(() => {
    if (!monaco) return;
    const openTabs = tabs.map((t) => (t.path ? { path: t.path } : { name: t.name, content: t.model.getValue(), dirty: isDirty(t) }));
    api.settings.set({ openTabs, activeTab: active ? tabs.indexOf(active) : null });
  }, 500);

  async function restoreSession() {
    const list = S.openTabs || [];
    for (const it of list) {
      if (it.path) {
        if (await api.fs.exists(it.path)) { try { newTab({ path: it.path, content: await api.fs.read(it.path), select: false }); } catch { /* bỏ */ } }
      } else if (it.name) {
        newTab({ name: it.name, content: it.content || '', select: false, clean: !it.content || it.dirty === false });
        const m = /chua_dat_ten_(\d+)/.exec(it.name);
        if (m) untitledSeq = Math.max(untitledSeq, Number(m[1]) + 1);
      }
    }
    const t = tabs[S.activeTab] || tabs[0];
    if (t) activate(t); else showWelcome();
  }

  function showWelcome() {
    const w = $('#welcome');
    w.hidden = false;
    $('#runFile').textContent = '';
    const recent = (S.recent || []).slice(0, 6);
    w.innerHTML = `
      <div class="wl-hero"><img src="logo.svg" alt=""><div><h1>Py-num IDE</h1><p>Code Python, chạy từng dòng để xem biến thay đổi, luyện đoán kết quả cho đề thi Tin.</p></div></div>
      <div class="wl-grid">
        <div><h2>Bắt đầu</h2>
          <button class="wl-act" data-act="new">${icon('filePlus')}Tệp Python mới<kbd>Ctrl+N</kbd></button>
          <button class="wl-act" data-act="open">${icon('file')}Mở tệp…<kbd>Ctrl+O</kbd></button>
          <button class="wl-act" data-act="folder">${icon('folderOpen')}Mở thư mục…</button>
          <button class="wl-act" data-act="puzzle">${icon('dice')}Câu đố luyện đề (đoán output)</button>
        </div>
        <div><h2>Mở gần đây</h2>
          ${recent.length ? recent.map((p) => `<button class="wl-act" data-recent="${esc(p)}">${icon('py')}${esc(basename(p))}<span class="recent-path">${esc(dirname(p))}</span></button>`).join('') : '<div class="empty">Chưa có tệp nào.</div>'}
        </div>
        <div><h2>Phím tắt</h2>
          ${[['Chạy', 'F5'], ['Dừng', 'Shift+F5'], ['Chạy từng dòng / bước tiếp', 'F10'], ['Bước trước', 'Shift+F10'], ['Lưu', 'Ctrl+S'], ['Ẩn/hiện terminal', 'Ctrl+`'], ['Ẩn/hiện thư mục', 'Ctrl+B'], ['Phóng to/thu nhỏ chữ', 'Ctrl+= / Ctrl+-']].map(([a, k]) => `<div class="kbd-row">${a}<kbd>${k}</kbd></div>`).join('')}
        </div>
      </div>`;
  }

  // ================= Cây thư mục =================
  async function loadTree() {
    treeData = await api.fs.tree(S.workspace);
    $('#wsName span').textContent = basename(S.workspace);
    $('#wsName').title = S.workspace;
    renderTree();
  }
  function renderTree() {
    const rows = [];
    const walk = (nodes, depth) => {
      for (const n of nodes) {
        const pad = 6 + depth * 14;
        if (n.dir) {
          const open = treeOpen.has(n.path);
          rows.push(`<div class="node ${open ? 'open' : ''}" data-path="${esc(n.path)}" data-dir="1" style="padding-left:${pad}px"><span class="tw">${icon('chevRight')}</span><span class="folder-ic">${icon(open ? 'folderOpen' : 'folder')}</span><span class="nm">${esc(n.name)}</span></div>`);
          if (open) walk(n.children, depth + 1);
        } else {
          rows.push(`<div class="node ${selectedPath && selectedPath.toLowerCase() === n.path.toLowerCase() ? 'active' : ''}" data-path="${esc(n.path)}" style="padding-left:${pad}px"><span class="tw"></span>${icon(langFor(n.name) === 'python' ? 'py' : 'file')}<span class="nm">${esc(n.name)}</span></div>`);
        }
      }
    };
    walk(treeData, 0);
    $('#tree').innerHTML = rows.join('') || '<div class="empty">Thư mục trống. Bấm “Tệp mới” để bắt đầu.</div>';
  }
  function findNode(p, nodes = treeData) {
    for (const n of nodes) { if (n.path === p) return n; if (n.dir) { const f = findNode(p, n.children); if (f) return f; } }
    return null;
  }
  function targetDir() {
    if (selectedPath) { const n = findNode(selectedPath); if (n) return n.dir ? n.path : dirname(n.path); }
    return S.workspace;
  }

  async function createFile(dir = targetDir()) {
    const r = await modal({ title: 'Tệp mới', input: { value: 'bai_moi.py', selectBase: true }, buttons: [{ label: 'Hủy', value: null, kind: 'ghost' }, { label: 'Tạo', value: 'ok', kind: 'primary' }] });
    if (!r || !r.text.trim()) return;
    let name = r.text.trim();
    if (!/\.\w+$/.test(name)) name += '.py';
    try { const p = await api.fs.createFile(join(dir, name)); treeOpen.add(dir); await loadTree(); openFile(p); } catch (e) { toast(e.message || String(e), 'err'); }
  }
  async function createFolder(dir = targetDir()) {
    const r = await modal({ title: 'Thư mục mới', input: { value: 'thu_muc_moi' }, buttons: [{ label: 'Hủy', value: null, kind: 'ghost' }, { label: 'Tạo', value: 'ok', kind: 'primary' }] });
    if (!r || !r.text.trim()) return;
    const p = join(dir, r.text.trim());
    await api.fs.createDir(p); treeOpen.add(dir); treeOpen.add(p); loadTree();
  }
  async function renamePath(p) {
    const r = await modal({ title: 'Đổi tên', input: { value: basename(p), selectBase: true }, buttons: [{ label: 'Hủy', value: null, kind: 'ghost' }, { label: 'Đổi tên', value: 'ok', kind: 'primary' }] });
    if (!r || !r.text.trim() || r.text.trim() === basename(p)) return;
    const np = join(dirname(p), r.text.trim());
    try {
      await api.fs.rename(p, np);
      for (const t of tabs) if (t.path && t.path.startsWith(p)) { t.path = np + t.path.slice(p.length); t.name = basename(t.path); monaco.editor.setModelLanguage(t.model, langFor(t.name)); }
      renderTabs(); loadTree(); persistSession();
    } catch (e) { toast(e.message || String(e), 'err'); }
  }
  async function deletePath(p) {
    const n = findNode(p);
    const r = await modal({ title: `Xóa “${basename(p)}”?`, text: `${n && n.dir ? 'Thư mục và mọi tệp bên trong' : 'Tệp'} sẽ được chuyển vào Thùng rác, bạn vẫn khôi phục được.`, buttons: [{ label: 'Hủy', value: null, kind: 'ghost' }, { label: 'Chuyển vào Thùng rác', value: 'ok', kind: 'danger' }] });
    if (!r) return;
    try {
      await api.fs.trash(p);
      for (const t of [...tabs]) if (t.path && t.path.startsWith(p)) { t.saved = t.model.getAlternativeVersionId(); await closeTab(t); }
      loadTree();
    } catch (e) { toast(e.message || String(e), 'err'); }
  }
  async function openFolder() {
    const d = await api.dialog.openFolder();
    if (!d) return;
    S.workspace = d; treeOpen.clear();
    await api.settings.set({ workspace: d });
    api.fs.watch(d); loadTree();
    toast(`Đang mở thư mục ${basename(d)}`, 'info', 1800);
  }

  // ================= Terminal & chạy code =================
  const term = () => $('#term');
  let errBuf = '', errAll = '';
  function termWrite(text, cls = '') {
    const el = term();
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    const span = document.createElement('span');
    if (cls) span.className = cls;
    if (cls === 'err') span.innerHTML = linkify(text); else span.textContent = text;
    el.appendChild(span);
    if (el.childNodes.length > 4000) for (let i = 0; i < 500; i++) el.removeChild(el.firstChild);
    if (atBottom) el.scrollTop = el.scrollHeight;
  }
  function linkify(text) {
    return esc(text)
      .replace(/File &quot;([^&]+?)&quot;, line (\d+)/g, (m, f, l) => `File &quot;${f}&quot;, <a class="jump" data-line="${l}" data-file="${f}">line ${l}</a>`)
      .replace(/(💡 Gợi ý:[^\n]*)/g, '<span class="hint">$1</span>');
  }
  const termSys = (t, ok = false) => termWrite(`${t}\n`, `sys${ok ? ' ok' : ''}`);
  const termClear = () => { term().innerHTML = ''; };

  async function run() {
    if (currentRun) { toast('Chương trình đang chạy. Bấm Dừng (Shift+F5) trước.'); return; }
    const tab = active;
    if (!tab) { toast('Hãy mở hoặc tạo một tệp trước.'); return; }
    if (tab.path && isDirty(tab)) await saveTab(tab, false, true);
    openPanel('term');
    termClear(); clearErr();
    errAll = '';
    termSys(`▶ python ${tab.name}`);
    const r = await api.run.start({ code: tab.model.getValue(), filePath: tab.path });
    if (r.error) { termWrite(r.error + '\n', 'err'); return; }
    currentRun = { id: r.id, tab };
    setRunning(true);
  }
  function stopRun() { if (currentRun) api.run.stop(currentRun.id); }
  function setRunning(on) {
    $('#btnRun').classList.toggle('running', on);
    $('#btnRun').disabled = on;
    $('#btnStop').disabled = !on;
    const inp = $('#termIn');
    inp.disabled = !on;
    inp.placeholder = on ? 'Nhập dữ liệu cho input() rồi Enter…' : 'Chương trình chưa chạy';
    $('#termForm').classList.toggle('live', on);
    if (on) setTimeout(() => inp.focus(), 50);
  }
  api.run.onOut((id, d) => { if (currentRun && id === currentRun.id) termWrite(d); });
  api.run.onErr((id, d) => {
    if (!currentRun || id !== currentRun.id) return;
    errAll += d;
    errBuf += d;
    const nl = errBuf.lastIndexOf('\n');
    if (nl >= 0) { termWrite(errBuf.slice(0, nl + 1), 'err'); errBuf = errBuf.slice(nl + 1); }
  });
  api.run.onExit((id, info) => {
    if (!currentRun || id !== currentRun.id) return;
    if (errBuf) { termWrite(errBuf, 'err'); errBuf = ''; }
    const tab = currentRun.tab;
    currentRun = null;
    setRunning(false);
    const sec = (info.ms / 1000).toFixed(2);
    if (info.code === 0) termSys(`\n■ Chạy xong sau ${sec}s`, true);
    else if (info.code === null) termSys(`\n■ Đã dừng sau ${sec}s`);
    else { termSys(`\n■ Kết thúc với lỗi (mã ${info.code}) sau ${sec}s`); markErrorFromStderr(tab); }
  });

  function sameFile(a, b) { return a && b && a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase(); }
  function markErrorFromStderr(tab) {
    const re = /File "([^"]+)", line (\d+)/g;
    let m, line = null;
    while ((m = re.exec(errAll))) {
      if (tab.path ? sameFile(m[1], tab.path) : /py-num-ide[\\/]untitled[\\/]main\.py$/i.test(m[1])) line = Number(m[2]);
    }
    if (line && tabs.includes(tab)) { if (active !== tab) activate(tab); markErr(line); }
  }
  function markErr(line) {
    errDecor = editor.deltaDecorations(errDecor, [{ range: new monaco.Range(line, 1, line, 1), options: { isWholeLine: true, className: 'err-line', overviewRuler: { color: '#ff6b6b', position: 4 } } }]);
    editor.revealLineInCenterIfOutsideViewport(line);
  }
  function clearErr() { if (editor && errDecor.length) errDecor = editor.deltaDecorations(errDecor, []); }

  // ================= Chạy từng dòng =================
  async function startTrace() {
    const tab = active;
    if (!tab) { toast('Hãy mở một tệp Python trước.'); return; }
    openPanel('trace');
    $('#stInfo').innerHTML = '<span class="wait"><span class="spinner"></span>Đang ghi lại từng bước…</span>';
    const r = await api.trace.run({ code: tab.model.getValue(), stdinText: $('#traceIn').value });
    if (!r.ok) { $('#stInfo').innerHTML = `<span class="exc">${esc(r.error)}</span>`; return; }
    const d = r.data;
    trace = { data: d, idx: 0, tab, version: tab.model.getAlternativeVersionId() };
    $('#staleBar').hidden = true;
    if (!d.steps.length) {
      const e = d.error;
      $('#stInfo').innerHTML = e ? `<span class="exc">${esc(e.type)}: ${esc(e.msg)}${e.line ? ` (dòng ${e.line})` : ''}</span>` : 'Chương trình không có dòng nào để chạy.';
      if (e && e.line) markErr(e.line);
      $('#traceVars').innerHTML = '<div class="empty">Không có bước nào.</div>';
      return;
    }
    $('#stRange').max = d.steps.length - 1;
    showStep(0);
    if (d.error && d.error.type === 'EOFError') {
      toast('Chương trình cần input(). Điền dữ liệu vào ô Input (mỗi dòng một lần nhập) rồi bấm F10 lại.', 'info', 6000);
      $('#traceIn').focus();
    }
  }
  function resetTrace() {
    trace = null;
    if (editor) traceDecor = editor.deltaDecorations(traceDecor, []);
    $('#staleBar').hidden = true;
    $('#stRange').max = 0;
    $('#stInfo').innerHTML = 'Bấm <b>Từng dòng</b> (F10) để bắt đầu.';
    $('#traceVars').innerHTML = '<div class="empty">Biến sẽ hiện ở đây.</div>';
    $('#traceOut').textContent = '';
  }
  function stepTo(i) {
    if (!trace) return;
    const n = trace.data.steps.length;
    showStep(Math.max(0, Math.min(n - 1, i)));
  }
  function showStep(i) {
    trace.idx = i;
    const { steps, stdout, error, truncated } = trace.data;
    const s = steps[i], prev = steps[i - 1];
    $('#stRange').value = i;
    let what = '';
    if (s.e === 'line') what = 'Sắp chạy dòng được tô vàng.';
    else if (s.e === 'return') what = `${esc(s.f[0] ? s.f[0].name : '')} trả về <span class="ret">${esc(s.r)}</span>`;
    else if (s.e === 'exception') what = `<span class="exc">Gặp lỗi: ${esc(s.x)}</span>`;
    let tail = '';
    if (i === steps.length - 1) {
      if (error) tail = `<br><span class="exc">Dừng vì ${esc(error.type)}: ${esc(error.msg)}</span>`;
      else if (truncated) tail = '<br>Đã ghi tối đa 3000 bước (có thể là vòng lặp rất dài).';
      else tail = '<br>Chương trình đã chạy xong.';
    }
    $('#stInfo').innerHTML = `Bước <b>${i + 1}</b>/<b>${steps.length}</b> · dòng <b>${s.l}</b><br>${what}${tail}`;
    // Biến
    const prevVals = new Map();
    if (prev) prev.f.forEach((fr, k) => fr.vars.forEach(([n, , v]) => prevVals.set(`${prev.f.length - k}|${fr.name}|${n}`, v)));
    $('#traceVars').innerHTML = s.f.map((fr, k) => {
      const key = s.f.length - k;
      const rows = fr.vars.map(([n, t, v]) => {
        const pv = prevVals.get(`${key}|${fr.name}|${n}`);
        const chg = prev && pv !== v;
        return `<tr class="${chg ? 'chg' : ''}"><td class="k">${esc(n)}</td><td class="t">${esc(t)}</td><td class="v">${esc(v)}</td></tr>`;
      }).join('');
      return `<div class="frame ${k === 0 ? 'top' : ''}"><h4>${esc(fr.name)}${k === 0 && s.f.length > 1 ? ' · đang chạy' : ''}</h4>${rows ? `<table class="vtab">${rows}</table>` : '<div class="empty">Chưa có biến.</div>'}</div>`;
    }).join('') || '<div class="empty">Chưa có biến.</div>';
    // Output
    const o = i === steps.length - 1 ? stdout.length : s.o;
    const po = prev ? prev.o : 0;
    $('#traceOut').innerHTML = `${esc(stdout.slice(0, Math.min(po, o)))}<span class="new">${esc(stdout.slice(Math.min(po, o), o))}</span>`;
    applyTraceDecor();
  }
  function applyTraceDecor() {
    if (!editor) return;
    if (!trace || trace.tab !== active || trace.tab.model.getAlternativeVersionId() !== trace.version) {
      traceDecor = editor.deltaDecorations(traceDecor, []);
      return;
    }
    const s = trace.data.steps[trace.idx];
    const prev = trace.data.steps[trace.idx - 1];
    const dec = [{ range: new monaco.Range(s.l, 1, s.l, 1), options: { isWholeLine: true, className: 'trace-line', glyphMarginClassName: 'trace-glyph', overviewRuler: { color: '#f5c542', position: 4 } } }];
    if (prev && prev.l !== s.l) dec.push({ range: new monaco.Range(prev.l, 1, prev.l, 1), options: { isWholeLine: true, className: 'trace-prev' } });
    traceDecor = editor.deltaDecorations(traceDecor, dec);
    editor.revealLineInCenterIfOutsideViewport(s.l);
  }

  // ================= Đoán kết quả =================
  async function compare() {
    const tab = active;
    if (!tab) { toast('Hãy mở một tệp Python trước.'); return; }
    const btn = $('#btnCompare');
    btn.disabled = true;
    $('#predResult').innerHTML = '<span class="wait"><span class="spinner"></span>Đang chạy…</span>';
    const r = await api.run.capture({ code: tab.model.getValue(), stdinText: $('#predIn').value });
    btn.disabled = false;
    const norm = (s) => s.replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').replace(/\n+$/, '');
    const actual = norm(r.stdout), guess = norm($('#predGuess').value);
    const A = actual ? actual.split('\n') : [], G = guess ? guess.split('\n') : [];
    const n = Math.max(A.length, G.length);
    let ok = 0;
    const rows = [];
    for (let i = 0; i < n; i++) {
      const a = A[i], g = G[i];
      if (a === g) { ok++; rows.push(`<div class="dline ok">${icon('check')}<span>${esc(a)}</span></div>`); }
      else rows.push(`<div class="dline bad">${icon('x')}<span>${a === undefined ? '<i>(không có dòng này)</i>' : esc(a)}<small>Bạn đoán: ${g === undefined ? '(bỏ trống)' : esc(g) || '(dòng trống)'}</small></span></div>`);
    }
    const perfect = n === 0 || ok === n;
    let html = `<div class="score ${perfect ? 'ok' : 'bad'}">${icon(perfect ? 'check' : 'x')}${perfect ? 'Chính xác!' : `Đúng ${ok}/${n} dòng`}</div>${rows.join('')}`;
    if (r.stderr.trim()) html += `<div class="mini-label">Chương trình báo lỗi</div><pre class="out-box" style="color:var(--red)">${esc(r.stderr.trim().split('\n').slice(-3).join('\n'))}</pre>`;
    if (!guess && !perfect) html = '<div class="empty">Bạn chưa đoán gì. Gõ output vào ô bên trái rồi bấm lại nhé.</div>';
    $('#predResult').innerHTML = html;
  }
  function puzzle() {
    const P = window.PUZZLES;
    let k; do { k = Math.floor(Math.random() * P.length); } while (P.length > 1 && k === lastPuzzle);
    lastPuzzle = k;
    const p = P[k];
    newTab({ name: `cau_do_${k + 1}.py`, content: `# Câu đố: ${p.t}\n# Đoán output, gõ vào ô "Bạn đoán", rồi bấm "Chạy & so sánh". Đừng chạy trước nhé!\n\n${p.c}`, clean: true });
    $('#predGuess').value = ''; $('#predIn').value = '';
    $('#predResult').innerHTML = '<div class="empty">Đọc code, đoán output rồi bấm so sánh.</div>';
    openPanel('predict');
    setTimeout(() => $('#predGuess').focus(), 60);
  }

  // ================= Bảng dưới & kéo giãn =================
  function openPanel(pane) {
    document.body.classList.remove('no-panel');
    if (pane) showPane(pane);
  }
  function showPane(name) {
    $$('.ptab').forEach((b) => b.classList.toggle('active', b.dataset.pane === name));
    $$('.pane').forEach((p) => p.classList.toggle('active', p.id === `pane-${name}`));
  }
  function togglePanel() { document.body.classList.toggle('no-panel'); }
  function dragResize(handle, onMove, onEnd) {
    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      handle.classList.add('drag');
      const mv = (ev) => onMove(ev);
      const up = () => { handle.classList.remove('drag'); window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); onEnd(); };
      window.addEventListener('mousemove', mv);
      window.addEventListener('mouseup', up);
    });
  }

  // ================= Tài khoản GitHub & đồng bộ =================
  async function refreshAccount() {
    ghUser = await api.gh.me();
    const av = $('#accAvatar');
    if (ghUser) {
      av.innerHTML = ghUser.avatar ? `<img src="${esc(ghUser.avatar)}" alt="">` : icon('github');
      $('#accName').textContent = ghUser.name;
    } else {
      av.innerHTML = icon('github');
      $('#accName').textContent = 'Đăng nhập';
    }
    renderSync();
  }
  function renderSync() {
    const at = S.lastSync ? new Date(S.lastSync) : null;
    $('#sbSync').textContent = ghUser ? (at ? `Đã đồng bộ ${at.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}` : 'Chưa đồng bộ') : '';
    $('#btnSync').title = ghUser ? 'Đẩy code lên GitHub (đồng bộ)' : 'Đăng nhập GitHub để đồng bộ code';
  }
  async function login() {
    if (!INFO.hasClientId) { toast('Bản này chưa cấu hình đăng nhập GitHub.', 'err'); return; }
    let d;
    try { d = await api.gh.loginStart(); } catch (e) { toast(`Không kết nối được GitHub: ${e.message || e}`, 'err'); return; }
    let closeFn = null;
    const poll = api.gh.loginPoll(d.device_code, d.interval);
    const res = modal({
      title: 'Đăng nhập bằng GitHub',
      html: `<p>Bấm nút bên dưới để mở GitHub, rồi dán mã này vào (mã đã được sao chép sẵn):</p>
        <div class="device-code">${esc(d.user_code)}</div>
        <div class="wait"><span class="spinner"></span>Đang chờ bạn xác nhận trên GitHub…</div>`,
      buttons: [{ label: 'Hủy', value: null, kind: 'ghost' }, { label: 'Mở GitHub', value: 'open', kind: 'primary', keep: true }],
      onButton: (v) => { if (v === 'open') { api.app.copy(d.user_code); api.app.openExternal(d.verification_uri); } },
      onMount: (_el, close) => { closeFn = close; },
    });
    api.app.copy(d.user_code);
    res.then((v) => { if (v === null) api.gh.loginCancel(); });
    const r = await poll;
    if (closeFn) closeFn('done');
    if (r.ok) { await refreshAccount(); toast(`Đã đăng nhập: ${r.user.name}`, 'ok'); }
    else if (!r.cancelled) toast(r.error || 'Đăng nhập thất bại.', 'err');
  }
  async function syncPush() {
    if (!ghUser) { login(); return; }
    const b = $('#btnSync');
    b.classList.add('busy');
    try {
      const r = await api.sync.push();
      S.lastSync = r.at; api.settings.set({ lastSync: r.at }); renderSync();
      toast(`Đã đẩy ${r.count} tệp lên GitHub (Gist bí mật).`, 'ok');
    } catch (e) { toast(`Đồng bộ lỗi: ${e.message || e}`, 'err'); refreshAccount(); }
    b.classList.remove('busy');
  }
  async function syncPull() {
    const ok = await modal({ title: 'Kéo code từ GitHub về máy?', text: `Tệp trên GitHub sẽ được ghi vào thư mục “${basename(S.workspace)}”. Tệp nào khác bản trên máy sẽ được sao lưu vào .pynum-backup trước khi ghi đè.`, buttons: [{ label: 'Hủy', value: null, kind: 'ghost' }, { label: 'Kéo về', value: 'ok', kind: 'primary' }] });
    if (!ok) return;
    const b = $('#btnSync');
    b.classList.add('busy');
    try {
      const r = await api.sync.pull();
      if (r.empty) toast('Trên GitHub chưa có bản đồng bộ nào. Hãy đẩy lên trước.');
      else {
        toast(`Đã kéo về ${r.count} tệp${r.backedUp ? `, sao lưu ${r.backedUp} tệp cũ` : ''}.`, 'ok');
        for (const t of tabs) if (t.path && !isDirty(t)) { try { const txt = await api.fs.read(t.path); if (txt !== t.model.getValue()) { t.model.setValue(txt); t.saved = t.model.getAlternativeVersionId(); } } catch { /* bỏ */ } }
        renderTabs(); loadTree();
      }
    } catch (e) { toast(`Kéo về lỗi: ${e.message || e}`, 'err'); }
    b.classList.remove('busy');
  }
  function accountMenu(e) {
    if (!ghUser) { login(); return; }
    const r = e.currentTarget.getBoundingClientRect();
    showMenu(r.right - 240, r.bottom + 6, [
      { html: `<div class="ctx-head">${ghUser.avatar ? `<img src="${esc(ghUser.avatar)}" alt="">` : ''}<div><b>${esc(ghUser.name)}</b><small>@${esc(ghUser.login)}</small></div></div>` },
      'sep',
      { label: 'Đẩy code lên GitHub', icon: 'cloudUp', action: syncPush },
      { label: 'Kéo code về máy', icon: 'cloudDown', action: syncPull },
      { label: 'Mở trang GitHub của bạn', icon: 'link', action: () => api.app.openExternal(ghUser.url) },
      'sep',
      { label: 'Đăng xuất', icon: 'logout', danger: true, action: async () => { await api.gh.logout(); S.lastSync = null; api.settings.set({ lastSync: null }); refreshAccount(); toast('Đã đăng xuất.'); } },
    ], 240);
  }

  // ================= Cập nhật =================
  function onUpdateEvent(type, data = {}) {
    if (type === 'checking') upd = { state: 'checking' };
    else if (type === 'none') { if (upd.manual) toast('Bạn đang dùng bản mới nhất.', 'ok'); upd = { state: 'none' }; }
    else if (type === 'available') { upd = { state: 'available', version: data.version }; toast(`Có bản mới ${data.version}! Mở Cài đặt hoặc bấm ở thanh dưới để cập nhật.`, 'info', 6000); }
    else if (type === 'progress') upd = { state: 'downloading', version: upd.version, percent: data.percent };
    else if (type === 'downloaded') upd = { state: 'downloaded', version: data.version };
    else if (type === 'error') { if (upd.manual || upd.state === 'downloading') toast(`Lỗi cập nhật: ${data.message}`, 'err'); upd = { state: 'error', message: data.message }; }
    renderUpdate();
  }
  async function checkUpdate() {
    upd = { state: 'checking', manual: true };
    renderUpdate();
    try {
      const r = await api.update.check();
      if (r && r.dev) { upd = { state: 'dev' }; renderUpdate(); }
    } catch (e) { upd = { state: 'error', message: String(e.message || e) }; renderUpdate(); }
  }
  function renderUpdate() {
    const sb = $('#sbUpdate');
    sb.classList.toggle('hot', ['available', 'downloaded'].includes(upd.state));
    sb.textContent = upd.state === 'available' ? `⬆ Có bản ${upd.version}` : upd.state === 'downloading' ? `Đang tải bản mới ${Math.round(upd.percent || 0)}%` : upd.state === 'downloaded' ? '↻ Khởi động lại để cập nhật' : '';
    sb.hidden = !sb.textContent;
    const g = $('#btnSettings');
    g.querySelector('.dot')?.remove();
    if (['available', 'downloaded'].includes(upd.state)) g.insertAdjacentHTML('beforeend', '<span class="dot"></span>');
    const box = $('#updBox');
    if (box) box.innerHTML = updBoxHtml();
  }
  function updBoxHtml() {
    const map = {
      idle: ['Kiểm tra xem có bản mới không.', 'Kiểm tra cập nhật', 'check'],
      checking: ['Đang kiểm tra…', null],
      none: ['Bạn đang dùng bản mới nhất.', 'Kiểm tra lại', 'check'],
      available: [`Có bản mới ${upd.version}.`, 'Tải về', 'download'],
      downloading: [`Đang tải ${Math.round(upd.percent || 0)}%…`, null],
      downloaded: [`Đã tải xong bản ${upd.version}.`, 'Khởi động lại & cập nhật', 'install'],
      error: [`Không kiểm tra được: ${upd.message || ''}`, 'Thử lại', 'check'],
      dev: ['Cập nhật tự động chỉ chạy ở bản đã cài đặt (.exe).', null],
    };
    const [msg, label, act] = map[upd.state] || map.idle;
    return `<div class="grow"><b>Phiên bản ${esc(INFO.version)}</b><small>${esc(msg)}</small>${upd.state === 'downloading' ? `<div class="bar"><i style="width:${Math.round(upd.percent || 0)}%"></i></div>` : ''}</div>${label ? `<button class="btn ${act !== 'check' ? 'primary' : ''}" data-upd="${act}" style="margin:0">${esc(label)}</button>` : '<span class="spinner"></span>'}`;
  }
  function updAction(act) {
    if (act === 'check') checkUpdate();
    else if (act === 'download') { upd = { state: 'downloading', version: upd.version, percent: 0 }; renderUpdate(); api.update.download(); }
    else if (act === 'install') api.update.install();
  }

  // ================= Cài đặt =================
  function applySettings(patch) {
    Object.assign(S, patch);
    api.settings.set(patch);
    if ('theme' in patch) {
      document.documentElement.dataset.theme = S.theme;
      if (monaco) monaco.editor.setTheme(S.theme === 'light' ? 'pynum-light' : 'pynum-dark');
      api.app.setTheme(S.theme);
    }
    if (editor) editor.updateOptions({ fontSize: S.fontSize, wordWrap: S.wordWrap ? 'on' : 'off', minimap: { enabled: S.minimap } });
  }
  function zoom(d) { applySettings({ fontSize: d === 0 ? 15 : Math.max(10, Math.min(30, S.fontSize + d)) }); }
  function openSettings() {
    const body = () => `
      <div class="set-row"><div><b>Giao diện</b><small>Màu nền của app và editor</small></div><div class="seg"><button data-theme-set="dark" class="${S.theme === 'dark' ? 'on' : ''}">Tối</button><button data-theme-set="light" class="${S.theme === 'light' ? 'on' : ''}">Sáng</button></div></div>
      <div class="set-row"><div><b>Cỡ chữ code</b><small>Ctrl+= và Ctrl+- cũng được</small></div><div class="num"><button class="ic" data-font="-1">−</button><span>${S.fontSize}</span><button class="ic" data-font="1">+</button></div></div>
      <div class="set-row"><div><b>Tự động lưu</b><small>Lưu sau khi ngừng gõ khoảng 1 giây</small></div><button class="switch ${S.autoSave ? 'on' : ''}" data-tog="autoSave"></button></div>
      <div class="set-row"><div><b>Xuống dòng tự động</b><small>Dòng dài tự gập theo màn hình</small></div><button class="switch ${S.wordWrap ? 'on' : ''}" data-tog="wordWrap"></button></div>
      <div class="set-row"><div><b>Minimap</b><small>Bản đồ code thu nhỏ bên phải</small></div><button class="switch ${S.minimap ? 'on' : ''}" data-tog="minimap"></button></div>
      <div class="set-row"><div><b>Thư mục làm việc</b><small>${esc(S.workspace)}</small></div><button class="btn" data-ws style="margin:0">Đổi…</button></div>
      <div class="upd-box" id="updBox">${updBoxHtml()}</div>
      <p style="margin-top:12px;font-size:12px">Py-num IDE của C-num · <a href="#" data-repo style="color:var(--blue)">github.com/cnumtaken/py-num-ide</a></p>`;
    modal({
      title: 'Cài đặt', wide: true, html: `<div id="setBody">${body()}</div>`,
      buttons: [{ label: 'Xong', value: 'ok', kind: 'primary' }],
      onMount: (el) => {
        el.addEventListener('click', (e) => {
          const t = e.target.closest('button,a');
          if (!t) return;
          if (t.dataset.themeSet) applySettings({ theme: t.dataset.themeSet });
          else if (t.dataset.font) zoom(Number(t.dataset.font));
          else if (t.dataset.tog) applySettings({ [t.dataset.tog]: !S[t.dataset.tog] });
          else if ('ws' in t.dataset) { openFolder().then(() => { $('#setBody').innerHTML = body(); }); return; }
          else if (t.dataset.upd) { updAction(t.dataset.upd); return; }
          else if ('repo' in t.dataset) { e.preventDefault(); api.app.openExternal('https://github.com/cnumtaken/py-num-ide'); return; }
          else return;
          $('#setBody').innerHTML = body();
        });
      },
    });
  }

  // ================= Menu chuột phải, hộp thoại, thông báo =================
  function showMenu(x, y, items, width = 220) {
    const m = $('#menu');
    m.innerHTML = items.map((it, i) => (it === 'sep' ? '<hr>' : it.html ? it.html : `<button data-i="${i}" class="${it.danger ? 'danger' : ''}">${it.icon ? icon(it.icon) : '<span style="width:16px"></span>'}${esc(it.label)}${it.kbd ? `<kbd>${it.kbd}</kbd>` : ''}</button>`)).join('');
    m.style.minWidth = `${width}px`;
    m.hidden = false;
    const r = m.getBoundingClientRect();
    m.style.left = `${Math.max(6, Math.min(x, innerWidth - r.width - 6))}px`;
    m.style.top = `${Math.max(6, Math.min(y, innerHeight - r.height - 6))}px`;
    m.onclick = (e) => {
      const b = e.target.closest('button[data-i]');
      if (!b) return;
      hideMenu();
      items[Number(b.dataset.i)].action();
    };
  }
  function hideMenu() { $('#menu').hidden = true; }

  function modal({ title, text, html, input, buttons = [{ label: 'OK', value: 'ok', kind: 'primary' }], wide, onMount, onButton }) {
    return new Promise((resolve) => {
      const ov = document.createElement('div');
      ov.className = 'overlay';
      ov.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true"><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${html || ''}${input ? `<input type="text" spellcheck="false" value="${esc(input.value || '')}">` : ''}<div class="actions">${buttons.map((b, i) => `<button class="btn ${b.kind || ''}" data-b="${i}">${esc(b.label)}</button>`).join('')}</div></div>`;
      $('#modalRoot').appendChild(ov);
      const inp = $('input[type=text]', ov);
      let done = false;
      const close = (v) => {
        if (done) return;
        done = true;
        ov.remove();
        document.removeEventListener('keydown', key, true);
        resolve(input && v !== null ? { value: v, text: inp.value } : v);
      };
      const key = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(null); }
        else if (e.key === 'Enter' && (inp ? document.activeElement === inp : true) && !e.target.matches('textarea')) {
          const pb = buttons.findIndex((b) => b.kind === 'primary' || b.kind === 'danger');
          if (pb >= 0 && !buttons[pb].keep) { e.preventDefault(); e.stopPropagation(); close(buttons[pb].value); }
        }
      };
      document.addEventListener('keydown', key, true);
      ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(null); });
      $$('[data-b]', ov).forEach((b) => b.addEventListener('click', () => {
        const bt = buttons[Number(b.dataset.b)];
        if (onButton) onButton(bt.value);
        if (!bt.keep) close(bt.value);
      }));
      if (inp) {
        inp.focus();
        const dot = input.selectBase ? inp.value.lastIndexOf('.') : -1;
        inp.setSelectionRange(0, dot > 0 ? dot : inp.value.length);
      } else { const pb = $('.btn.primary,.btn.danger', ov); if (pb) pb.focus(); }
      if (onMount) onMount(ov, close);
    });
  }

  function toast(msg, kind = 'info', ms = 3500) {
    const t = document.createElement('div');
    t.className = `toast ${kind}`;
    t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), ms);
  }

  // ================= Đóng app =================
  async function onBeforeClose() {
    if (currentRun) stopRun();
    const dirty = tabs.filter((t) => t.path && isDirty(t));
    if (dirty.length) {
      if (S.autoSave) { for (const t of dirty) await saveTab(t, false, true); }
      else {
        const r = await modal({ title: `Có ${dirty.length} tệp chưa lưu`, text: dirty.map((t) => t.name).join(', '), buttons: [{ label: 'Hủy', value: null, kind: 'ghost' }, { label: 'Không lưu', value: 'discard' }, { label: 'Lưu tất cả', value: 'save', kind: 'primary' }] });
        if (!r) return;
        if (r === 'save') for (const t of dirty) if (!(await saveTab(t, false, true))) return;
      }
    }
    const openTabs = tabs.map((t) => (t.path ? { path: t.path } : { name: t.name, content: t.model.getValue(), dirty: isDirty(t) }));
    await api.settings.set({ openTabs, activeTab: active ? tabs.indexOf(active) : null });
    api.app.closeConfirmed();
  }

  // ================= Gắn sự kiện =================
  function bindUI() {
    $('#btnRun').onclick = run;
    $('#btnStop').onclick = stopRun;
    $('#btnTrace').onclick = startTrace;
    $('#btnRetrace').onclick = startTrace;
    $('#btnPredict').onclick = () => openPanel('predict');
    $('#btnCompare').onclick = compare;
    $('#btnPuzzle').onclick = puzzle;
    $('#btnSettings').onclick = openSettings;
    $('#btnAccount').onclick = accountMenu;
    $('#btnSync').onclick = syncPush;
    $('#sbUpdate').onclick = () => updAction(upd.state === 'available' ? 'download' : upd.state === 'downloaded' ? 'install' : 'check');
    $('#btnNewFile').onclick = () => createFile();
    $('#btnNewFolder').onclick = () => createFolder();
    $('#btnRefresh').onclick = loadTree;
    $('#wsName').onclick = openFolder;
    $('#btnClearTerm').onclick = () => { if ($('#pane-term').classList.contains('active')) termClear(); else if ($('#pane-predict').classList.contains('active')) { $('#predGuess').value = ''; $('#predResult').innerHTML = ''; } else resetTrace(); };
    $('#btnTogglePanel').onclick = togglePanel;
    $$('.ptab').forEach((b) => { b.onclick = () => { openPanel(b.dataset.pane); }; });

    $('#btnFileMenu').onclick = (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      showMenu(r.left, r.bottom + 4, [
        { label: 'Tệp mới', icon: 'filePlus', kbd: 'Ctrl+N', action: newUntitled },
        { label: 'Mở tệp…', icon: 'file', kbd: 'Ctrl+O', action: openDialog },
        { label: 'Mở thư mục…', icon: 'folderOpen', action: openFolder },
        'sep',
        { label: 'Lưu', icon: 'save', kbd: 'Ctrl+S', action: () => active && saveTab(active) },
        { label: 'Lưu thành…', icon: 'save', kbd: 'Ctrl+Shift+S', action: () => active && saveTab(active, true) },
        'sep',
        { label: 'Đóng tab', icon: 'close', kbd: 'Ctrl+W', action: () => active && closeTab(active) },
        { label: 'Cài đặt', icon: 'gear', kbd: 'Ctrl+,', action: openSettings },
      ], 240);
    };

    $('#tabs').addEventListener('mousedown', (e) => {
      const x = e.target.closest('[data-close]');
      const tabEl = e.target.closest('.tab');
      if (!tabEl) return;
      const t = tabs.find((tt) => tt.id === tabEl.dataset.id);
      if (e.button === 1 || x) { e.preventDefault(); closeTab(t); return; }
      if (e.button === 0) activate(t);
    });
    $('#tabs').addEventListener('wheel', (e) => { e.currentTarget.scrollLeft += e.deltaY; }, { passive: true });

    $('#tree').addEventListener('click', (e) => {
      const n = e.target.closest('.node');
      if (!n) return;
      const p = n.dataset.path;
      selectedPath = p;
      if (n.dataset.dir) { treeOpen.has(p) ? treeOpen.delete(p) : treeOpen.add(p); renderTree(); }
      else openFile(p);
    });
    $('#tree').addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const n = e.target.closest('.node');
      if (!n) {
        showMenu(e.clientX, e.clientY, [{ label: 'Tệp mới', icon: 'filePlus', action: () => createFile(S.workspace) }, { label: 'Thư mục mới', icon: 'folderPlus', action: () => createFolder(S.workspace) }, { label: 'Mở trong Explorer', icon: 'folderOpen', action: () => api.app.reveal(S.workspace) }]);
        return;
      }
      const p = n.dataset.path, isDir = !!n.dataset.dir;
      selectedPath = p; renderTree();
      showMenu(e.clientX, e.clientY, [
        ...(isDir ? [{ label: 'Tệp mới ở đây', icon: 'filePlus', action: () => createFile(p) }, { label: 'Thư mục mới ở đây', icon: 'folderPlus', action: () => createFolder(p) }] : [{ label: 'Mở', icon: 'file', action: () => openFile(p) }, { label: 'Chạy tệp này', icon: 'play', action: async () => { if (await openFile(p)) run(); } }]),
        'sep',
        { label: 'Đổi tên…', icon: 'file', action: () => renamePath(p) },
        { label: 'Hiện trong Explorer', icon: 'folderOpen', action: () => api.app.reveal(p) },
        { label: 'Sao chép đường dẫn', icon: 'copy', action: () => api.app.copy(p) },
        'sep',
        { label: 'Xóa', icon: 'trash', danger: true, action: () => deletePath(p) },
      ]);
    });

    $('#term').addEventListener('click', (e) => {
      const a = e.target.closest('a.jump');
      if (!a) return;
      const line = Number(a.dataset.line);
      const f = a.dataset.file.replace(/&amp;/g, '&');
      const t = tabs.find((tt) => tt.path && sameFile(tt.path, f)) || (/py-num-ide[\\/]untitled/i.test(f) ? active : null);
      const go = (tab) => { activate(tab); editor.setPosition({ lineNumber: line, column: 1 }); markErr(line); editor.focus(); };
      if (t) go(t); else openFile(f).then((tab) => tab && go(tab));
    });
    $('#term').addEventListener('mouseup', () => { if (!window.getSelection().toString() && currentRun) $('#termIn').focus(); });
    $('#termForm').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!currentRun) return;
      const v = $('#termIn').value;
      api.run.stdin(currentRun.id, `${v}\n`);
      termWrite(`${v}\n`, 'in');
      $('#termIn').value = '';
    });

    $('#stFirst').onclick = () => stepTo(0);
    $('#stPrev').onclick = () => (trace ? stepTo(trace.idx - 1) : startTrace());
    $('#stNext').onclick = () => (trace ? stepTo(trace.idx + 1) : startTrace());
    $('#stLast').onclick = () => trace && stepTo(1e9);
    $('#stRange').oninput = (e) => stepTo(Number(e.target.value));

    dragResize($('#resizeSide'), (e) => {
      const w = Math.max(160, Math.min(520, e.clientX));
      document.documentElement.style.setProperty('--side', `${w}px`); S.sidebarWidth = w;
    }, () => api.settings.set({ sidebarWidth: S.sidebarWidth }));
    dragResize($('#resizePanel'), (e) => {
      const h = Math.max(120, Math.min(innerHeight - 200, innerHeight - 24 - e.clientY));
      document.documentElement.style.setProperty('--panel-h', `${h}px`); S.panelHeight = h;
      document.body.classList.remove('no-panel');
    }, () => api.settings.set({ panelHeight: S.panelHeight }));

    $('#welcome').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.recent) openFile(b.dataset.recent);
      else ({ new: newUntitled, open: openDialog, folder: openFolder, puzzle })[b.dataset.act]?.();
    });

    document.addEventListener('mousedown', (e) => { if (!e.target.closest('#menu')) hideMenu(); });
    window.addEventListener('blur', hideMenu);
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('dragover', (e) => e.preventDefault());
    document.addEventListener('drop', (e) => {
      e.preventDefault();
      for (const f of e.dataTransfer.files) { const p = api.app.pathForFile(f); if (p) openFile(p); }
    });
  }

  async function openDialog() { for (const p of await api.dialog.openFile()) await openFile(p); }

  function onKey(e) {
    if ($('#modalRoot').children.length) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key;
    let handled = true;
    if (k === 'Escape' && !$('#menu').hidden) hideMenu();
    else if (k === 'F5' && e.shiftKey) stopRun();
    else if (k === 'F5') run();
    else if (k === 'F10' && e.shiftKey) { if (trace) stepTo(trace.idx - 1); }
    else if (k === 'F10') { if (trace && trace.tab === active && trace.tab.model.getAlternativeVersionId() === trace.version) { openPanel('trace'); stepTo(trace.idx + 1); } else startTrace(); }
    else if (ctrl && e.shiftKey && (k === 'S' || k === 's')) { if (active) saveTab(active, true); }
    else if (ctrl && (k === 's' || k === 'S')) { if (active) saveTab(active); }
    else if (ctrl && (k === 'n' || k === 'N')) newUntitled();
    else if (ctrl && (k === 'o' || k === 'O')) openDialog();
    else if (ctrl && (k === 'w' || k === 'W')) { if (active) closeTab(active); }
    else if (ctrl && k === 'Tab') { if (tabs.length > 1) activate(tabs[(tabs.indexOf(active) + (e.shiftKey ? tabs.length - 1 : 1)) % tabs.length]); }
    else if (ctrl && k === '`') togglePanel();
    else if (ctrl && (k === 'b' || k === 'B')) document.body.classList.toggle('no-side');
    else if (ctrl && (k === '=' || k === '+')) zoom(1);
    else if (ctrl && k === '-') zoom(-1);
    else if (ctrl && k === '0') zoom(0);
    else if (ctrl && k === ',') openSettings();
    else handled = false;
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  }
}
