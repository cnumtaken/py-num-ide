'use strict';
const { contextBridge, ipcRenderer, webUtils, webFrame } = require('electron');

const inv = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
const on = (ch) => (fn) => {
  const h = (_e, ...a) => fn(...a);
  ipcRenderer.on(ch, h);
  return () => ipcRenderer.removeListener(ch, h);
};

contextBridge.exposeInMainWorld('pynum', {
  app: {
    info: inv('app:info'), pythonVersion: inv('app:pythonVersion'), closeConfirmed: inv('app:closeConfirmed'),
    setTheme: inv('app:setTheme'), openExternal: inv('app:openExternal'), copy: inv('app:copy'), reveal: inv('app:reveal'),
    onBeforeClose: on('app:before-close'),
    setZoom: (f) => { const z = Math.max(0.7, Math.min(2, Number(f) || 1)); if (Math.abs(webFrame.getZoomFactor() - z) > 0.001) webFrame.setZoomFactor(z); },
    pathForFile: (f) => { try { return webUtils.getPathForFile(f); } catch { return null; } },
  },
  settings: { get: inv('settings:get'), set: inv('settings:set'), defaults: inv('settings:defaults') },
  fs: {
    tree: inv('fs:tree'), read: inv('fs:read'), write: inv('fs:write'), exists: inv('fs:exists'),
    createFile: inv('fs:createFile'), copyInto: inv('fs:copyInto'), createDir: inv('fs:createDir'), rename: inv('fs:rename'), trash: inv('fs:trash'),
    watch: inv('fs:watch'), onChanged: on('fs:changed'),
  },
  dialog: { openFile: inv('dialog:openFile'), openFolder: inv('dialog:openFolder'), saveAs: inv('dialog:saveAs') },
  run: {
    start: inv('run:start'), stdin: inv('run:stdin'), stop: inv('run:stop'), capture: inv('run:capture'),
    onOut: on('run:out'), onErr: on('run:err'), onExit: on('run:exit'),
  },
  trace: { run: inv('trace:run') },
  pkg: { list: inv('pkg:list'), install: inv('pkg:install'), uninstall: inv('pkg:uninstall'), onLog: on('pkg:log') },
  gh: { me: inv('gh:me'), loginStart: inv('gh:loginStart'), loginPoll: inv('gh:loginPoll'), loginCancel: inv('gh:loginCancel'), logout: inv('gh:logout') },
  sync: { push: inv('sync:push'), pull: inv('sync:pull') },
  update: { check: inv('update:check'), download: inv('update:download'), install: inv('update:install'), onEvent: on('update:event') },
});
