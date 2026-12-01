// Bloqueador de anúncios e rastreadores (Ghostery, listas EasyList/EasyPrivacy)
const fs = require('fs');
const path = require('path');
const { ipcMain } = require('electron');
const { ElectronBlocker } = require('@ghostery/adblocker-electron');

const CHANNELS = ['@ghostery/adblocker/inject-cosmetic-filters', '@ghostery/adblocker/is-mutation-observer-enabled'];
const REFRESH = 3 * 24 * 3600 * 1000; // baixa as listas de novo a cada 3 dias

module.exports = function createAdblock({ cacheDir }) {
  let blocker = null;
  let sessions = [];
  let enabled = false;
  const counts = new Map(); // webContents id -> bloqueados na página atual

  const cache = path.join(cacheDir, 'adblock-engine.bin');

  async function load() {
    try { if (Date.now() - fs.statSync(cache).mtimeMs > REFRESH) fs.unlinkSync(cache); } catch {}
    blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch, {
      path: cache,
      read: fs.promises.readFile,
      write: async (p, data) => { await fs.promises.mkdir(path.dirname(p), { recursive: true }); await fs.promises.writeFile(p, data); },
    });
    blocker.on('request-blocked', (req) => { if (req.tabId != null) counts.set(req.tabId, (counts.get(req.tabId) || 0) + 1); });
  }

  // O Ghostery registra os mesmos canais para cada sessão; liberamos antes de ligar a próxima
  function on() {
    for (const s of sessions) {
      if (blocker.isBlockingEnabled(s)) continue;
      CHANNELS.forEach((c) => ipcMain.removeHandler(c));
      blocker.enableBlockingInSession(s);
    }
  }
  function off() {
    for (const s of sessions) if (blocker.isBlockingEnabled(s)) blocker.disableBlockingInSession(s);
  }

  return {
    async start(list, want) {
      sessions = list;
      enabled = want;
      try { await load(); } catch (e) { blocker = null; return false; }
      if (enabled) on();
      return true;
    },
    set(want) {
      enabled = want;
      if (!blocker) return;
      if (want) on(); else off();
    },
    status: (wcId) => ({ enabled, ready: !!blocker, count: counts.get(wcId) || 0 }),
    resetCount: (wcId) => counts.delete(wcId),
  };
};
