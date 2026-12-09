// Single preload for every window: a narrow, allowlisted bridge. The main process
// additionally checks which window is calling which channel.
const { contextBridge, ipcRenderer } = require('electron');

const INVOKE = new Set([
  'app:state', 'win:close', 'win:minimize',
  'pet:drag-start', 'pet:drag-move', 'pet:drag-end', 'pet:walk', 'pet:stop-walk', 'pet:menu', 'pet:open-chat', 'pet:shape', 'pet:action', 'pet:icon',
  'chat:send', 'chat:stop', 'chat:new', 'chat:transcript', 'chat:approve', 'chat:set-active', 'chat:pin', 'chat:open-link', 'open:settings',
  'voice:transcribe', 'voice:speak', 'sound:custom',
  'settings:set', 'settings:set-secret', 'settings:models', 'settings:audit', 'settings:pick-file', 'settings:pick-folder',
  'settings:desktop', 'settings:open-data', 'settings:whisper', 'settings:test-sound', 'settings:reset-position',
  'banner:click', 'banner:done',
]);
const EVENTS = new Set(['settings:changed', 'agent:event', 'pet:command', 'pet:event', 'banner:show', 'settings:tab']);

contextBridge.exposeInMainWorld('pofuduk', {
  invoke(channel, ...args) {
    if (!INVOKE.has(channel)) return Promise.reject(new Error(`blocked channel ${channel}`));
    return ipcRenderer.invoke(channel, ...args);
  },
  on(channel, cb) {
    if (!EVENTS.has(channel)) throw new Error(`blocked event ${channel}`);
    const fn = (_e, payload) => cb(payload);
    ipcRenderer.on(channel, fn);
    return () => ipcRenderer.removeListener(channel, fn);
  },
});
