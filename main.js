// Py-num IDE - tiến trình chính (Electron main process)
'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, clipboard, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const { spawn, execFile } = require('child_process');

// Client ID của GitHub OAuth App (không phải bí mật). Đặt trong config.json để dễ đổi.
const EN_MAIN = {
  'Tệp quá lớn (> 5 MB).': 'File is too large (> 5 MB).',
  'Đã có tệp cùng tên.': 'A file with that name already exists.',
  'Đã có tệp/thư mục cùng tên.': 'A file or folder with that name already exists.',
  'Không tìm được tên trống.': 'Could not find a free name.',
  'Không thể chép thư mục vào chính nó.': "A folder can't be copied into itself.",
  'Tất cả': 'All files',
  'Không chạy được Python: {0}': "Couldn't start Python: {0}",
  'Hãy cài Python từ python.org hoặc dùng bản cài đặt có kèm Python.': 'Install Python from python.org or use the installer that bundles Python.',
  '\n⏱ Quá 10 giây, đã dừng (có thể bị lặp vô hạn).\n': '\n⏱ Stopped after 10 seconds (possibly an infinite loop).\n',
  'Quá 10 giây, đã dừng.': 'Stopped after 10 seconds.',
  'Không ghi được kết quả chạy từng dòng.': "Couldn't record the step-through.",
  'Phiên đăng nhập đã hết hạn, hãy đăng nhập lại.': 'Your session expired. Please sign in again.',
  'GitHub báo lỗi {0}: {1}': 'GitHub error {0}: {1}',
  'Bản này chưa được cấu hình GitHub Client ID.': "This build isn't set up with a GitHub Client ID.",
  'Không lấy được mã đăng nhập.': "Couldn't get a sign-in code.",
  'Mã đã hết hạn, hãy thử lại.': 'The code expired. Please try again.',
  'Bạn đã từ chối đăng nhập.': 'You declined the sign-in.',
  'Bạn chưa đăng nhập GitHub.': "You're not signed in to GitHub.",
  'Tên thư viện không hợp lệ.': 'That is not a valid package name.',
  'Đang cài một thư viện khác, hãy đợi xong.': 'Another package is being installed. Please wait for it to finish.',
};
// Dịch chuỗi ở tiến trình chính theo ngôn ngữ trong cài đặt
function tm(s, ...args) {
  const out = settings.language === 'vi' ? s : (EN_MAIN[s] || s);
  return out.replace(/\{(\d)\}/g, (m, i) => (args[i] !== undefined ? String(args[i]) : m));
}

const CONFIG = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')); } catch { return {}; }
})();
const GITHUB_CLIENT_ID = CONFIG.githubClientId || '';
const SYNC_DESC = 'Py-num IDE sync';
const SMOKE = process.env.PYNUM_SMOKE === '1';

let win = null;
let allowClose = false;

// Ghi nhật ký lỗi vào %APPDATA%/Py-num IDE/logs/main.log để chẩn đoán khi app không mở được
function log(...a) {
  try {
    const dir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, 'main.log');
    try { if (fs.statSync(f).size > 512 * 1024) fs.renameSync(f, `${f}.old`); } catch { /* chưa có */ }
    fs.appendFileSync(f, `[${new Date().toISOString()}] ${a.map((x) => (x instanceof Error ? x.stack : String(x))).join(' ')}\n`);
  } catch { /* bỏ qua */ }
}
process.on('uncaughtException', (e) => log('uncaughtException', e));
process.on('unhandledRejection', (e) => log('unhandledRejection', e));

// ---------- Đường dẫn ----------
const resDir = app.isPackaged ? process.resourcesPath : path.join(__dirname, 'resources');
const userDir = () => app.getPath('userData');
const settingsFile = () => path.join(userDir(), 'settings.json');
const authFile = () => path.join(userDir(), 'auth.bin');
const tmpRoot = path.join(os.tmpdir(), 'py-num-ide');

function pythonCmd() {
  const bundled = path.join(resDir, 'python', process.platform === 'win32' ? 'python.exe' : 'bin/python3');
  if (fs.existsSync(bundled)) return { cmd: bundled, args: [], bundled: true };
  if (process.platform === 'win32') return { cmd: 'py', args: ['-3'], bundled: false };
  return { cmd: 'python3', args: [], bundled: false };
}

// Thư viện người dùng cài được để riêng trong AppData, không mất khi cập nhật app
const pkgDir = () => path.join(app.getPath('userData'), 'python-packages');
function pipWheel() {
  const dir = path.join(resDir, 'pip');
  try { const f = fs.readdirSync(dir).find((x) => x.endsWith('.whl')); return f ? path.join(dir, f) : null; } catch { return null; }
}

function pyEnv() {
  return { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1', PYNUM_LANG: settings.language === 'vi' ? 'vi' : 'en', PYNUM_PKGS: pkgDir() };
}

// ---------- Cài đặt ----------
const DEFAULT_SETTINGS = {
  language: 'en', theme: 'dark', uiZoom: 100,
  fontFamily: 'Cascadia Code', fontSize: 15, lineHeight: 1.55, ligatures: false, showWhitespace: false, wordWrap: false, minimap: false,
  reduceMotion: 'system', caretAnimation: true, smoothScrolling: true, cursorBlinking: 'smooth',
  quickSuggestions: true, acceptOnEnter: true, autoClose: true,
  clearOnRun: true, termFontSize: 14, autoSave: true,
  workspace: path.join(app.getPath('documents'), 'Py-num'),
  openTabs: [], activeTab: null, recent: [], gistId: null, panelHeight: 260, sidebarWidth: 240,
};
let settings = { ...DEFAULT_SETTINGS };
function loadSettings() {
  try { settings = { ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) }; } catch { /* lần đầu */ }
}
function saveSettings() {
  try { fs.mkdirSync(userDir(), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2)); } catch (e) { console.error(e); }
}

// ---------- Cửa sổ ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 820, minHeight: 520,
    backgroundColor: settings.theme === 'light' ? '#f6f6f3' : '#101216',
    title: 'Py-num IDE',
    icon: path.join(__dirname, 'build', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: process.platform === 'win32' || process.platform === 'linux'
      ? overlayColors(settings.theme) : undefined,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  // Hiện cửa sổ ngay khi có thể. Không chỉ dựa vào 'ready-to-show' vì trên một số máy Windows sự kiện này không đến.
  const reveal = (why) => {
    if (!win || win.isDestroyed() || win.isVisible()) return;
    log('show window:', why);
    win.show();
  };
  win.once('ready-to-show', () => reveal('ready-to-show'));
  win.webContents.once('did-finish-load', () => reveal('did-finish-load'));
  setTimeout(() => reveal('timeout'), 3000);
  win.webContents.on('render-process-gone', (_e, d) => { log('render-process-gone', JSON.stringify(d)); if (!allowClose && d.reason !== 'clean-exit') win.reload(); });
  win.webContents.on('unresponsive', () => log('renderer unresponsive'));
  win.webContents.on('did-fail-load', (_e, code, desc) => log('did-fail-load', code, desc));
  win.webContents.on('console-message', (_e, level, message, line, src) => { if (level >= 3) log('renderer error:', message, `${path.basename(src || '')}:${line}`); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12' && !app.isPackaged) win.webContents.toggleDevTools();
  });
  win.on('close', (e) => {
    if (allowClose) return;
    e.preventDefault();
    win.webContents.send('app:before-close');
  });
  if (SMOKE) smokeTest();
}

function overlayColors(theme) {
  return theme === 'light'
    ? { color: '#ecebe6', symbolColor: '#2b2d33', height: 40 }
    : { color: '#16181e', symbolColor: '#cdd2dc', height: 40 };
}

function smokeTest() {
  const logs = [];
  win.webContents.on('console-message', (_e, level, message, line, src) => logs.push(`[${level}] ${message} (${path.basename(src || '')}:${line})`));
  win.webContents.once('did-finish-load', () => {
    setTimeout(async () => {
      try {
        if (process.env.PYNUM_SMOKE_JS) await win.webContents.executeJavaScript(process.env.PYNUM_SMOKE_JS);
        await new Promise((r) => setTimeout(r, Number(process.env.PYNUM_SMOKE_WAIT || 1500)));
        const img = await win.webContents.capturePage();
        fs.writeFileSync(process.env.PYNUM_SMOKE_OUT || '/tmp/pynum.png', img.toPNG());
        logs.push(`visible=${win.isVisible()}`);
      } catch (e) { logs.push('SMOKE ERROR ' + e); }
      fs.writeFileSync('/tmp/pynum-console.log', logs.join('\n'));
      allowClose = true; app.quit();
    }, 2500);
  });
}

// ---------- Một phiên bản duy nhất ----------
if (!app.requestSingleInstanceLock() && !SMOKE) {
  app.quit();
} else {
  app.on('second-instance', () => {
    log('second instance');
    if (!win || win.isDestroyed()) { createWindow(); return; }
    if (!win.isVisible()) win.show();
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    log(`start ${app.getVersion()} (${process.platform} ${os.release()})`);
    loadSettings();
    fs.mkdirSync(settings.workspace, { recursive: true });
    seedWorkspace();
    createWindow();
    setupUpdater();
  });
  app.on('window-all-closed', () => app.quit());
}

function seedWorkspace() {
  const f = path.join(settings.workspace, settings.language === 'vi' ? 'chao.py' : 'hello.py');
  try {
    if (fs.readdirSync(settings.workspace).length === 0) {
      fs.writeFileSync(f, settings.language === 'vi'
        ? '# Chào mừng đến Py-num IDE!\n# F5: chạy  ·  F10: chạy từng dòng  ·  Ctrl+S: lưu\n\nten = input("Bạn tên gì? ")\nfor i in range(1, 4):\n    print(f"Lần {i}: chào {ten}!")\n'
        : '# Welcome to Py-num IDE!\n# F5: run  ·  F10: step line by line  ·  Ctrl+S: save\n\nname = input("What is your name? ")\nfor i in range(1, 4):\n    print(f"Round {i}: hello {name}!")\n');
    }
  } catch { /* bỏ qua */ }
}

// ---------- IPC: ứng dụng ----------
ipcMain.handle('app:info', () => {
  const py = pythonCmd();
  return { version: app.getVersion(), packaged: app.isPackaged, platform: process.platform, bundledPython: py.bundled, hasClientId: !!GITHUB_CLIENT_ID, donateUrl: /^https:\/\//.test(CONFIG.donateUrl || '') ? CONFIG.donateUrl : '' };
});
ipcMain.handle('app:pythonVersion', () => new Promise((resolve) => {
  const py = pythonCmd();
  execFile(py.cmd, [...py.args, '--version'], { env: pyEnv(), timeout: 8000 }, (err, out, errOut) => {
    resolve(err ? null : String(out || errOut).trim());
  });
}));
ipcMain.handle('app:closeConfirmed', () => { allowClose = true; saveSettings(); win.close(); });
ipcMain.handle('app:setTheme', (_e, theme) => {
  try { win.setTitleBarOverlay(overlayColors(theme)); } catch { /* macOS */ }
  win.setBackgroundColor(theme === 'light' ? '#f6f6f3' : '#101216');
});
ipcMain.handle('app:openExternal', (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });
ipcMain.handle('app:copy', (_e, text) => clipboard.writeText(String(text)));
ipcMain.handle('app:reveal', (_e, p) => shell.showItemInFolder(p));

ipcMain.handle('settings:get', () => settings);
ipcMain.handle('settings:set', (_e, patch) => { settings = { ...settings, ...patch }; saveSettings(); return settings; });
ipcMain.handle('settings:defaults', () => DEFAULT_SETTINGS);

// ---------- IPC: tệp ----------
const SKIP_DIRS = new Set(['__pycache__', 'node_modules', '.git', '.venv', 'venv', '.pynum-backup', '.idea', '.vscode']);
async function readTree(dir, depth = 0) {
  if (depth > 6) return [];
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const d of entries) {
    if (d.name.startsWith('.') && d.name !== '.env') continue;
    const p = path.join(dir, d.name);
    if (d.isDirectory()) {
      if (SKIP_DIRS.has(d.name)) continue;
      out.push({ name: d.name, path: p, dir: true, children: await readTree(p, depth + 1) });
    } else if (d.isFile()) {
      out.push({ name: d.name, path: p, dir: false });
    }
  }
  out.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, 'vi') : a.dir ? -1 : 1));
  return out;
}
ipcMain.handle('fs:tree', (_e, dir) => readTree(dir));
ipcMain.handle('fs:read', async (_e, p) => {
  const st = await fsp.stat(p);
  if (st.size > 5 * 1024 * 1024) throw new Error(tm('Tệp quá lớn (> 5 MB).'));
  return fsp.readFile(p, 'utf8');
});
ipcMain.handle('fs:write', async (_e, p, text) => { await fsp.mkdir(path.dirname(p), { recursive: true }); await fsp.writeFile(p, text, 'utf8'); return true; });
ipcMain.handle('fs:exists', (_e, p) => fs.existsSync(p));
ipcMain.handle('fs:createFile', async (_e, p) => {
  if (fs.existsSync(p)) throw new Error(tm('Đã có tệp cùng tên.'));
  await fsp.mkdir(path.dirname(p), { recursive: true });
  await fsp.writeFile(p, '', 'utf8'); return p;
});
ipcMain.handle('fs:createDir', async (_e, p) => { await fsp.mkdir(p, { recursive: true }); return p; });
ipcMain.handle('fs:rename', async (_e, a, b) => {
  if (fs.existsSync(b)) throw new Error(tm('Đã có tệp/thư mục cùng tên.'));
  await fsp.rename(a, b); return b;
});
async function uniquePath(p) {
  if (!fs.existsSync(p)) return p;
  const ext = path.extname(p), base = p.slice(0, p.length - ext.length);
  for (let i = 2; i < 1000; i++) { const c = `${base} (${i})${ext}`; if (!fs.existsSync(c)) return c; }
  throw new Error(tm('Không tìm được tên trống.'));
}
ipcMain.handle('fs:copyInto', async (_e, srcs, destDir) => {
  const out = [];
  for (const src of srcs) {
    const rel = path.relative(src, destDir);
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) throw new Error(tm('Không thể chép thư mục vào chính nó.'));
    const dest = await uniquePath(path.join(destDir, path.basename(src)));
    await fsp.cp(src, dest, { recursive: true, errorOnExist: true, force: false });
    out.push(dest);
  }
  return out;
});
ipcMain.handle('fs:trash', async (_e, p) => { await shell.trashItem(p); return true; });

let watcher = null;
let watchTimer = null;
ipcMain.handle('fs:watch', (_e, dir) => {
  if (watcher) { watcher.close(); watcher = null; }
  try {
    watcher = fs.watch(dir, { recursive: true }, () => {
      clearTimeout(watchTimer);
      watchTimer = setTimeout(() => win && win.webContents.send('fs:changed'), 250);
    });
  } catch { /* nền tảng không hỗ trợ recursive */ }
});

ipcMain.handle('dialog:openFile', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Python', extensions: ['py', 'pyw'] }, { name: tm('Tất cả'), extensions: ['*'] }] });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('dialog:openFolder', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('dialog:saveAs', async (_e, defaultPath) => {
  const r = await dialog.showSaveDialog(win, { defaultPath, filters: [{ name: 'Python', extensions: ['py'] }, { name: tm('Tất cả'), extensions: ['*'] }] });
  return r.canceled ? null : r.filePath;
});

// ---------- IPC: chạy code ----------
const procs = new Map();
let runSeq = 0;

async function prepareTarget(code, filePath, tag) {
  if (filePath) return { file: filePath, cwd: path.dirname(filePath) };
  const dir = path.join(tmpRoot, tag);
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'main.py');
  await fsp.writeFile(file, code, 'utf8');
  return { file, cwd: settings.workspace };
}

function killTree(proc) {
  if (!proc || proc.exitCode !== null) return;
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], () => {});
  else proc.kill('SIGKILL');
}

ipcMain.handle('run:start', async (e, { code, filePath }) => {
  const id = ++runSeq;
  const { file, cwd } = await prepareTarget(code, filePath, 'untitled');
  const py = pythonCmd();
  const started = Date.now();
  let proc;
  try {
    proc = spawn(py.cmd, [...py.args, '-u', path.join(resDir, 'run.py'), file], { cwd, env: pyEnv(), windowsHide: true });
  } catch (err) {
    return { id, error: String(err) };
  }
  procs.set(id, proc);
  const send = (ch, data) => { if (!e.sender.isDestroyed()) e.sender.send(ch, id, data); };
  proc.stdout.on('data', (d) => send('run:out', d.toString('utf8')));
  proc.stderr.on('data', (d) => send('run:err', d.toString('utf8')));
  proc.on('error', (err) => send('run:err', `${tm('Không chạy được Python: {0}', err.message)}\n${py.bundled ? '' : tm('Hãy cài Python từ python.org hoặc dùng bản cài đặt có kèm Python.')}\n`));
  proc.on('close', (codeNum, signal) => { procs.delete(id); send('run:exit', { code: codeNum, signal, ms: Date.now() - started }); });
  return { id };
});
ipcMain.handle('run:stdin', (_e, id, text) => {
  const p = procs.get(id);
  if (p && p.stdin.writable) p.stdin.write(text);
});
ipcMain.handle('run:stop', (_e, id) => killTree(procs.get(id)));

// Chạy không tương tác: dùng cho chế độ "Đoán kết quả"
ipcMain.handle('run:capture', async (_e, { code, stdinText }) => {
  const { file, cwd } = await prepareTarget(code, null, 'capture');
  const py = pythonCmd();
  return new Promise((resolve) => {
    let out = '', err = '', done = false;
    const proc = spawn(py.cmd, [...py.args, '-u', path.join(resDir, 'run.py'), file], { cwd, env: { ...pyEnv(), PYNUM_ECHO_INPUT: '1' }, windowsHide: true });
    const timer = setTimeout(() => { if (!done) { killTree(proc); err += tm('\n⏱ Quá 10 giây, đã dừng (có thể bị lặp vô hạn).\n'); } }, 10000);
    proc.stdout.on('data', (d) => { out += d; if (out.length > 200000) killTree(proc); });
    proc.stderr.on('data', (d) => { err += d; });
    proc.on('error', (er) => { err += String(er); });
    proc.on('close', (c) => { done = true; clearTimeout(timer); resolve({ stdout: out, stderr: err, code: c }); });
    proc.stdin.end(stdinText || '');
  });
});

// Chạy từng dòng
ipcMain.handle('trace:run', async (_e, { code, stdinText }) => {
  const { file, cwd } = await prepareTarget(code, null, 'trace');
  const outFile = path.join(tmpRoot, 'trace', 'result.json');
  try { await fsp.unlink(outFile); } catch { /* chưa có */ }
  const py = pythonCmd();
  return new Promise((resolve) => {
    let err = '';
    const proc = spawn(py.cmd, [...py.args, path.join(resDir, 'tracer.py'), file, outFile], { cwd, env: pyEnv(), windowsHide: true });
    const timer = setTimeout(() => { killTree(proc); err += tm('Quá 10 giây, đã dừng.'); }, 10000);
    proc.stderr.on('data', (d) => { err += d; });
    proc.on('error', (er) => { err += String(er); });
    proc.on('close', async () => {
      clearTimeout(timer);
      try { resolve({ ok: true, data: JSON.parse(await fsp.readFile(outFile, 'utf8')) }); }
      catch { resolve({ ok: false, error: err || tm('Không ghi được kết quả chạy từng dòng.') }); }
    });
    proc.stdin.end(stdinText || '');
  });
});

// ---------- Thư viện Python (pip) ----------
let pipBusy = false;
function pipSpawnArgs(pipArgs) {
  const py = pythonCmd();
  const whl = pipWheel();
  if (whl) {
    // Python đi kèm không có pip: chạy pip trực tiếp từ tệp .whl
    const code = `import sys; sys.path.insert(0, ${JSON.stringify(whl)}); from pip._internal.cli.main import main; sys.exit(main())`;
    return { cmd: py.cmd, args: [...py.args, '-c', code, ...pipArgs] };
  }
  return { cmd: py.cmd, args: [...py.args, '-m', 'pip', ...pipArgs] };
}
function runPkgTool(args) {
  const py = pythonCmd();
  return new Promise((resolve, reject) => {
    execFile(py.cmd, [...py.args, path.join(resDir, 'pkgtool.py'), ...args], { env: pyEnv(), timeout: 60000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, out, errOut) => {
      if (err) return reject(new Error(String(errOut || err.message).trim().split('\n').pop()));
      try { resolve(JSON.parse(out)); } catch { reject(new Error(String(out).slice(0, 200))); }
    });
  });
}
ipcMain.handle('pkg:list', () => runPkgTool(['list', pkgDir()]));
ipcMain.handle('pkg:uninstall', (_e, name) => runPkgTool(['uninstall', pkgDir(), String(name)]));
ipcMain.handle('pkg:install', async (e, spec) => {
  spec = String(spec || '').trim();
  // Chỉ nhận tên gói (có thể kèm phiên bản), không nhận tham số tùy ý
  if (!/^[A-Za-z0-9][A-Za-z0-9._\-\[\],]*([<>=!~]=?[A-Za-z0-9.*+!\-]+)?$/.test(spec)) throw new Error(tm('Tên thư viện không hợp lệ.'));
  if (pipBusy) throw new Error(tm('Đang cài một thư viện khác, hãy đợi xong.'));
  pipBusy = true;
  await fsp.mkdir(pkgDir(), { recursive: true });
  const { cmd, args } = pipSpawnArgs(['install', '--target', pkgDir(), '--upgrade', '--disable-pip-version-check', '--no-warn-script-location', '--progress-bar', 'off', spec]);
  const send = (d) => { if (!e.sender.isDestroyed()) e.sender.send('pkg:log', d); };
  return new Promise((resolve) => {
    let err = '';
    const proc = spawn(cmd, args, { env: pyEnv(), windowsHide: true });
    proc.stdout.on('data', (d) => send(d.toString('utf8')));
    proc.stderr.on('data', (d) => { err += d; send(d.toString('utf8')); });
    proc.on('error', (er) => { err += String(er); });
    proc.on('close', (code) => {
      pipBusy = false;
      log('pip install', spec, 'exit', code);
      const last = err.trim().split('\n').filter((l) => /^ERROR:/.test(l)).pop() || err.trim().split('\n').pop() || '';
      resolve(code === 0 ? { ok: true } : { ok: false, error: last.replace(/^ERROR:\s*/, '') });
    });
  });
});

// ---------- GitHub: đăng nhập (Device Flow) ----------
let ghToken = null;
let ghUser = null;
let pollAbort = null;

function loadToken() {
  try {
    const raw = fs.readFileSync(authFile());
    ghToken = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString('utf8');
  } catch { ghToken = null; }
}
function storeToken(t) {
  ghToken = t;
  if (!t) { try { fs.unlinkSync(authFile()); } catch { /* không có */ } return; }
  const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(t) : Buffer.from(t, 'utf8');
  fs.writeFileSync(authFile(), data);
}

async function gh(pathname, opts = {}) {
  const r = await fetch(`https://api.github.com${pathname}`, {
    ...opts,
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', Authorization: `Bearer ${ghToken}`, 'User-Agent': 'Py-num-IDE', ...(opts.headers || {}) },
  });
  if (r.status === 401) { storeToken(null); ghUser = null; throw new Error(tm('Phiên đăng nhập đã hết hạn, hãy đăng nhập lại.')); }
  if (!r.ok) throw new Error(tm('GitHub báo lỗi {0}: {1}', r.status, (await r.text()).slice(0, 200)));
  return r.status === 204 ? null : r.json();
}

async function fetchUser() {
  const u = await gh('/user');
  let avatar = null;
  try {
    const img = await fetch(`${u.avatar_url}${u.avatar_url.includes('?') ? '&' : '?'}s=96`);
    avatar = `data:${img.headers.get('content-type') || 'image/png'};base64,${Buffer.from(await img.arrayBuffer()).toString('base64')}`;
  } catch { /* không có avatar */ }
  ghUser = { login: u.login, name: u.name || u.login, avatar, url: u.html_url };
  return ghUser;
}

ipcMain.handle('gh:me', async () => {
  if (!ghToken) loadToken();
  if (!ghToken) return null;
  if (ghUser) return ghUser;
  try { return await fetchUser(); } catch { return null; }
});

ipcMain.handle('gh:loginStart', async () => {
  if (!GITHUB_CLIENT_ID) throw new Error(tm('Bản này chưa được cấu hình GitHub Client ID.'));
  const r = await fetch('https://github.com/login/device/code', {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: GITHUB_CLIENT_ID, scope: 'gist read:user' }),
  });
  const d = await r.json();
  if (!d.device_code) throw new Error(d.error_description || tm('Không lấy được mã đăng nhập.'));
  return d;
});

ipcMain.handle('gh:loginPoll', async (_e, deviceCode, interval) => {
  if (pollAbort) pollAbort.cancelled = true;
  const token = { cancelled: false };
  pollAbort = token;
  let wait = Math.max(5, interval || 5) * 1000;
  const deadline = Date.now() + 15 * 60 * 1000;
  while (!token.cancelled && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, wait));
    if (token.cancelled) break;
    let d;
    try {
      const r = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: GITHUB_CLIENT_ID, device_code: deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }),
      });
      d = await r.json();
    } catch { continue; } // mất mạng tạm thời
    if (d.access_token) { storeToken(d.access_token); return { ok: true, user: await fetchUser() }; }
    if (d.error === 'slow_down') wait += 5000;
    else if (d.error === 'expired_token') return { ok: false, error: tm('Mã đã hết hạn, hãy thử lại.') };
    else if (d.error === 'access_denied') return { ok: false, error: tm('Bạn đã từ chối đăng nhập.') };
    else if (d.error && d.error !== 'authorization_pending') return { ok: false, error: d.error_description || d.error };
  }
  return { ok: false, cancelled: true };
});
ipcMain.handle('gh:loginCancel', () => { if (pollAbort) pollAbort.cancelled = true; });
ipcMain.handle('gh:logout', () => { storeToken(null); ghUser = null; settings.gistId = null; saveSettings(); });

// ---------- GitHub: đồng bộ qua Gist bí mật ----------
const SYNC_EXT = new Set(['.py', '.pyw', '.txt', '.md', '.json', '.csv', '.inp', '.out', '.in']);
const MANIFEST = '.pynum-manifest.json';

async function listLocal(dir) {
  const files = [];
  async function walk(d) {
    let ents; try { ents = await fsp.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name.startsWith('.')) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) await walk(p); }
      else if (SYNC_EXT.has(path.extname(e.name).toLowerCase())) {
        const st = await fsp.stat(p);
        if (st.size > 0 && st.size < 512 * 1024) files.push(path.relative(dir, p).split(path.sep).join('/'));
      }
    }
  }
  await walk(dir);
  return files.slice(0, 300);
}
const gistName = (rel) => rel.split('/').join(' » ');

async function findGist() {
  if (settings.gistId) {
    try { return await gh(`/gists/${settings.gistId}`); } catch { settings.gistId = null; }
  }
  for (let page = 1; page <= 5; page++) {
    const list = await gh(`/gists?per_page=100&page=${page}`);
    const hit = list.find((g) => g.description === SYNC_DESC);
    if (hit) { settings.gistId = hit.id; saveSettings(); return gh(`/gists/${hit.id}`); }
    if (list.length < 100) break;
  }
  return null;
}

ipcMain.handle('sync:push', async () => {
  if (!ghToken) throw new Error(tm('Bạn chưa đăng nhập GitHub.'));
  const dir = settings.workspace;
  const rels = await listLocal(dir);
  const files = {};
  const manifest = { app: 'Py-num IDE', updated: new Date().toISOString(), files: {} };
  for (const rel of rels) {
    const name = gistName(rel);
    files[name] = { content: await fsp.readFile(path.join(dir, rel), 'utf8') };
    manifest.files[name] = rel;
  }
  files[MANIFEST] = { content: JSON.stringify(manifest, null, 2) };
  const existing = await findGist();
  if (existing) {
    for (const name of Object.keys(existing.files)) if (!files[name]) files[name] = null; // xóa tệp đã bỏ
    await gh(`/gists/${existing.id}`, { method: 'PATCH', body: JSON.stringify({ description: SYNC_DESC, files }) });
  } else {
    const g = await gh('/gists', { method: 'POST', body: JSON.stringify({ description: SYNC_DESC, public: false, files }) });
    settings.gistId = g.id; saveSettings();
  }
  return { count: rels.length, at: manifest.updated };
});

ipcMain.handle('sync:pull', async () => {
  if (!ghToken) throw new Error(tm('Bạn chưa đăng nhập GitHub.'));
  const g = await findGist();
  if (!g) return { count: 0, empty: true };
  const dir = settings.workspace;
  const getContent = async (f) => (f.truncated ? (await fetch(f.raw_url)).text() : f.content);
  let manifest = { files: {} };
  if (g.files[MANIFEST]) { try { manifest = JSON.parse(await getContent(g.files[MANIFEST])); } catch { /* bỏ qua */ } }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let count = 0, backedUp = 0;
  for (const [name, f] of Object.entries(g.files)) {
    if (name === MANIFEST) continue;
    const rel = manifest.files[name] || name.split(' » ').join('/');
    if (rel.includes('..')) continue;
    const dest = path.join(dir, ...rel.split('/'));
    const content = await getContent(f);
    if (fs.existsSync(dest)) {
      const cur = await fsp.readFile(dest, 'utf8');
      if (cur === content) continue;
      const bak = path.join(dir, '.pynum-backup', stamp, ...rel.split('/'));
      await fsp.mkdir(path.dirname(bak), { recursive: true });
      await fsp.writeFile(bak, cur, 'utf8');
      backedUp++;
    }
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, content, 'utf8');
    count++;
  }
  return { count, backedUp, at: manifest.updated || g.updated_at, url: g.html_url };
});

// ---------- Cập nhật tự động ----------
let autoUpdater = null;
function setupUpdater() {
  if (!app.isPackaged) return;
  try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
  // Tải ngầm, cài khi người dùng đóng app (giống VS Code). Không hỏi, không bắt khởi động lại.
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  const send = (type, data) => win && !win.isDestroyed() && win.webContents.send('update:event', type, data);
  autoUpdater.on('checking-for-update', () => send('checking'));
  autoUpdater.on('update-available', (i) => send('available', { version: i.version, notes: typeof i.releaseNotes === 'string' ? i.releaseNotes : '' }));
  autoUpdater.on('update-not-available', () => send('none'));
  autoUpdater.on('download-progress', (p) => send('progress', { percent: p.percent, speed: p.bytesPerSecond }));
  autoUpdater.on('update-downloaded', (i) => send('downloaded', { version: i.version }));
  autoUpdater.on('error', (e) => send('error', { message: String(e && e.message || e).slice(0, 300) }));
  const check = () => autoUpdater.checkForUpdates().catch((e) => log('update check', e));
  setTimeout(check, 6000);
  setInterval(check, 4 * 60 * 60 * 1000);
}
ipcMain.handle('update:check', async () => {
  if (!autoUpdater) return { dev: true };
  await autoUpdater.checkForUpdates();
  return { ok: true };
});
ipcMain.handle('update:download', () => autoUpdater && autoUpdater.downloadUpdate());
ipcMain.handle('update:install', () => { allowClose = true; autoUpdater && autoUpdater.quitAndInstall(false, true); });
