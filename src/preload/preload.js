// Single preload for every window: a narrow, allowlisted bridge. The main process
// additionally checks which window is calling which channel.
const { contextBridge, ipcRenderer } = require('electron');

const INVOKE = new Set([
  'app:state', 'win:close', 'win:minimize', 'setup:claude', 'update:check', 'update:install',
  'pet:drag-start', 'pet:drag-move', 'pet:drag-end', 'pet:walk', 'pet:stop-walk', 'pet:visit', 'pet:hop-down', 'pet:menu', 'pet:open-chat', 'pet:shape', 'pet:input', 'pet:debug-shapes', 'pet:debug-tray-at', 'pet:hit', 'pet:action', 'pet:icon',
  'chat:send', 'chat:stop', 'chat:new', 'chat:transcript', 'chat:approve', 'chat:set-active', 'chat:pin', 'chat:open-link', 'open:settings',
  'voice:transcribe', 'voice:speak', 'sound:custom',
  'settings:set', 'settings:set-secret', 'settings:models', 'settings:cli-status', 'settings:audit', 'settings:pick-file', 'settings:pick-folder',
  'settings:desktop', 'settings:open-data', 'settings:whisper', 'settings:test-sound', 'settings:reset-position',
  'awareness:status', 'awareness:test',
  'banner:click', 'banner:done', 'banner:hit', 'banner:input',
  'menu:model', 'menu:pick', 'menu:size', 'menu:close',
]);
const EVENTS = new Set(['settings:changed', 'agent:event', 'pet:command', 'pet:event', 'banner:show', 'settings:tab', 'update:state']);

// Pages style a few things per platform (e.g. opaque frames on Windows): html.platform-<os>
const markPlatform = () => document.documentElement?.classList.add(`platform-${process.platform}`);
if (document.documentElement) markPlatform(); else window.addEventListener('DOMContentLoaded', markPlatform);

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
