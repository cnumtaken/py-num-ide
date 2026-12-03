// Py-num IDE - giao diện (renderer)
{
  'use strict';
  const api = window.pynum;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const basename = (p) => String(p).split(/[\\/]/).pop();
  const dirname = (p) => String(p).replace(/[\\/][^\\/]*$/, '');
  // Lỗi từ tiến trình chính có tiền tố "Error invoking remote method ...": bỏ đi cho dễ đọc
  const errMsg = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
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
  const join = (a, b) => a.replace(/[\\/]+$/, '') + SEP + b;

  // ================= Khởi động (gọi ở cuối tệp) =================
  async function boot() {
    hydrateIcons();
    INFO = await api.app.info();
    S = await api.settings.get();
    SEP = INFO.platform === 'win32' ? '\\' : '/';
    I18N.lang = S.language;
    I18N.applyStatic();
    document.body.classList.add(INFO.platform === 'win32' ? 'win' : INFO.platform === 'darwin' ? 'mac' : 'linux');
    applyAll();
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
    if (!v) { el.innerHTML = tr('<span style="color:var(--red)">Không tìm thấy Python</span>'); return; }
    el.textContent = `${v} · ${INFO.bundledPython ? tr('kèm app') : tr('của máy')}`;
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
      automaticLayout: true, tabSize: 4, insertSpaces: true, detectIndentation: false, scrollBeyondLastLine: false,
      renderLineHighlight: 'all', padding: { top: 10, bottom: 10 }, glyphMargin: true,
      bracketPairColorization: { enabled: true }, guides: { bracketPairs: 'active', indentation: true },
      fixedOverflowWidgets: true, mouseWheelZoom: true, wordBasedSuggestions: 'off', dropIntoEditor: { enabled: false },
      ...editorOptions(),
    });
    editor.onDidChangeCursorPosition((e) => { $('#sbPos').textContent = tr('Dòng {p0}, Cột {p1}', { p0: (e.position.lineNumber), p1: (e.position.column) }); });
    registerCompletions();
  }

  const KEYWORDS = ['False', 'None', 'True', 'and', 'as', 'assert', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield'];
  const BUILTINS = ['print', 'input', 'len', 'range', 'int', 'float', 'str', 'bool', 'list', 'dict', 'set', 'tuple', 'sum', 'min', 'max', 'abs', 'round', 'sorted', 'reversed', 'enumerate', 'zip', 'map', 'filter', 'open', 'type', 'isinstance', 'bin', 'hex', 'oct', 'ord', 'chr', 'any', 'all', 'pow', 'divmod'];
  // Mẫu code: nhãn ghi rõ sẽ chèn gì, gõ từ khóa (filter) là thấy. Chỉ gợi ý ở đầu câu lệnh.
  /*i18n-off*/
  const SNIPPETS = [
    ['for', 'for i in range(…)', 'for ${1:i} in range(${2:n}):\n\t${0:pass}', 'Vòng lặp với range'],
    ['for', 'for x in …', 'for ${1:x} in ${2:a}:\n\t${0:pass}', 'Duyệt từng phần tử'],
    ['while', 'while …:', 'while ${1:condition}:\n\t${0:pass}', 'Vòng lặp while'],
    ['if', 'if …:', 'if ${1:condition}:\n\t${0:pass}', 'Câu lệnh if'],
    ['if', 'if … else …', 'if ${1:condition}:\n\t${2:pass}\nelse:\n\t${0:pass}', 'if kèm else'],
    ['def', 'def name(…):', 'def ${1:name}(${2:x}):\n\t${0:return x}', 'Định nghĩa hàm'],
    ['class', 'class Name:', 'class ${1:Name}:\n\tdef __init__(self${2:, x}):\n\t\t${0:self.x = x}', 'Định nghĩa lớp'],
    ['try', 'try … except', 'try:\n\t${1:pass}\nexcept ${2:Exception} as e:\n\t${0:print(e)}', 'Bắt lỗi'],
    ['main', 'if __name__ == "__main__"', 'def main():\n\t${0:pass}\n\n\nif __name__ == "__main__":\n\tmain()', 'Hàm main'],
    ['int input', 'n = int(input())', '${1:n} = int(input(${2}))', 'Nhập một số nguyên'],
    ['list map input', 'a = list(map(int, input().split()))', '${1:a} = list(map(int, input().split()))', 'Nhập dãy số trên một dòng'],
  ];
  /*i18n-on*/
  const KW_SET = new Set(KEYWORDS);
  const BI_SET = new Set(BUILTINS);
  function codeContext(before) {
    let q = null, esc = false, brace = 0, fstr = false;
    for (let i = 0; i < before.length; i++) {
      const c = before[i];
      if (q) {
        if (esc) { esc = false; continue; }
        if (c === '\\') { esc = true; continue; }
        if (fstr && c === '{') { brace++; continue; }
        if (fstr && c === '}' && brace > 0) { brace--; continue; }
        if (c === q && brace === 0) { q = null; fstr = false; }
        continue;
      }
      if (c === '#') return 'comment';
      if (c === '"' || c === "'") { q = c; brace = 0; fstr = /[fF][rR]?$|[rR][fF]$/.test(before.slice(Math.max(0, i - 2), i)); }
    }
    return q && brace === 0 ? 'string' : 'code';
  }
  function registerCompletions() {
    monaco.languages.registerCompletionItemProvider('python', {
      provideCompletionItems(model, position) {
        const w = model.getWordUntilPosition(position);
        const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: w.startColumn, endColumn: w.endColumn };
        const K = monaco.languages.CompletionItemKind;
        const Rule = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;
        const line = model.getLineContent(position.lineNumber);
        const before = line.slice(0, w.startColumn - 1);
        const after = line.slice(w.endColumn - 1);
        // Trong chuỗi hoặc chú thích thì không gợi ý (trừ phần {…} của f-string)
        if (codeContext(before) !== 'code') return { suggestions: [] };
        const atStatementStart = before.trim() === '';
        const nextIsParen = after.startsWith('(');
        // Tên do người dùng tự đặt trong tệp (biến, hàm)
        const words = new Set();
        const text = model.getValue();
        const re = /[A-Za-z_\u00C0-\u1EF9][A-Za-z0-9_\u00C0-\u1EF9]*/g;
        let m;
        const cur = w.word;
        while ((m = re.exec(text))) {
          const t = m[0];
          if (t.length > 1 && t !== cur && !KW_SET.has(t) && !BI_SET.has(t)) words.add(t);
          if (words.size > 2000) break;
        }
        return {
          suggestions: [
            ...[...words].map((t) => ({ label: t, kind: K.Variable, insertText: t, range, sortText: `1${t}` })),
            ...KEYWORDS.map((k) => ({ label: k, kind: K.Keyword, insertText: k, range, sortText: `2${k}` })),
            ...BUILTINS.map((b) => ({ label: b, kind: K.Function, insertText: nextIsParen ? b : `${b}($0)`, insertTextRules: Rule, range, detail: tr('hàm có sẵn'), sortText: `2${b}` })),
            ...(atStatementStart ? SNIPPETS.map(([f, l, t, d]) => ({ label: l, filterText: f, kind: K.Snippet, insertText: t, insertTextRules: Rule, range, detail: tr(d), sortText: `3${f}` })) : []),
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
    host.innerHTML = tabs.map((t) => `<div class="tab ${t === active ? 'active' : ''} ${isDirty(t) ? 'dirty' : ''}" draggable="true" data-id="${t.id}" title="${esc(t.path || tr('Chưa lưu'))}">${icon(langFor(t.name) === 'python' ? 'py' : 'file')}<span>${esc(t.name)}</span><span class="x" data-close="${t.id}">${icon('close')}</span></div>`).join('');
    if (!tabs.length) showWelcome();
  }

  async function closeTab(tab) {
    if (isDirty(tab)) {
      const r = await modal({ title: tr('Lưu thay đổi trong “{p0}”?', { p0: (tab.name) }), text: tr('Nếu không lưu, thay đổi sẽ bị mất.'), buttons: [{ label: tr('Hủy'), value: null, kind: 'ghost' }, { label: tr('Không lưu'), value: 'discard' }, { label: tr('Lưu'), value: 'save', kind: 'primary' }] });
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
    } catch (e) { toast(tr('Không mở được tệp: {p0}', { p0: (errMsg(e)) }), 'err'); return null; }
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
      if (!quiet) toast(tr('Đã lưu {p0}', { p0: (tab.name) }), 'ok', 1600);
      return true;
    } catch (e) { toast(tr('Lưu thất bại: {p0}', { p0: (errMsg(e)) }), 'err'); return false; }
  }

  function newUntitled() { newTab({ name: `${I18N.lang === 'vi' ? 'chua_dat_ten' : 'untitled'}_${untitledSeq++}.py`, clean: true }); }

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
        const m = /(?:chua_dat_ten|untitled)_(\d+)/.exec(it.name);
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
      <div class="wl-hero"><img src="logo.svg" alt=""><div><h1>Py-num IDE</h1><p>${tr('Code Python, chạy từng dòng để xem biến thay đổi, tự đoán kết quả rồi so sánh.')}</p></div></div>
      <div class="wl-grid">
        <div><h2>${tr('Bắt đầu')}</h2>
          <button class="wl-act" data-act="new">${icon('filePlus')}${tr('Tệp Python mới')}<kbd>Ctrl+N</kbd></button>
          <button class="wl-act" data-act="open">${icon('file')}${tr('Mở tệp…')}<kbd>Ctrl+O</kbd></button>
          <button class="wl-act" data-act="folder">${icon('folderOpen')}${tr('Mở thư mục…')}</button>
          <button class="wl-act" data-act="quick">${icon('search')}${tr('Tìm tệp theo tên…')}<kbd>Ctrl+P</kbd></button>
        </div>
        <div><h2>${tr('Mở gần đây')}</h2>
          ${recent.length ? recent.map((p) => `<button class="wl-act" data-recent="${esc(p)}">${icon('py')}${esc(basename(p))}<span class="recent-path">${esc(dirname(p))}</span></button>`).join('') : `<div class="empty">${tr('Chưa có tệp nào.')}</div>`}
        </div>
        <div><h2>${tr('Phím tắt')}</h2>
          ${SHORTCUTS.slice(0, 7).map(([a, k]) => `<div class="kbd-row">${esc(tr(a))}<kbd>${esc(k)}</kbd></div>`).join('')}
          <button class="wl-act" data-act="keys">${icon('gear')}${tr('Xem tất cả phím tắt')}</button>
        </div>
      </div>
      ${INFO.donateUrl ? `<p class="wl-foot">${esc(tr('Py-num miễn phí và mã nguồn mở.'))} <button class="lnk" data-act="donate">${icon('coffee')}${esc(tr('Mời một ly cà phê'))}</button></p>` : ''}`;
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
          rows.push(`<div class="node ${open ? 'open' : ''} ${selectedPath === n.path ? 'active' : ''}" draggable="true" data-path="${esc(n.path)}" data-dir="1" style="padding-left:${pad}px"><span class="tw">${icon('chevRight')}</span><span class="folder-ic">${icon(open ? 'folderOpen' : 'folder')}</span><span class="nm">${esc(n.name)}</span></div>`);
          if (open) walk(n.children, depth + 1);
        } else {
          rows.push(`<div class="node ${selectedPath && selectedPath.toLowerCase() === n.path.toLowerCase() ? 'active' : ''}" draggable="true" data-path="${esc(n.path)}" style="padding-left:${pad}px"><span class="tw"></span>${icon(langFor(n.name) === 'python' ? 'py' : 'file')}<span class="nm">${esc(n.name)}</span></div>`);
        }
      }
    };
    walk(treeData, 0);
    $('#tree').innerHTML = rows.join('') || tr('<div class="empty">Thư mục trống. Bấm “Tệp mới” để bắt đầu.</div>');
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
    const r = await modal({ title: tr('Tệp mới'), input: { value: I18N.lang === 'vi' ? 'bai_moi.py' : 'new_file.py', selectBase: true }, buttons: [{ label: tr('Hủy'), value: null, kind: 'ghost' }, { label: tr('Tạo'), value: 'ok', kind: 'primary' }] });
    if (!r || !r.text.trim()) return;
    let name = r.text.trim();
    if (!/\.\w+$/.test(name)) name += '.py';
    try { const p = await api.fs.createFile(join(dir, name)); treeOpen.add(dir); await loadTree(); openFile(p); } catch (e) { toast(errMsg(e), 'err'); }
  }
  async function createFolder(dir = targetDir()) {
    const r = await modal({ title: tr('Thư mục mới'), input: { value: I18N.lang === 'vi' ? 'thu_muc_moi' : 'new_folder' }, buttons: [{ label: tr('Hủy'), value: null, kind: 'ghost' }, { label: tr('Tạo'), value: 'ok', kind: 'primary' }] });
    if (!r || !r.text.trim()) return;
    const p = join(dir, r.text.trim());
    await api.fs.createDir(p); treeOpen.add(dir); treeOpen.add(p); loadTree();
  }
  async function renamePath(p) {
    const r = await modal({ title: tr('Đổi tên'), input: { value: basename(p), selectBase: true }, buttons: [{ label: tr('Hủy'), value: null, kind: 'ghost' }, { label: tr('Đổi tên'), value: 'ok', kind: 'primary' }] });
    if (!r || !r.text.trim() || r.text.trim() === basename(p)) return;
    const np = join(dirname(p), r.text.trim());
    try {
      await api.fs.rename(p, np);
      for (const t of tabs) if (t.path && t.path.startsWith(p)) { t.path = np + t.path.slice(p.length); t.name = basename(t.path); monaco.editor.setModelLanguage(t.model, langFor(t.name)); }
      renderTabs(); loadTree(); persistSession();
    } catch (e) { toast(errMsg(e), 'err'); }
  }
  async function deletePath(p) {
    const n = findNode(p);
    const r = await modal({ title: tr('Xóa “{p0}”?', { p0: (basename(p)) }), text: tr('{p0} sẽ được chuyển vào Thùng rác, bạn vẫn khôi phục được.', { p0: (n && n.dir ? tr('Thư mục và mọi tệp bên trong') : tr('Tệp này')) }), buttons: [{ label: tr('Hủy'), value: null, kind: 'ghost' }, { label: tr('Chuyển vào Thùng rác'), value: 'ok', kind: 'danger' }] });
    if (!r) return;
    try {
      await api.fs.trash(p);
      for (const t of [...tabs]) if (t.path && t.path.startsWith(p)) { t.saved = t.model.getAlternativeVersionId(); await closeTab(t); }
      loadTree();
    } catch (e) { toast(errMsg(e), 'err'); }
  }
  async function openFolder() {
    const d = await api.dialog.openFolder();
    if (!d) return;
    S.workspace = d; treeOpen.clear();
    await api.settings.set({ workspace: d });
    api.fs.watch(d); loadTree();
    toast(tr('Đang mở thư mục {p0}', { p0: (basename(d)) }), 'info', 1800);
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
      .replace(/(💡 [^\n]*)/g, '<span class="hint">$1</span>');
  }
  const termSys = (t, ok = false) => termWrite(`${t}\n`, `sys${ok ? ' ok' : ''}`);
  const termClear = () => { term().innerHTML = ''; };

  async function run() {
    if (currentRun) { toast(tr('Chương trình đang chạy. Bấm Dừng (Shift+F5) trước.')); return; }
    const tab = active;
    if (!tab) { toast(tr('Hãy mở hoặc tạo một tệp trước.')); return; }
    if (tab.path && isDirty(tab)) await saveTab(tab, false, true);
    openPanel('term');
    if (S.clearOnRun) termClear(); else if (term().childNodes.length) termWrite('\n');
    clearErr();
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
    inp.placeholder = on ? tr('Nhập dữ liệu cho input() rồi Enter…') : tr('Chương trình chưa chạy');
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
    if (info.code === 0) termSys(tr('\n■ Chạy xong sau {p0}s', { p0: (sec) }), true);
    else if (info.code === null) termSys(tr('\n■ Đã dừng sau {p0}s', { p0: (sec) }));
    else { termSys(tr('\n■ Kết thúc với lỗi (mã {p0}) sau {p1}s', { p0: (info.code), p1: (sec) })); markErrorFromStderr(tab); offerInstall(errAll, tab); }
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

  // ================= Thư viện Python (trang Packages) =================
  // Tên module khi import khác tên gói trên PyPI
  const MODULE_TO_PKG = {
    PIL: 'Pillow', cv2: 'opencv-python', sklearn: 'scikit-learn', skimage: 'scikit-image', yaml: 'PyYAML',
    bs4: 'beautifulsoup4', serial: 'pyserial', dotenv: 'python-dotenv', Crypto: 'pycryptodome', OpenGL: 'PyOpenGL',
    win32api: 'pywin32', win32con: 'pywin32', attr: 'attrs', dateutil: 'python-dateutil', docx: 'python-docx',
    pptx: 'python-pptx', fitz: 'PyMuPDF', jwt: 'PyJWT', perlin_noise: 'perlin-noise',
  };
  // Danh sách gợi ý: tất cả đều được CI cài thử trên Python đi kèm trước khi phát hành
  /*i18n-off*/
  const PKG_CATS = [['all', 'Tất cả'], ['installed', 'Đã cài'], ['games', 'Game và đồ họa'], ['images', 'Ảnh'], ['data', 'Toán và dữ liệu'], ['web', 'Web'], ['fun', 'Vui']];
  const CATALOG = [
    { name: 'pygame', cat: 'games', icon: 'gamepad', color: '#5fd38d', desc: 'Làm game 2D: cửa sổ, hình, âm thanh, bàn phím và chuột.' },
    { name: 'ursina', cat: 'games', icon: 'cube', color: '#5b9cff', desc: 'Engine game 3D dễ dùng, có sẵn ví dụ thế giới khối.', size: '~120 MB' },
    { name: 'pyglet', cat: 'games', icon: 'monitor', color: '#a78bfa', desc: 'Cửa sổ, đồ họa OpenGL và âm thanh.' },
    { name: 'arcade', cat: 'games', icon: 'gamepad', color: '#f472b6', desc: 'Thư viện game 2D hiện đại, có vật lý.' },
    { name: 'opensimplex', cat: 'games', icon: 'mountain', color: '#34d399', desc: 'Nhiễu mượt để sinh địa hình và thế giới.' },
    { name: 'perlin-noise', cat: 'games', icon: 'wave', color: '#2dd4bf', desc: 'Nhiễu Perlin viết bằng Python thuần.' },
    { name: 'Pillow', cat: 'images', icon: 'image', color: '#f5c542', desc: 'Mở, sửa và lưu ảnh.' },
    { name: 'opencv-python', cat: 'images', icon: 'eye', color: '#fb7185', desc: 'Xử lý ảnh, video và camera.', size: '~40 MB' },
    { name: 'qrcode', cat: 'images', icon: 'qr', color: '#e5e7eb', desc: 'Tạo mã QR.' },
    { name: 'numpy', cat: 'data', icon: 'grid', color: '#60a5fa', desc: 'Mảng số và tính toán nhanh.' },
    { name: 'pandas', cat: 'data', icon: 'table', color: '#818cf8', desc: 'Bảng dữ liệu, đọc và ghi CSV.' },
    { name: 'matplotlib', cat: 'data', icon: 'chart', color: '#fb923c', desc: 'Vẽ biểu đồ. Lưu ra ảnh bằng plt.savefig().' },
    { name: 'sympy', cat: 'data', icon: 'sigma', color: '#4ade80', desc: 'Toán ký hiệu: giải phương trình, rút gọn, đạo hàm.' },
    { name: 'requests', cat: 'web', icon: 'globe', color: '#38bdf8', desc: 'Tải trang web và gọi API.' },
    { name: 'beautifulsoup4', cat: 'web', icon: 'code', color: '#fbbf24', desc: 'Lấy dữ liệu từ trang HTML.' },
    { name: 'pyfiglet', cat: 'fun', icon: 'type', color: '#c084fc', desc: 'Chữ lớn vẽ bằng ký tự ASCII.' },
  ];
  /*i18n-on*/
  const normPkg = (n) => String(n).toLowerCase().replace(/[-_.]+/g, '-');
  let installed = [], pkgCat = 'all', pkgQuery = '';
  const busyPkgs = new Set();
  let pkgToTerm = false;
  const pkgOpen = () => !$('#pkgView').hidden;
  const isInstalled = (name) => installed.find((p) => normPkg(p.name) === normPkg(name));

  async function loadPkgs() {
    try { installed = await api.pkg.list(); } catch (e) { installed = []; toast(errMsg(e), 'err'); }
    if (pkgOpen()) renderPkgs();
  }
  function pkgCard(name, info) {
    const inst = isInstalled(name);
    const busy = busyPkgs.has(normPkg(name));
    const btn = busy
      ? `<button class="btn" disabled><span class="spinner"></span>${esc(tr('Đang cài…'))}</button>`
      : inst
        ? `<button class="btn ghost" data-rm="${esc(inst.name)}">${esc(tr('Gỡ'))}</button>`
        : `<button class="btn inst" data-install="${esc(name)}">${esc(tr('Cài'))}</button>`;
    return `<div class="pcard ${inst ? 'is-in' : ''}">
      <div class="pc-ic" style="--c:${info.color || '#8a91a0'}">${icon(info.icon || 'package')}</div>
      <div class="pc-main">
        <div class="pc-name">${esc(name)}${inst ? `<span class="pc-ver">${esc(inst.version)}</span>` : ''}</div>
        <div class="pc-desc">${esc(info.desc ? tr(info.desc) : info.summary || '')}</div>
        ${info.size && !inst ? `<div class="pc-size">${esc(info.size)}</div>` : ''}
      </div>
      <div class="pc-act">${btn}</div>
    </div>`;
  }
  function renderPkgs() {
    const q = pkgQuery.trim().toLowerCase();
    const match = (n, d) => !q || n.toLowerCase().includes(q) || (d && d.toLowerCase().includes(q));
    let cards = [];
    if (pkgCat === 'installed') {
      cards = installed.filter((p) => match(p.name, p.summary)).map((p) => {
        const c = CATALOG.find((x) => normPkg(x.name) === normPkg(p.name));
        return pkgCard(p.name, c || { summary: p.summary });
      });
    } else {
      cards = CATALOG.filter((c) => (pkgCat === 'all' || c.cat === pkgCat) && match(c.name, tr(c.desc))).map((c) => pkgCard(c.name, c));
    }
    // Gõ tên không có trong danh sách: cho cài thẳng từ PyPI
    const raw = pkgQuery.trim();
    const valid = /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(raw);
    const known = CATALOG.some((c) => normPkg(c.name) === normPkg(raw)) || isInstalled(raw);
    const pypi = raw && valid && !known
      ? `<div class="pkg-any">${pkgCard(raw, { icon: 'package', summary: tr('Cài “{p0}” từ PyPI (pypi.org).', { p0: raw }) })}</div>` : '';
    // Có kết quả trong danh sách thì thẻ "cài từ PyPI" nằm cuối; không có thì lên đầu
    const grid = cards.length ? `<div class="pgrid">${cards.join('')}</div>` : '';
    const empty = !cards.length && !pypi ? `<div class="empty">${esc(pkgCat === 'installed' && !q ? tr('Chưa cài thư viện nào.') : tr('Không có thư viện nào khớp.'))}</div>` : '';
    $('#pkgBody').innerHTML = cards.length ? grid + (pypi ? `<div class="mini-label pkg-or">${esc(tr('Không thấy thư viện cần tìm?'))}</div>${pypi}` : '') : pypi + empty;
    $('#pkgNav').innerHTML = PKG_CATS.map(([id, label]) => `<button data-pcat="${id}" class="${id === pkgCat ? 'on' : ''}">${esc(tr(label))}${id === 'installed' && installed.length ? ` <span class="cnt">${installed.length}</span>` : ''}</button>`).join('');
    $('#pkgTitle').textContent = tr('Thư viện');
    $('#pkgSearch').placeholder = tr('Tìm, hoặc gõ tên bất kỳ thư viện nào trên PyPI');
  }
  function openPkgs() { closeSettings(); $('#pkgView').hidden = false; renderPkgs(); loadPkgs(); $('#pkgSearch').focus(); }
  function closePkgs() { $('#pkgView').hidden = true; if (editor && active) editor.focus(); }

  api.pkg.onLog((d) => {
    const box = $('#pkgLog');
    box.textContent += d;
    box.scrollTop = box.scrollHeight;
    if (pkgToTerm) termWrite(d, 'sys');
  });
  async function installPkg(spec, toTerm = false) {
    spec = String(spec || '').trim();
    const key = normPkg(spec);
    if (!spec || busyPkgs.size) { if (busyPkgs.size) toast(tr('Đang cài một thư viện khác, hãy đợi xong.')); return false; }
    busyPkgs.add(key); pkgToTerm = toTerm;
    $('#pkgLog').textContent = '';
    if (pkgOpen()) renderPkgs();
    const r = await api.pkg.install(spec).catch((e) => ({ ok: false, error: errMsg(e) }));
    busyPkgs.delete(key); pkgToTerm = false;
    if (r.ok) toast(tr('Đã cài {p0}.', { p0: spec }), 'ok');
    else { toast(tr('Không cài được {p0}: {p1}', { p0: spec, p1: r.error || '' }), 'err', 8000); $('#pkgLogBox').open = true; }
    await loadPkgs();
    return r.ok;
  }
  async function uninstallPkg(name) {
    const ok = await modal({ title: tr('Gỡ {p0}?', { p0: name }), text: tr('Code nào dùng thư viện này sẽ không chạy được cho tới khi cài lại.'), buttons: [{ label: tr('Hủy'), value: null, kind: 'ghost' }, { label: tr('Gỡ'), value: 'ok', kind: 'danger' }] });
    if (!ok) return;
    try { await api.pkg.uninstall(name); toast(tr('Đã gỡ {p0}.', { p0: name }), 'ok'); } catch (e) { toast(errMsg(e), 'err'); }
    loadPkgs();
  }
  // Chạy lỗi vì thiếu thư viện: hiện nút cài ngay trong terminal
  function offerInstall(stderr, tab) {
    const m = /ModuleNotFoundError: No module named '([\w.]+)'/.exec(stderr);
    if (!m) return;
    const mod = m[1].split('.')[0];
    const pkg = MODULE_TO_PKG[mod] || CATALOG.find((c) => normPkg(c.name) === normPkg(mod))?.name || mod;
    const btn = document.createElement('button');
    btn.className = 'term-act';
    btn.textContent = tr('Cài {p0} rồi chạy lại', { p0: pkg });
    btn.onclick = async () => {
      btn.disabled = true;
      termWrite(`\n${tr('Đang cài {p0}…', { p0: pkg })}\n`, 'sys');
      const ok = await installPkg(pkg, true);
      if (ok && tabs.includes(tab)) { if (active !== tab) activate(tab); run(); }
      else btn.disabled = false;
    };
    term().appendChild(btn);
    term().appendChild(document.createTextNode('\n'));
    term().scrollTop = term().scrollHeight;
  }
  function bindPkgs() {
    $('#btnPkgs').onclick = () => (pkgOpen() ? closePkgs() : openPkgs());
    $('#pkgClose').onclick = closePkgs;
    $('#pkgSearch').addEventListener('input', (e) => { pkgQuery = e.target.value; renderPkgs(); });
    $('#pkgSearch').addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (e.target.value) { e.target.value = ''; pkgQuery = ''; renderPkgs(); } else closePkgs(); }
      if (e.key === 'Enter') {
        // Enter: cài thẳng tên vừa gõ, hoặc thư viện duy nhất còn lại trong danh sách
        const any = $('.pkg-any [data-install]');
        const all = $$('#pkgBody .pgrid [data-install]');
        const target = any || (all.length === 1 ? all[0] : null);
        if (target) { e.preventDefault(); target.click(); }
      }
    });
    $('#pkgView').addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target.id !== 'pkgSearch') { e.preventDefault(); closePkgs(); } });
    $('#pkgNav').addEventListener('click', (e) => { const b = e.target.closest('[data-pcat]'); if (b) { pkgCat = b.dataset.pcat; renderPkgs(); } });
    $('#pkgBody').addEventListener('click', (e) => {
      const i = e.target.closest('[data-install]'); if (i) { installPkg(i.dataset.install); return; }
      const r = e.target.closest('[data-rm]'); if (r) uninstallPkg(r.dataset.rm);
    });
  }

  // ================= Chạy từng dòng =================
  async function startTrace() {
    const tab = active;
    if (!tab) { toast(tr('Hãy mở một tệp Python trước.')); return; }
    openPanel('trace');
    $('#stInfo').innerHTML = tr('<span class="wait"><span class="spinner"></span>Đang ghi lại từng bước…</span>');
    const r = await api.trace.run({ code: tab.model.getValue(), stdinText: $('#traceIn').value });
    if (!r.ok) { $('#stInfo').innerHTML = `<span class="exc">${esc(r.error)}</span>`; return; }
    const d = r.data;
    trace = { data: d, idx: 0, tab, version: tab.model.getAlternativeVersionId() };
    $('#staleBar').hidden = true;
    if (!d.steps.length) {
      const e = d.error;
      $('#stInfo').innerHTML = e ? `<span class="exc">${esc(e.type)}: ${esc(e.msg)}${e.line ? tr(' (dòng {p0})', { p0: (e.line) }) : ''}</span>` : tr('Chương trình không có dòng nào để chạy.');
      if (e && e.line) markErr(e.line);
      $('#traceVars').innerHTML = tr('<div class="empty">Không có bước nào.</div>');
      return;
    }
    $('#stRange').max = d.steps.length - 1;
    showStep(0);
    if (d.error && d.error.type === 'EOFError') {
      toast(tr('Chương trình cần input(). Điền dữ liệu vào ô Input (mỗi dòng một lần nhập) rồi bấm F10 lại.'), 'info', 6000);
      $('#traceIn').focus();
    }
  }
  function resetTrace() {
    trace = null;
    if (editor) traceDecor = editor.deltaDecorations(traceDecor, []);
    $('#staleBar').hidden = true;
    $('#stRange').max = 0;
    $('#stInfo').innerHTML = tr('Bấm <b>Từng dòng</b> (F10) để bắt đầu.');
    $('#traceVars').innerHTML = tr('<div class="empty">Biến sẽ hiện ở đây.</div>');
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
    if (s.e === 'line') what = tr('Sắp chạy dòng được tô vàng.');
    else if (s.e === 'return' && s.f.length <= 1) what = tr('Chạy hết chương trình.');
    else if (s.e === 'return') what = tr('{p0} trả về <span class="ret">{p1}</span>', { p0: (esc(s.f[0].name)), p1: (esc(s.r)) });
    else if (s.e === 'exception') what = tr('<span class="exc">Gặp lỗi: {p0}</span>', { p0: (esc(s.x)) });
    let tail = '';
    if (i === steps.length - 1) {
      if (error) tail = tr('<br><span class="exc">Dừng vì {p0}: {p1}</span>', { p0: (esc(error.type)), p1: (esc(error.msg)) });
      else if (truncated) tail = tr('<br>Đã ghi tối đa 3000 bước (có thể là vòng lặp rất dài).');
      else tail = tr('<br>Chương trình đã chạy xong.');
    }
    $('#stInfo').innerHTML = tr('Bước <b>{p0}</b>/<b>{p1}</b> · dòng <b>{p2}</b><br>{p3}{p4}', { p0: (i + 1), p1: (steps.length), p2: (s.l), p3: (what), p4: (tail) });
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
      return `<div class="frame ${k === 0 ? 'top' : ''}"><h4>${esc(fr.name === '<module>' ? tr('Toàn cục') : fr.name)}${k === 0 && s.f.length > 1 ? tr(' · đang chạy') : ''}</h4>${rows ? `<table class="vtab">${rows}</table>` : tr('<div class="empty">Chưa có biến.</div>')}</div>`;
    }).join('') || tr('<div class="empty">Chưa có biến.</div>');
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
    if (!tab) { toast(tr('Hãy mở một tệp Python trước.')); return; }
    const btn = $('#btnCompare');
    btn.disabled = true;
    $('#predResult').innerHTML = tr('<span class="wait"><span class="spinner"></span>Đang chạy…</span>');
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
      else rows.push(tr('<div class="dline bad">{p0}<span>{p1}<small>Bạn đoán: {p2}</small></span></div>', { p0: (icon('x')), p1: (a === undefined ? tr('<i>(không có dòng này)</i>') : esc(a)), p2: (g === undefined ? tr('(bỏ trống)') : esc(g) || tr('(dòng trống)')) }));
    }
    const perfect = n === 0 || ok === n;
    let html = `<div class="score ${perfect ? 'ok' : 'bad'}">${icon(perfect ? 'check' : 'x')}${perfect ? tr('Chính xác!') : tr('Đúng {p0}/{p1} dòng', { p0: (ok), p1: (n) })}</div>${rows.join('')}`;
    if (r.stderr.trim()) html += tr('<div class="mini-label">Chương trình báo lỗi</div><pre class="out-box" style="color:var(--red)">{p0}</pre>', { p0: (esc(r.stderr.trim().split('\n').slice(-3).join('\n'))) });
    if (!guess && !perfect) html = tr('<div class="empty">Bạn chưa đoán gì. Gõ output vào ô bên trái rồi bấm lại nhé.</div>');
    $('#predResult').innerHTML = html;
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
      $('#accName').textContent = tr('Đăng nhập');
    }
    renderSync();
  }
  function renderSync() {
    const at = S.lastSync ? new Date(S.lastSync) : null;
    $('#sbSync').textContent = ghUser ? (at ? tr('Đã đồng bộ {p0}', { p0: (at.toLocaleString(I18N.lang === 'vi' ? 'vi-VN' : 'en-US', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })) }) : tr('Chưa đồng bộ')) : '';
    $('#btnSync').title = ghUser ? tr('Đẩy code lên GitHub (đồng bộ)') : tr('Đăng nhập GitHub để đồng bộ code');
  }
  async function login() {
    if (!INFO.hasClientId) { toast(tr('Bản này chưa cấu hình đăng nhập GitHub.'), 'err'); return; }
    let d;
    try { d = await api.gh.loginStart(); } catch (e) { toast(tr('Không kết nối được GitHub: {p0}', { p0: (errMsg(e)) }), 'err'); return; }
    let closeFn = null;
    const poll = api.gh.loginPoll(d.device_code, d.interval);
    const res = modal({
      title: tr('Đăng nhập bằng GitHub'),
      html: `<p>${tr('Bấm nút bên dưới để mở GitHub, rồi dán mã này vào (mã đã được sao chép sẵn):')}</p>
        <div class="device-code">${esc(d.user_code)}</div>
        <div class="wait"><span class="spinner"></span>${tr('Đang chờ bạn xác nhận trên GitHub…')}</div>`,
      buttons: [{ label: tr('Hủy'), value: null, kind: 'ghost' }, { label: tr('Mở GitHub'), value: 'open', kind: 'primary', keep: true }],
      onButton: (v) => { if (v === 'open') { api.app.copy(d.user_code); api.app.openExternal(d.verification_uri); } },
      onMount: (_el, close) => { closeFn = close; },
    });
    api.app.copy(d.user_code);
    res.then((v) => { if (v === null) api.gh.loginCancel(); });
    const r = await poll;
    if (closeFn) closeFn('done');
    if (r.ok) { await refreshAccount(); rerender(); toast(tr('Đã đăng nhập: {p0}', { p0: (r.user.name) }), 'ok'); }
    else if (!r.cancelled) toast(r.error || tr('Đăng nhập thất bại.'), 'err');
  }
  async function syncPush() {
    if (!ghUser) { login(); return; }
    const b = $('#btnSync');
    b.classList.add('busy');
    try {
      const r = await api.sync.push();
      S.lastSync = r.at; api.settings.set({ lastSync: r.at }); renderSync();
      toast(tr('Đã đẩy {p0} tệp lên GitHub (Gist bí mật).', { p0: (r.count) }), 'ok');
    } catch (e) { toast(tr('Đồng bộ lỗi: {p0}', { p0: (errMsg(e)) }), 'err'); refreshAccount(); }
    b.classList.remove('busy');
  }
  async function syncPull() {
    const ok = await modal({ title: tr('Kéo code từ GitHub về máy?'), text: tr('Tệp trên GitHub sẽ được ghi vào thư mục “{p0}”. Tệp nào khác bản trên máy sẽ được sao lưu vào .pynum-backup trước khi ghi đè.', { p0: (basename(S.workspace)) }), buttons: [{ label: tr('Hủy'), value: null, kind: 'ghost' }, { label: tr('Kéo về'), value: 'ok', kind: 'primary' }] });
    if (!ok) return;
    const b = $('#btnSync');
    b.classList.add('busy');
    try {
      const r = await api.sync.pull();
      if (r.empty) toast(tr('Trên GitHub chưa có bản đồng bộ nào. Hãy đẩy lên trước.'));
      else {
        toast(tr('Đã kéo về {p0} tệp{p1}.', { p0: (r.count), p1: (r.backedUp ? tr(', sao lưu {p0} tệp cũ', { p0: (r.backedUp) }) : '') }), 'ok');
        for (const t of tabs) if (t.path && !isDirty(t)) { try { const txt = await api.fs.read(t.path); if (txt !== t.model.getValue()) { t.model.setValue(txt); t.saved = t.model.getAlternativeVersionId(); } } catch { /* bỏ */ } }
        renderTabs(); loadTree();
      }
    } catch (e) { toast(tr('Kéo về lỗi: {p0}', { p0: (errMsg(e)) }), 'err'); }
    b.classList.remove('busy');
  }
  async function logout() {
    await api.gh.logout();
    S.lastSync = null; api.settings.set({ lastSync: null });
    await refreshAccount();
    toast(tr('Đã đăng xuất.'));
  }
  function accountMenu(e) {
    if (!ghUser) { login(); return; }
    const r = e.currentTarget.getBoundingClientRect();
    showMenu(r.right - 240, r.bottom + 6, [
      { html: `<div class="ctx-head">${ghUser.avatar ? `<img src="${esc(ghUser.avatar)}" alt="">` : ''}<div><b>${esc(ghUser.name)}</b><small>@${esc(ghUser.login)}</small></div></div>` },
      'sep',
      { label: tr('Đẩy code lên GitHub'), icon: 'cloudUp', action: syncPush },
      { label: tr('Kéo code về máy'), icon: 'cloudDown', action: syncPull },
      { label: tr('Mở trang GitHub của bạn'), icon: 'link', action: () => api.app.openExternal(ghUser.url) },
      'sep',
      { label: tr('Đăng xuất'), icon: 'logout', danger: true, action: logout },
    ], 240);
  }

  // ================= Cập nhật =================
  // Bản mới được tải ngầm và tự cài khi đóng app. Không bắt người dùng khởi động lại.
  function onUpdateEvent(type, data = {}) {
    const manual = upd.manual;
    if (type === 'checking') upd = { state: 'checking', manual };
    else if (type === 'none') upd = { state: 'none' };
    else if (type === 'available' || type === 'progress') upd = { state: 'downloading', version: data.version || upd.version, percent: data.percent || 0, manual };
    else if (type === 'downloaded') upd = { state: 'ready', version: data.version };
    else if (type === 'error') upd = { state: 'error', message: data.message, manual };
    renderUpdate();
  }
  async function checkUpdate() {
    upd = { state: 'checking', manual: true };
    renderUpdate();
    try {
      const r = await api.update.check();
      if (r && r.dev) { upd = { state: 'dev' }; renderUpdate(); }
    } catch (e) { upd = { state: 'error', message: errMsg(e), manual: true }; renderUpdate(); }
  }
  function updStatusText() {
    switch (upd.state) {
      case 'checking': return tr('Đang kiểm tra…');
      case 'none': return tr('Đây là bản mới nhất.');
      case 'downloading': return tr('Đang tải bản {p0} ở chế độ nền… {p1}%', { p0: upd.version || '', p1: Math.round(upd.percent || 0) });
      case 'ready': return tr('Bản {p0} đã sẵn sàng và sẽ tự cài khi bạn đóng app.', { p0: upd.version });
      case 'error': return tr('Không kiểm tra được: {p0}', { p0: upd.message || '' });
      case 'dev': return tr('Cập nhật tự động chỉ chạy ở bản đã cài đặt (.exe).');
      default: return tr('Py-num tự tải bản mới ở chế độ nền và cài khi bạn đóng app.');
    }
  }
  function renderUpdate() {
    const sb = $('#sbUpdate');
    sb.classList.remove('hot');
    sb.textContent = upd.state === 'ready' ? tr('Bản {p0} sẽ cài khi đóng app', { p0: upd.version }) : '';
    sb.title = upd.state === 'ready' ? tr('Bấm để khởi động lại và cài ngay') : '';
    sb.hidden = !sb.textContent;
    if (settingsOpen()) renderSettingsBody();
  }
  function updAction(act) {
    if (act === 'check') checkUpdate();
    else if (act === 'install') api.update.install();
  }

  // ================= Cài đặt =================
  const FONTS = ['Cascadia Code', 'Cascadia Mono', 'Consolas', 'JetBrains Mono', 'Fira Code', 'Source Code Pro', 'Courier New'];
  const LIGATURE_FONTS = new Set(['Cascadia Code', 'JetBrains Mono', 'Fira Code']);
  const fontStack = (f) => `'${f}', 'Cascadia Mono', Consolas, monospace`;
  function fontAvailable(name) {
    const ctx = document.createElement('canvas').getContext('2d');
    const t = 'mmmmmmmmmmlli10OQ@#';
    return ['monospace', 'serif'].some((fb) => {
      ctx.font = `72px ${fb}`; const a = ctx.measureText(t).width;
      ctx.font = `72px '${name}', ${fb}`; return ctx.measureText(t).width !== a;
    });
  }
  let availableFonts = null;
  const getFonts = () => (availableFonts ||= (FONTS.filter(fontAvailable).length ? FONTS.filter(fontAvailable) : ['Consolas']));
  const osReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const motionReduced = () => S.reduceMotion === 'on' || (S.reduceMotion === 'system' && osReduce.matches);
  osReduce.addEventListener('change', () => applyAll());

  function editorOptions() {
    const rm = motionReduced();
    const font = getFonts().includes(S.fontFamily) ? S.fontFamily : (getFonts()[0] || 'Consolas');
    return {
      fontFamily: fontStack(font), fontSize: S.fontSize, lineHeight: Math.round(S.fontSize * S.lineHeight),
      fontLigatures: S.ligatures && LIGATURE_FONTS.has(font),
      renderWhitespace: S.showWhitespace ? 'all' : 'selection',
      wordWrap: S.wordWrap ? 'on' : 'off', minimap: { enabled: S.minimap },
      cursorSmoothCaretAnimation: !rm && S.caretAnimation ? 'on' : 'off',
      smoothScrolling: !rm && S.smoothScrolling,
      cursorBlinking: rm ? 'solid' : S.cursorBlinking,
      quickSuggestions: S.quickSuggestions ? { other: 'on', comments: 'off', strings: 'off' } : false,
      suggestOnTriggerCharacters: S.quickSuggestions,
      acceptSuggestionOnEnter: S.acceptOnEnter ? 'on' : 'off',
      autoClosingBrackets: S.autoClose ? 'languageDefined' : 'never',
      autoClosingQuotes: S.autoClose ? 'languageDefined' : 'never',
    };
  }
  function applyAll() {
    const root = document.documentElement;
    root.dataset.theme = S.theme;
    root.classList.toggle('reduce-motion', motionReduced());
    root.style.setProperty('--term-size', `${S.termFontSize}px`);
    api.app.setZoom(S.uiZoom / 100);
    if (monaco) monaco.editor.setTheme(S.theme === 'light' ? 'pynum-light' : 'pynum-dark');
    if (editor) { editor.updateOptions(editorOptions()); monaco.editor.remeasureFonts(); }
  }
  function applySettings(patch) {
    const themeChanged = 'theme' in patch && patch.theme !== S.theme;
    Object.assign(S, patch);
    api.settings.set(patch);
    if (themeChanged) api.app.setTheme(S.theme);
    applyAll();
    if ('language' in patch) applyLanguage();
  }
  // Đổi ngôn ngữ ngay, không cần khởi động lại
  function applyLanguage() {
    I18N.lang = S.language;
    I18N.applyStatic();
    renderTabs(); renderTree(); renderSync(); renderUpdate();
    if (!$('#welcome').hidden || !tabs.length) showWelcome();
    refreshAccount();
    api.app.pythonVersion().then(showPython);
    setRunning(!!currentRun);
    if (trace) showStep(trace.idx); else resetTrace();
    const pos = editor && editor.getPosition();
    if (pos) $('#sbPos').textContent = tr('Dòng {p0}, Cột {p1}', { p0: pos.lineNumber, p1: pos.column });
  }
  function zoom(d) { applySettings({ fontSize: d === 0 ? 15 : Math.max(10, Math.min(32, S.fontSize + d)) }); }

  /*i18n-off*/
  const SHORTCUTS = [
    ['Chạy chương trình', 'F5'], ['Dừng chương trình', 'Shift+F5'], ['Chạy từng dòng / bước tiếp', 'F10'], ['Bước trước', 'Shift+F10'],
    ['Mở nhanh tệp theo tên', 'Ctrl+P'], ['Tệp mới', 'Ctrl+N'], ['Mở tệp', 'Ctrl+O'], ['Lưu', 'Ctrl+S'], ['Lưu thành', 'Ctrl+Shift+S'],
    ['Đóng tab', 'Ctrl+W'], ['Chuyển tab', 'Ctrl+Tab'], ['Tìm trong tệp', 'Ctrl+F'], ['Tìm và thay thế', 'Ctrl+H'],
    ['Chú thích / bỏ chú thích dòng', 'Ctrl+/'], ['Nhân đôi dòng', 'Shift+Alt+↓'], ['Di chuyển dòng', 'Alt+↑ / Alt+↓'],
    ['Thêm con trỏ', 'Alt+Click'], ['Ẩn/hiện terminal', 'Ctrl+`'], ['Ẩn/hiện thư mục', 'Ctrl+B'],
    ['Phóng to / thu nhỏ chữ code', 'Ctrl+= / Ctrl+-'], ['Cỡ chữ mặc định', 'Ctrl+0'], ['Đổi tên tệp (trong cây thư mục)', 'F2'],
    ['Xóa tệp (trong cây thư mục)', 'Delete'], ['Thư viện Python', 'Ctrl+Shift+X'], ['Cài đặt', 'Ctrl+,'],
  ];
  /*i18n-on*/

  // ================= Trang cài đặt =================
  let settingsDefaults = null, settingsQuery = '', settingsCat = 'look';
  const settingsOpen = () => !$('#settingsView').hidden;
  const SET_CATS = [
    ['look', 'Giao diện'], ['editor', 'Trình soạn thảo'], ['motion', 'Chuyển động'], ['run', 'Chạy code'],
    ['files', 'Tệp và thư mục'], ['account', 'Tài khoản'], ['updates', 'Giới thiệu và cập nhật'], ['keys', 'Phím tắt'],
  ];
  function settingDefs() {
    const rm = motionReduced();
    const fonts = getFonts();
    const curFont = fonts.includes(S.fontFamily) ? S.fontFamily : fonts[0];
    const ligOk = LIGATURE_FONTS.has(curFont);
    return [
      { cat: 'look', id: 'language', title: tr('Ngôn ngữ'), type: 'select', options: [['en', 'English'], ['vi', 'Tiếng Việt']] },
      { cat: 'look', id: 'theme', title: tr('Chủ đề'), type: 'select', options: [['dark', tr('Tối')], ['light', tr('Sáng')]] },
      { cat: 'look', id: 'uiZoom', title: tr('Cỡ giao diện'), desc: tr('Phóng to menu, nút và thanh bên.'), type: 'select', options: [90, 100, 110, 125, 150].map((v) => [v, `${v}%`]) },
      { cat: 'editor', id: 'fontFamily', title: tr('Font chữ'), desc: tr('Chỉ hiện các font có trên máy.'), type: 'select', options: fonts.map((f) => [f, f]), value: curFont },
      { cat: 'editor', id: 'fontSize', title: tr('Cỡ chữ'), type: 'number', min: 10, max: 32 },
      { cat: 'editor', id: 'lineHeight', title: tr('Khoảng cách dòng'), type: 'select', options: [[1.35, tr('Gọn')], [1.55, tr('Vừa')], [1.8, tr('Thoáng')]] },
      { cat: 'editor', id: 'ligatures', title: tr('Ghép ký tự'), type: 'bool', label: tr('Hiện != thành ≠ và -> thành →.'), disabled: !ligOk, note: ligOk ? '' : tr('Font {p0} không hỗ trợ.', { p0: curFont }) },
      { cat: 'editor', id: 'showWhitespace', title: tr('Khoảng trắng'), type: 'bool', label: tr('Hiện dấu cách và tab.') },
      { cat: 'editor', id: 'wordWrap', title: tr('Xuống dòng'), type: 'bool', label: tr('Tự xuống dòng khi dòng dài hơn khung.') },
      { cat: 'editor', id: 'minimap', title: 'Minimap', type: 'bool', label: tr('Hiện minimap bên phải.') },
      { cat: 'editor', id: 'quickSuggestions', title: tr('Gợi ý'), type: 'bool', label: tr('Tự hiện gợi ý khi gõ.') },
      { cat: 'editor', id: 'acceptOnEnter', title: tr('Chọn gợi ý bằng Enter'), type: 'bool', label: tr('Khi tắt, Enter luôn xuống dòng và dùng Tab để chọn gợi ý.') },
      { cat: 'editor', id: 'autoClose', title: tr('Tự đóng ngoặc'), type: 'bool', label: tr('Tự thêm ngoặc và dấu nháy đóng.') },
      { cat: 'motion', id: 'reduceMotion', title: tr('Giảm chuyển động'), desc: tr('Tắt hiệu ứng trượt, cuộn mượt và nhấp nháy.'), type: 'select', options: [['system', tr('Theo Windows')], ['on', tr('Bật')], ['off', tr('Tắt')]] },
      { cat: 'motion', id: 'caretAnimation', title: tr('Con trỏ'), type: 'bool', label: tr('Con trỏ trượt mượt.'), disabled: rm },
      { cat: 'motion', id: 'smoothScrolling', title: tr('Cuộn'), type: 'bool', label: tr('Cuộn mượt.'), disabled: rm },
      { cat: 'motion', id: 'cursorBlinking', title: tr('Con trỏ nhấp nháy'), type: 'select', options: [['smooth', tr('Mờ dần')], ['blink', tr('Nhấp nháy')], ['solid', tr('Đứng yên')]], disabled: rm },
      { cat: 'run', id: 'clearOnRun', title: 'Terminal', type: 'bool', label: tr('Xóa terminal mỗi lần chạy.') },
      { cat: 'run', id: 'termFontSize', title: tr('Cỡ chữ terminal'), type: 'number', min: 10, max: 26 },
      { cat: 'files', id: 'autoSave', title: tr('Tự động lưu'), type: 'bool', label: tr('Lưu sau khi ngừng gõ 1 giây.') },
      { cat: 'files', id: 'workspace', title: tr('Thư mục làm việc'), type: 'folder' },
    ];
  }
  const sameVal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function settingHtml(d) {
    const val = d.value !== undefined ? d.value : S[d.id];
    const mod = settingsDefaults && d.id in settingsDefaults && !sameVal(S[d.id], settingsDefaults[d.id]) && d.type !== 'folder';
    let ctl = '';
    if (d.type === 'bool') ctl = `<label class="chk"><input type="checkbox" data-id="${d.id}" ${val ? 'checked' : ''} ${d.disabled ? 'disabled' : ''}><span>${esc(d.label)}</span></label>`;
    else if (d.type === 'select') ctl = `<select class="dd" data-id="${d.id}" ${d.disabled ? 'disabled' : ''}>${d.options.map(([v, l]) => `<option value="${esc(JSON.stringify(v))}" ${sameVal(v, val) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    else if (d.type === 'number') ctl = `<input type="number" class="numin" data-id="${d.id}" value="${esc(val)}" min="${d.min}" max="${d.max}" step="1">`;
    else if (d.type === 'folder') ctl = `<div class="pathrow"><code>${esc(val)}</code><button class="lnk" data-act="ws">${esc(tr('Đổi…'))}</button></div>`;
    return `<div class="st ${mod ? 'mod' : ''} ${d.disabled ? 'off' : ''}" data-setting="${d.id}">
      <div class="st-title">${esc(d.title)}${mod ? `<button class="st-reset" data-reset="${d.id}" title="${esc(tr('Đặt lại về mặc định'))}">${icon('refresh')}</button>` : ''}</div>
      ${d.desc ? `<div class="st-desc">${esc(d.desc)}</div>` : ''}
      ${ctl}
      ${d.note ? `<div class="st-note">${esc(d.note)}</div>` : ''}
    </div>`;
  }
  function specialSection(cat) {
    if (cat === 'account') {
      return ghUser
        ? `<div class="st"><div class="st-title">GitHub</div><div class="st-desc">${esc(tr('Đã đăng nhập: {p0}', { p0: `${ghUser.name} (@${ghUser.login})` }))}</div><div class="btnrow"><button class="btn" data-act="logout">${esc(tr('Đăng xuất'))}</button></div></div>`
        : `<div class="st"><div class="st-title">GitHub</div><div class="st-desc">${esc(tr('Đăng nhập để đồng bộ code giữa các máy qua một Gist bí mật.'))}</div><div class="btnrow"><button class="btn" data-act="login">${esc(tr('Đăng nhập GitHub'))}</button></div></div>`;
    }
    if (cat === 'updates') {
      const busy = ['checking', 'downloading'].includes(upd.state);
      return `<div class="st"><div class="st-title">Py-num IDE ${esc(INFO.version)}</div><div class="st-desc">${esc(updStatusText())}</div>
        ${upd.state === 'downloading' ? `<div class="bar"><i style="width:${Math.round(upd.percent || 0)}%"></i></div>` : ''}
        <div class="btnrow"><button class="btn" data-upd="check" ${busy ? 'disabled' : ''}>${esc(tr('Kiểm tra cập nhật'))}</button>${upd.state === 'ready' ? `<button class="btn" data-upd="install">${esc(tr('Khởi động lại và cài ngay'))}</button>` : ''}</div></div>
        <div class="st"><div class="st-title">${esc(tr('Mã nguồn mở'))}</div><div class="st-desc">${esc(tr('Py-num miễn phí và mã nguồn mở (giấy phép MIT).'))}</div><div class="btnrow"><button class="btn" data-act="repo">GitHub</button></div></div>
        ${INFO.donateUrl ? `<div class="st"><div class="st-title">${esc(tr('Ủng hộ Py-num'))}</div><div class="st-desc">${esc(tr('Nếu Py-num giúp ích cho bạn, bạn có thể mời mình một ly cà phê. Hoàn toàn tự nguyện.'))}</div><div class="btnrow"><button class="btn coffee" data-act="donate">${icon('coffee')}${esc(tr('Mời một ly cà phê'))}</button></div></div>` : ''}`;
    }
    if (cat === 'keys') return `<table class="keys">${SHORTCUTS.map(([a, k]) => `<tr><td>${esc(tr(a))}</td><td><kbd>${esc(k)}</kbd></td></tr>`).join('')}</table>`;
    return '';
  }
  function renderSettingsBody() {
    const q = settingsQuery.trim().toLowerCase();
    const defs = settingDefs();
    const match = (d) => !q || [d.title, d.desc, d.label, d.id].filter(Boolean).join(' ').toLowerCase().includes(q);
    const html = SET_CATS.map(([cat, name]) => {
      let inner = defs.filter((d) => d.cat === cat && match(d)).map(settingHtml).join('');
      if (!inner && ['account', 'updates', 'keys'].includes(cat) && (!q || tr(name).toLowerCase().includes(q) || cat === 'keys' && SHORTCUTS.some(([a]) => tr(a).toLowerCase().includes(q)))) inner = specialSection(cat);
      return inner ? `<section data-cat="${cat}"><h2>${esc(tr(name))}</h2>${inner}</section>` : '';
    }).join('');
    const body = $('#setBody');
    const st = body.scrollTop;
    body.innerHTML = html || `<div class="empty">${esc(tr('Không có cài đặt nào khớp.'))}</div>`;
    body.scrollTop = st;
    $('#setNav').innerHTML = SET_CATS.map(([cat, name]) => `<button data-nav="${cat}" class="${cat === settingsCat ? 'on' : ''}" ${q && !body.querySelector(`[data-cat="${cat}"]`) ? 'disabled' : ''}>${esc(tr(name))}</button>`).join('');
    $('#setSearch').placeholder = tr('Tìm cài đặt');
    $('#setTitle').textContent = tr('Cài đặt');
  }
  async function openSettings(cat) {
    if (pkgOpen()) closePkgs();
    settingsDefaults ||= await api.settings.defaults();
    const v = $('#settingsView');
    v.hidden = false;
    renderSettingsBody();
    if (cat) { settingsCat = cat; $(`#setBody [data-cat="${cat}"]`)?.scrollIntoView({ block: 'start' }); renderSettingsNav(); }
    $('#setSearch').focus();
  }
  function closeSettings() { $('#settingsView').hidden = true; if (editor && active) editor.focus(); }
  function renderSettingsNav() { $$('#setNav button').forEach((b) => b.classList.toggle('on', b.dataset.nav === settingsCat)); }
  const rerender = () => { if (settingsOpen()) renderSettingsBody(); };
  function bindSettingsView() {
    const body = $('#setBody');
    $('#setClose').onclick = closeSettings;
    $('#setSearch').addEventListener('input', (e) => { settingsQuery = e.target.value; renderSettingsBody(); });
    $('#setSearch').addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (e.target.value) { e.target.value = ''; settingsQuery = ''; renderSettingsBody(); } else closeSettings(); }
    });
    $('#settingsView').addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target.id !== 'setSearch') { e.preventDefault(); closeSettings(); } });
    $('#setNav').addEventListener('click', (e) => {
      const b = e.target.closest('[data-nav]'); if (!b) return;
      settingsCat = b.dataset.nav; renderSettingsNav();
      $(`#setBody [data-cat="${settingsCat}"]`)?.scrollIntoView({ block: 'start', behavior: motionReduced() ? 'auto' : 'smooth' });
    });
    body.addEventListener('scroll', () => {
      const top = body.getBoundingClientRect().top;
      let cur = null;
      $$('section', body).forEach((s) => { if (s.getBoundingClientRect().top - top < 60) cur = s.dataset.cat; });
      if (!cur) cur = body.querySelector('section')?.dataset.cat;
      if (cur && cur !== settingsCat) { settingsCat = cur; renderSettingsNav(); }
    }, { passive: true });
    body.addEventListener('change', (e) => {
      const el = e.target.closest('[data-id]'); if (!el) return;
      const id = el.dataset.id;
      if (el.type === 'checkbox') applySettings({ [id]: el.checked });
      else if (el.tagName === 'SELECT') applySettings({ [id]: JSON.parse(el.value) });
      else if (el.type === 'number') {
        const d = settingDefs().find((x) => x.id === id);
        const n = Math.round(Number(el.value));
        applySettings({ [id]: Number.isFinite(n) ? Math.max(d.min, Math.min(d.max, n)) : settingsDefaults[id] });
      }
      renderSettingsBody();
    });
    body.addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.reset) { applySettings({ [b.dataset.reset]: settingsDefaults[b.dataset.reset] }); renderSettingsBody(); }
      else if (b.dataset.upd) updAction(b.dataset.upd);
      else if (b.dataset.act === 'ws') { await openFolder(); renderSettingsBody(); }
      else if (b.dataset.act === 'login') { await login(); renderSettingsBody(); }
      else if (b.dataset.act === 'logout') { await logout(); renderSettingsBody(); }
      else if (b.dataset.act === 'repo') api.app.openExternal('https://github.com/cnumtaken/py-num-ide');
      else if (b.dataset.act === 'donate' && INFO.donateUrl) api.app.openExternal(INFO.donateUrl);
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

  function modal({ title, text, html, input, buttons = [{ label: 'OK', value: 'ok', kind: 'primary' }], wide, cls = '', onMount, onButton }) {
    return new Promise((resolve) => {
      const ov = document.createElement('div');
      ov.className = 'overlay';
      ov.innerHTML = `<div class="modal ${wide ? 'wide' : ''} ${cls}" role="dialog" aria-modal="true"><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${html || ''}${input ? `<input type="text" spellcheck="false" value="${esc(input.value || '')}">` : ''}<div class="actions">${buttons.map((b, i) => `<button class="btn ${b.kind || ''}" data-b="${i}">${esc(b.label)}</button>`).join('')}</div></div>`;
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
        const r = await modal({ title: tr('Có {p0} tệp chưa lưu', { p0: (dirty.length) }), text: dirty.map((t) => t.name).join(', '), buttons: [{ label: tr('Hủy'), value: null, kind: 'ghost' }, { label: tr('Không lưu'), value: 'discard' }, { label: tr('Lưu tất cả'), value: 'save', kind: 'primary' }] });
        if (!r) return;
        if (r === 'save') for (const t of dirty) if (!(await saveTab(t, false, true))) return;
      }
    }
    const openTabs = tabs.map((t) => (t.path ? { path: t.path } : { name: t.name, content: t.model.getValue(), dirty: isDirty(t) }));
    await api.settings.set({ openTabs, activeTab: active ? tabs.indexOf(active) : null });
    api.app.closeConfirmed();
  }

  // ================= Kéo thả =================
  const T_TAB = 'application/x-pynum-tab';
  const T_PATH = 'application/x-pynum-path';
  let dragTabId = null, dragPath = null, hoverOpenTimer = null, hoverOpenPath = null;
  const isInside = (child, parent) => {
    const c = child.toLowerCase().replace(/[\\/]+$/, ''), p = parent.toLowerCase().replace(/[\\/]+$/, '');
    return c === p || c.startsWith(`${p}\\`) || c.startsWith(`${p}/`);
  };
  const hasType = (e, t) => [...(e.dataTransfer?.types || [])].includes(t);
  const clearDropMarks = () => { $$('.drop-before,.drop-after,.drop-into').forEach((el) => el.classList.remove('drop-before', 'drop-after', 'drop-into')); $('#tree').classList.remove('drop-root'); $('#editorWrap').classList.remove('drop-open'); };

  // Sắp xếp tab
  function bindTabDrag() {
    const host = $('#tabs');
    host.addEventListener('dragstart', (e) => {
      const el = e.target.closest('.tab'); if (!el) return;
      dragTabId = el.dataset.id;
      e.dataTransfer.setData(T_TAB, dragTabId);
      e.dataTransfer.effectAllowed = 'move';
    });
    host.addEventListener('dragover', (e) => {
      if (!dragTabId) return;
      e.preventDefault();
      clearDropMarks();
      const el = e.target.closest('.tab');
      if (!el || el.dataset.id === dragTabId) return;
      const r = el.getBoundingClientRect();
      el.classList.add(e.clientX < r.left + r.width / 2 ? 'drop-before' : 'drop-after');
    });
    host.addEventListener('drop', (e) => {
      if (!dragTabId) return;
      e.preventDefault(); e.stopPropagation();
      const el = e.target.closest('.tab');
      const from = tabs.findIndex((t) => t.id === dragTabId);
      if (el && el.dataset.id !== dragTabId && from >= 0) {
        const [moved] = tabs.splice(from, 1);
        let to = tabs.findIndex((t) => t.id === el.dataset.id);
        const r = el.getBoundingClientRect();
        if (e.clientX >= r.left + r.width / 2) to++;
        tabs.splice(to, 0, moved);
        renderTabs(); persistSession();
      }
      clearDropMarks();
    });
    host.addEventListener('dragend', () => { dragTabId = null; clearDropMarks(); });
  }

  // Kéo trong cây thư mục: di chuyển tệp; thả tệp từ Explorer: chép vào
  function treeDropTarget(e) {
    const n = e.target.closest('.node');
    if (!n) return { dir: S.workspace, el: null };
    if (n.dataset.dir) return { dir: n.dataset.path, el: n };
    const parent = dirname(n.dataset.path);
    const pel = $$('.node[data-dir]').find((x) => x.dataset.path === parent) || null;
    return { dir: parent, el: pel };
  }
  function bindTreeDrag() {
    const tree = $('#tree');
    tree.addEventListener('dragstart', (e) => {
      const n = e.target.closest('.node'); if (!n) return;
      dragPath = n.dataset.path;
      e.dataTransfer.setData(T_PATH, dragPath);
      e.dataTransfer.setData('text/plain', dragPath);
      e.dataTransfer.effectAllowed = 'copyMove';
    });
    tree.addEventListener('dragover', (e) => {
      const internal = !!dragPath, external = !internal && hasType(e, 'Files');
      if (!internal && !external) return;
      const { dir, el } = treeDropTarget(e);
      const ok = external || (!isInside(dir, dragPath) && dirname(dragPath).toLowerCase() !== dir.toLowerCase());
      clearDropMarks();
      if (!ok) { e.dataTransfer.dropEffect = 'none'; return; }
      e.preventDefault(); e.stopPropagation();
      e.dataTransfer.dropEffect = internal ? 'move' : 'copy';
      if (el) el.classList.add('drop-into'); else tree.classList.add('drop-root');
      // Giữ chuột trên thư mục đóng ~0,7 giây thì tự mở ra
      if (el && !treeOpen.has(dir) && hoverOpenPath !== dir) {
        clearTimeout(hoverOpenTimer); hoverOpenPath = dir;
        hoverOpenTimer = setTimeout(() => { treeOpen.add(dir); renderTree(); }, 700);
      }
    });
    tree.addEventListener('dragleave', (e) => { if (!tree.contains(e.relatedTarget)) { clearDropMarks(); clearTimeout(hoverOpenTimer); hoverOpenPath = null; } });
    tree.addEventListener('drop', async (e) => {
      const internal = dragPath;
      const files = [...(e.dataTransfer.files || [])].map((f) => api.app.pathForFile(f)).filter(Boolean);
      if (!internal && !files.length) return;
      e.preventDefault(); e.stopPropagation();
      clearDropMarks(); clearTimeout(hoverOpenTimer); hoverOpenPath = null;
      const { dir } = treeDropTarget(e);
      if (internal) await movePath(internal, dir);
      else await copyIn(files, dir);
    });
    tree.addEventListener('dragend', () => { dragPath = null; clearDropMarks(); clearTimeout(hoverOpenTimer); hoverOpenPath = null; });
  }
  async function movePath(src, dir) {
    if (isInside(dir, src) || dirname(src).toLowerCase() === dir.toLowerCase()) return;
    const dest = join(dir, basename(src));
    try {
      await api.fs.rename(src, dest);
      for (const t of tabs) if (t.path && isInside(t.path, src)) { t.path = dest + t.path.slice(src.length); t.name = basename(t.path); }
      if (selectedPath && isInside(selectedPath, src)) selectedPath = dest + selectedPath.slice(src.length);
      S.recent = (S.recent || []).map((r) => (isInside(r, src) ? dest + r.slice(src.length) : r));
      api.settings.set({ recent: S.recent });
      treeOpen.add(dir);
      renderTabs(); await loadTree(); persistSession();
      toast(tr('Đã chuyển “{p0}” vào {p1}.', { p0: (basename(src)), p1: (dir === S.workspace ? tr('thư mục gốc') : `“${basename(dir)}”`) }), 'ok', 2200);
    } catch (err) { toast(errMsg(err), 'err'); }
  }
  async function copyIn(paths, dir) {
    try {
      const out = await api.fs.copyInto(paths, dir);
      treeOpen.add(dir);
      await loadTree();
      toast(tr('Đã chép {p0} mục vào {p1}.', { p0: (out.length), p1: (dir === S.workspace ? tr('thư mục làm việc') : `“${basename(dir)}”`) }), 'ok', 2400);
      const one = out.length === 1 && findNode(out[0]);
      if (one && !one.dir) openFile(out[0]);
    } catch (err) { toast(tr('Không chép được: {p0}', { p0: (errMsg(err)) }), 'err'); }
  }

  // Thả vào khung code: mở tệp (từ cây thư mục hoặc từ Explorer)
  function bindEditorDrop() {
    const wrap = $('#editorWrap');
    const accepts = (e) => dragPath || (!dragTabId && hasType(e, 'Files'));
    wrap.addEventListener('dragover', (e) => {
      if (!accepts(e)) return;
      e.preventDefault(); e.stopPropagation();
      e.dataTransfer.dropEffect = dragPath ? 'link' : 'copy';
      wrap.classList.add('drop-open');
    });
    wrap.addEventListener('dragleave', (e) => { if (!wrap.contains(e.relatedTarget)) wrap.classList.remove('drop-open'); });
    wrap.addEventListener('drop', async (e) => {
      if (!accepts(e)) return;
      e.preventDefault(); e.stopPropagation();
      wrap.classList.remove('drop-open');
      if (dragPath) { const n = findNode(dragPath); if (n && !n.dir) openFile(dragPath); else if (n) toast(tr('Đây là thư mục. Kéo tệp vào để mở.')); return; }
      for (const f of e.dataTransfer.files) { const p = api.app.pathForFile(f); if (p) await openFile(p); }
    });
    // Ngoài vùng hỗ trợ: chặn trình duyệt tự mở tệp
    document.addEventListener('dragover', (e) => e.preventDefault());
    document.addEventListener('drop', (e) => { e.preventDefault(); clearDropMarks(); });
  }

  // ================= Mở nhanh (Ctrl+P) =================
  function allFiles() {
    const out = [];
    const walk = (nodes) => nodes.forEach((n) => (n.dir ? walk(n.children) : out.push(n.path)));
    walk(treeData);
    return out;
  }
  function fuzzy(q, text) {
    // Khớp lần lượt từng ký tự; điểm cao hơn khi khớp liền nhau hoặc ở đầu từ
    let ti = 0, score = 0, prev = -2; const hits = [];
    const t = text.toLowerCase();
    for (const ch of q.toLowerCase()) {
      if (ch === ' ') continue;
      const k = t.indexOf(ch, ti);
      if (k < 0) return null;
      score += k === prev + 1 ? 5 : 1;
      if (k === 0 || /[\\/_\-. ]/.test(t[k - 1])) score += 3;
      hits.push(k); prev = k; ti = k + 1;
    }
    return { score: score - text.length * 0.01, hits };
  }
  const mark = (text, hits) => [...text].map((c, i) => (hits.includes(i) ? `<b>${esc(c)}</b>` : esc(c))).join('');
  function quickOpen() {
    const rel = (p) => (isInside(p, S.workspace) ? p.slice(S.workspace.length).replace(/^[\\/]/, '') : p);
    const recent = (S.recent || []);
    const files = allFiles();
    const openUntitled = tabs.filter((t) => !t.path);
    const ov = document.createElement('div');
    ov.className = 'overlay palette-ov';
    ov.innerHTML = tr('<div class="palette"><input type="text" spellcheck="false" placeholder="Gõ tên tệp để mở… (↑ ↓ chọn, Enter mở)"><div class="pal-list"></div></div>');
    $('#modalRoot').appendChild(ov);
    const inp = $('input', ov), list = $('.pal-list', ov);
    let items = [], sel = 0;
    const close = () => ov.remove();
    const render = () => {
      const q = inp.value.trim();
      const pool = [
        ...openUntitled.map((t) => ({ tab: t, name: t.name, sub: tr('Chưa lưu') })),
        ...files.map((p) => ({ path: p, name: basename(p), sub: dirname(rel(p)) === rel(p) ? '' : dirname(rel(p)) })),
      ];
      if (!q) {
        const rank = (it) => { const i = it.path ? recent.indexOf(it.path) : -1; const open = tabs.some((t) => (it.tab ? t === it.tab : t.path === it.path)); return (open ? 0 : 1000) + (i >= 0 ? i : 500); };
        items = pool.map((it) => ({ ...it, hits: [] })).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'vi')).slice(0, 60);
      } else {
        items = pool.map((it) => {
          const a = fuzzy(q, it.name); const b = fuzzy(q, it.sub ? `${it.sub}/${it.name}` : it.name);
          if (!a && !b) return null;
          return { ...it, hits: a ? a.hits : [], score: a ? a.score + 10 : b.score };
        }).filter(Boolean).sort((x, y) => y.score - x.score).slice(0, 60);
      }
      sel = Math.min(sel, Math.max(0, items.length - 1));
      list.innerHTML = items.length
        ? items.map((it, i) => `<div class="pal-item ${i === sel ? 'on' : ''}" data-i="${i}">${icon(langFor(it.name) === 'python' ? 'py' : 'file')}<span class="pal-name">${mark(it.name, it.hits)}</span><span class="pal-sub">${esc(it.sub || '')}</span></div>`).join('')
        : `<div class="empty">${files.length ? tr('Không có tệp nào khớp.') : tr('Thư mục làm việc chưa có tệp nào.')}</div>`;
      list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
    };
    const choose = (i) => { const it = items[i]; if (!it) return; close(); if (it.tab) activate(it.tab); else openFile(it.path); };
    inp.addEventListener('input', () => { sel = 0; render(); });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); render(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); render(); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(sel); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); editor && active && editor.focus(); }
    });
    list.addEventListener('mousedown', (e) => { const it = e.target.closest('.pal-item'); if (it) { e.preventDefault(); choose(Number(it.dataset.i)); } });
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
    render();
    inp.focus();
  }

  // ================= Menu tab và phím trong cây thư mục =================
  async function closeMany(list) { for (const t of list) { if (!(await closeTab(t))) return; } }
  function tabMenu(e) {
    const el = e.target.closest('.tab'); if (!el) return;
    e.preventDefault();
    const t = tabs.find((x) => x.id === el.dataset.id);
    const i = tabs.indexOf(t);
    showMenu(e.clientX, e.clientY, [
      { label: tr('Đóng'), icon: 'close', kbd: 'Ctrl+W', action: () => closeTab(t) },
      { label: tr('Đóng các tab khác'), icon: 'close', action: () => closeMany(tabs.filter((x) => x !== t)) },
      { label: tr('Đóng các tab bên phải'), icon: 'close', action: () => closeMany(tabs.slice(i + 1)) },
      'sep',
      { label: tr('Lưu'), icon: 'save', kbd: 'Ctrl+S', action: () => saveTab(t) },
      ...(t.path ? [
        { label: tr('Hiện trong Explorer'), icon: 'folderOpen', action: () => api.app.reveal(t.path) },
        { label: tr('Sao chép đường dẫn'), icon: 'copy', action: () => api.app.copy(t.path) },
      ] : []),
    ]);
  }
  function visibleNodes() { return $$('#tree .node'); }
  function treeKey(e) {
    if (e.target.closest('input,textarea')) return;
    const nodes = visibleNodes();
    const idx = nodes.findIndex((n) => n.dataset.path === selectedPath);
    const cur = nodes[idx];
    const select = (n) => { if (!n) return; selectedPath = n.dataset.path; renderTree(); $$('#tree .node').find((x) => x.dataset.path === selectedPath)?.scrollIntoView({ block: 'nearest' }); };
    let handled = true;
    if (e.key === 'ArrowDown') select(nodes[Math.min(nodes.length - 1, idx + 1)] || nodes[0]);
    else if (e.key === 'ArrowUp') select(nodes[Math.max(0, idx - 1)] || nodes[0]);
    else if (e.key === 'ArrowRight' && cur && cur.dataset.dir) { if (!treeOpen.has(selectedPath)) { treeOpen.add(selectedPath); renderTree(); } }
    else if (e.key === 'ArrowLeft' && cur) {
      if (cur.dataset.dir && treeOpen.has(selectedPath)) { treeOpen.delete(selectedPath); renderTree(); }
      else { const parent = dirname(selectedPath); const pn = nodes.find((n) => n.dataset.path === parent); if (pn) select(pn); }
    }
    else if (e.key === 'Enter' && cur) { if (cur.dataset.dir) { treeOpen.has(selectedPath) ? treeOpen.delete(selectedPath) : treeOpen.add(selectedPath); renderTree(); } else openFile(selectedPath); }
    else if (e.key === 'F2' && cur) renamePath(selectedPath);
    else if (e.key === 'Delete' && cur) deletePath(selectedPath);
    else handled = false;
    if (handled) e.preventDefault();
  }

  // ================= Gắn sự kiện =================
  function bindUI() {
    $('#btnRun').onclick = run;
    $('#btnStop').onclick = stopRun;
    $('#btnTrace').onclick = startTrace;
    $('#btnRetrace').onclick = startTrace;
    $('#btnPredict').onclick = () => openPanel('predict');
    $('#btnCompare').onclick = compare;
    $('#btnSettings').onclick = () => (settingsOpen() ? closeSettings() : openSettings());
    bindSettingsView();
    $('#btnAccount').onclick = accountMenu;
    $('#btnSync').onclick = syncPush;
    $('#sbUpdate').onclick = () => { if (upd.state === 'ready') updAction('install'); };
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
        { label: tr('Tệp mới'), icon: 'filePlus', kbd: 'Ctrl+N', action: newUntitled },
        { label: tr('Mở tệp…'), icon: 'file', kbd: 'Ctrl+O', action: openDialog },
        { label: tr('Mở thư mục…'), icon: 'folderOpen', action: openFolder },
        { label: tr('Tìm tệp theo tên…'), icon: 'search', kbd: 'Ctrl+P', action: quickOpen },
        'sep',
        { label: tr('Lưu'), icon: 'save', kbd: 'Ctrl+S', action: () => active && saveTab(active) },
        { label: tr('Lưu thành…'), icon: 'save', kbd: 'Ctrl+Shift+S', action: () => active && saveTab(active, true) },
        'sep',
        { label: tr('Đóng tab'), icon: 'close', kbd: 'Ctrl+W', action: () => active && closeTab(active) },
        { label: tr('Thư viện Python'), icon: 'package', kbd: 'Ctrl+Shift+X', action: openPkgs },
        { label: tr('Cài đặt'), icon: 'gear', kbd: 'Ctrl+,', action: () => openSettings() },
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
      $('#tree').focus({ preventScroll: true });
      if (n.dataset.dir) { treeOpen.has(p) ? treeOpen.delete(p) : treeOpen.add(p); renderTree(); }
      else openFile(p).then(() => $('#tree').focus({ preventScroll: true })); // giữ tiêu điểm ở cây để dùng F2, Delete, mũi tên
    });
    $('#tree').addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const n = e.target.closest('.node');
      if (!n) {
        showMenu(e.clientX, e.clientY, [{ label: tr('Tệp mới'), icon: 'filePlus', action: () => createFile(S.workspace) }, { label: tr('Thư mục mới'), icon: 'folderPlus', action: () => createFolder(S.workspace) }, { label: tr('Mở trong Explorer'), icon: 'folderOpen', action: () => api.app.reveal(S.workspace) }]);
        return;
      }
      const p = n.dataset.path, isDir = !!n.dataset.dir;
      selectedPath = p; renderTree();
      showMenu(e.clientX, e.clientY, [
        ...(isDir ? [{ label: tr('Tệp mới ở đây'), icon: 'filePlus', action: () => createFile(p) }, { label: tr('Thư mục mới ở đây'), icon: 'folderPlus', action: () => createFolder(p) }] : [{ label: tr('Mở'), icon: 'file', action: () => openFile(p) }, { label: tr('Chạy tệp này'), icon: 'play', action: async () => { if (await openFile(p)) run(); } }]),
        'sep',
        { label: tr('Đổi tên…'), icon: 'file', action: () => renamePath(p) },
        { label: tr('Hiện trong Explorer'), icon: 'folderOpen', action: () => api.app.reveal(p) },
        { label: tr('Sao chép đường dẫn'), icon: 'copy', action: () => api.app.copy(p) },
        'sep',
        { label: tr('Xóa'), icon: 'trash', danger: true, action: () => deletePath(p) },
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
      else if (b.dataset.act === 'keys') openSettings('keys');
      else if (b.dataset.act === 'donate' && INFO.donateUrl) api.app.openExternal(INFO.donateUrl);
      else ({ new: newUntitled, open: openDialog, folder: openFolder, quick: quickOpen })[b.dataset.act]?.();
    });

    document.addEventListener('mousedown', (e) => { if (!e.target.closest('#menu')) hideMenu(); });
    window.addEventListener('blur', hideMenu);
    window.addEventListener('keydown', onKey, true);
    bindTabDrag(); bindTreeDrag(); bindEditorDrop(); bindPkgs();
    $('#sbPython').addEventListener('click', openPkgs);
    $('#tabs').addEventListener('contextmenu', tabMenu);
    $('#tree').addEventListener('keydown', treeKey);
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
    else if (ctrl && (k === 'p' || k === 'P')) quickOpen();
    else if (ctrl && (k === 'n' || k === 'N')) newUntitled();
    else if (ctrl && (k === 'o' || k === 'O')) openDialog();
    else if (ctrl && (k === 'w' || k === 'W')) { if (active) closeTab(active); }
    else if (ctrl && k === 'Tab') { if (tabs.length > 1) activate(tabs[(tabs.indexOf(active) + (e.shiftKey ? tabs.length - 1 : 1)) % tabs.length]); }
    else if (ctrl && k === '`') togglePanel();
    else if (ctrl && (k === 'b' || k === 'B')) document.body.classList.toggle('no-side');
    else if (ctrl && (k === '=' || k === '+')) zoom(1);
    else if (ctrl && k === '-') zoom(-1);
    else if (ctrl && k === '0') zoom(0);
    else if (ctrl && e.shiftKey && (k === 'X' || k === 'x')) { pkgOpen() ? closePkgs() : openPkgs(); }
    else if (ctrl && k === ',') { settingsOpen() ? closeSettings() : openSettings(); }
    else handled = false;
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  }

  boot();
}
