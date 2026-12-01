// DH Navegador — criado por Dhionathan Ribeiro. © 2026 Dhionathan Ribeiro. Gratuito e de código aberto; PROIBIDA A VENDA (veja LICENSE).
// Feito para ajudar as pessoas a ter uma internet e um computador melhores. O autor não autoriza a venda em nenhum momento.
const { app, BrowserWindow, WebContentsView, ipcMain, nativeTheme, clipboard, shell, session } = require('electron');

// Mesmo app, três papéis: instalador (o .exe de instalação), desinstalador (--uninstall) ou navegador
const SETUP = !!process.env.PORTABLE_EXECUTABLE_FILE || process.env.DH_SETUP === '1';
const UNINSTALL = process.argv.includes('--uninstall');
if (SETUP || UNINSTALL) { require('./installer').run({ uninstall: UNINSTALL }); return; }

const { pathToFileURL } = require('url');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const createHistory = require('./history');
const createPermissions = require('./permissions');
const createDownloads = require('./downloads');
const createAdblock = require('./adblock');
const defaultBrowser = require('./default-browser');

// Se o app foi aberto por um terminal que já fechou, escrever no console dá EPIPE e trava tudo
for (const stream of [process.stdout, process.stderr]) stream?.on?.('error', () => {});

// Identidade de Chrome comum: alguns sites (login do Google, por exemplo) recusam navegadores que se apresentam como Electron
const chromeMajor = process.versions.chrome.split('.')[0];
app.userAgentFallback = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`;
app.setAppUserModelId('com.dhionathan.navegador'); // notificações dos sites aparecem com o nome e o ícone do app

// Uma janela só: abrir um link de outro programa vira aba nova na janela que já está aberta
if (!app.requestSingleInstanceLock()) { app.quit(); return; }

const ICON = path.join(__dirname, 'assets', 'icon.ico');

const DEFAULT_FAVORITES = [
  { url: 'https://www.google.com/', title: 'Google', icon: 'https://www.google.com/favicon.ico' },
  { url: 'https://www.youtube.com/', title: 'YouTube', icon: 'https://www.youtube.com/favicon.ico' },
  { url: 'https://mail.google.com/', title: 'Gmail', icon: 'https://ssl.gstatic.com/ui/v1/icons/mail/rfr/gmail.ico' },
  { url: 'https://web.whatsapp.com/', title: 'WhatsApp', icon: 'https://web.whatsapp.com/favicon.ico' },
  { url: 'https://www.instagram.com/', title: 'Instagram', icon: 'https://www.instagram.com/favicon.ico' },
  { url: 'https://claude.ai/', title: 'Claude', icon: 'https://claude.ai/favicon.ico' },
];

const settingsFile = () => path.join(app.getPath('userData'), 'config.json');
function loadSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { return {}; }
}
function saveSettings() {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
}

let settings = {};
let win;
const tabs = new Map(); // id -> { id, view, ntp, pending, favicon, visible, private, pinned }
const order = []; // ids na ordem das abas (fixadas sempre primeiro)
const closed = []; // endereços das abas fechadas, para Ctrl+Shift+T
let activeId = null;
let nextId = 1;
let bounds = { x: 0, y: 0, width: 0, height: 0 }; // área onde a página aparece
let covered = true; // um menu, janela ou a intro está por cima da página (começa coberta pela intro)
let pageFullscreen = false;
let menuCtx = null; // aba e parâmetros do último clique direito numa página
const RADIUS = 0;
const BAR = 34; // altura das ilhas de cima (e dos botões de janela do Windows)

// Aba anônima: sessão só na memória (sem "persist:"), nada vai para o disco
const PRIVATE_PART = 'dh-private';
const privSes = () => session.fromPartition(PRIVATE_PART);
let privKey = null; // chave dos favoritos anônimos, só existe enquanto está desbloqueado

const send = (ch, ...args) => { if (win && !win.isDestroyed()) win.webContents.send(ch, ...args); };

let history;
const downloads = createDownloads({ dir: () => app.getPath('downloads'), send });
let adblock;
let perms = {}; // controles de permissão de cada sessão

function info(t) {
  const wc = t.view.webContents;
  const h = wc.navigationHistory;
  const p = t.pending;
  return {
    id: t.id,
    ntp: t.ntp,
    private: t.private,
    pinned: t.pinned,
    url: t.ntp ? '' : p?.url || wc.getURL(),
    title: t.ntp ? 'Nova aba' : p?.title || wc.getTitle() || wc.getURL(),
    favicon: t.favicon,
    loading: !p && wc.isLoading(),
    canBack: h.canGoBack(),
    canForward: h.canGoForward(),
    audible: wc.isCurrentlyAudible(),
    muted: wc.isAudioMuted(),
    zoom: Math.round(wc.getZoomFactor() * 100),
  };
}
const push = (t) => tabs.has(t.id) && send('tab-update', info(t));

// Mostra só a página da aba ativa, encaixada abaixo das ilhas
function layout() {
  if (!win || win.isDestroyed()) return;
  for (const t of tabs.values()) {
    const show = t.id === activeId && !t.ntp && (!covered || pageFullscreen);
    if (t.visible !== show) { t.view.setVisible(show); t.visible = show; }
  }
  const t = tabs.get(activeId);
  if (!t) return;
  if (pageFullscreen) {
    const [width, height] = win.getContentSize();
    t.view.setBounds({ x: 0, y: 0, width, height });
    t.view.setBorderRadius?.(0);
  } else {
    t.view.setBounds(bounds);
    t.view.setBorderRadius?.(RADIUS);
  }
}

function focusActive() {
  const t = tabs.get(activeId);
  if (!t || t.ntp) win.webContents.focus();
  else t.view.webContents.focus();
}

const pinnedCount = () => order.filter((id) => tabs.get(id)?.pinned).length;
// Fixadas sempre na frente; o resto mantém a ordem
function normalizeOrder() {
  const p = order.filter((id) => tabs.get(id).pinned);
  const u = order.filter((id) => !tabs.get(id).pinned);
  order.splice(0, order.length, ...p, ...u);
  send('tab-order', [...order]);
}

function createTab(url, { activate = true, after, pending, private: priv = false, pinned = false } = {}) {
  if (priv && !privKey) return null;
  const id = nextId++;
  const webPreferences = { sandbox: true, contextIsolation: true };
  if (priv) webPreferences.partition = PRIVATE_PART;
  const view = new WebContentsView({ webPreferences });
  view.setBackgroundColor('#ffffff');
  view.setVisible(false);
  const t = { id, view, ntp: !url && !pending, pending: pending || null, favicon: pending?.favicon || null, visible: false, private: priv, pinned };
  tabs.set(id, t);
  let idx = after != null && order.includes(after) ? order.indexOf(after) + 1 : order.length;
  if (pinned) idx = Math.min(idx, pinnedCount());
  else idx = Math.max(idx, pinnedCount());
  order.splice(idx, 0, id);
  win.contentView.addChildView(view);
  wire(t);
  send('tab-created', info(t), idx);
  if (url) view.webContents.loadURL(url).catch(() => {});
  if (activate) activateTab(id);
  return t;
}

function wire(t) {
  const wc = t.view.webContents;
  const up = () => push(t);
  for (const ev of ['did-start-loading', 'did-stop-loading', 'did-navigate-in-page', 'audio-state-changed', 'zoom-changed']) wc.on(ev, up);
  for (const ev of ['did-stop-loading', 'did-navigate-in-page', 'dom-ready']) wc.on(ev, () => t.id === activeId && setTimeout(sampleTint, 120));
  wc.on('page-title-updated', (_e, title) => { if (!t.private) history.title(wc.getURL(), title); up(); });
  wc.on('did-navigate', (_e, url) => {
    t.favicon = null;
    adblock?.resetCount(wc.id);
    if (!t.private) history.visit(url, wc.getTitle());
    if (t.id === activeId) send('find-close');
    up();
  });
  wc.on('did-navigate-in-page', (_e, url, isMain) => { if (isMain && !t.private) history.visit(url, wc.getTitle()); });
  wc.on('page-favicon-updated', async (_e, icons) => {
    const url = icons[0] || null;
    // Na anônima o ícone é baixado pela sessão anônima e vira imagem embutida, para a interface não acessar o site
    t.favicon = url && t.private ? await iconData(url) : url;
    up();
  });
  wc.on('update-target-url', (_e, url) => { if (t.id === activeId) send('hover-url', url); });
  wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
    if (isMain && code !== -3 && t.id === activeId) send('toast', `Não foi possível abrir ${url || 'a página'} (${desc})`);
  });
  wc.on('found-in-page', (_e, r) => { if (t.id === activeId && r.finalUpdate) send('find-result', { active: r.activeMatchOrdinal, matches: r.matches }); });
  wc.setWindowOpenHandler(({ url, disposition }) => {
    // Janelinhas de login (Google, Facebook...) precisam continuar ligadas à página que abriu
    if (disposition === 'new-window') {
      const webPreferences = t.private ? { partition: PRIVATE_PART } : {};
      return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 700, autoHideMenuBar: true, icon: ICON, webPreferences } };
    }
    createTab(url, { activate: disposition !== 'background-tab', after: t.id, private: t.private });
    return { action: 'deny' };
  });
  wc.on('enter-html-full-screen', () => { pageFullscreen = true; win.setFullScreen(true); layout(); });
  wc.on('leave-html-full-screen', () => { pageFullscreen = false; win.setFullScreen(false); layout(); });
  wc.on('before-input-event', onKey);
  wc.on('context-menu', (_e, p) => {
    menuCtx = { t, p };
    win.webContents.focus();
    const h = wc.navigationHistory;
    send('page-menu', {
      x: p.x + bounds.x, y: p.y + bounds.y,
      linkURL: p.linkURL, srcURL: p.srcURL, mediaType: p.mediaType,
      selectionText: p.selectionText, isEditable: p.isEditable,
      canCut: p.editFlags.canCut, canCopy: p.editFlags.canCopy, canPaste: p.editFlags.canPaste,
      canBack: h.canGoBack(), canForward: h.canGoForward(),
    });
  });
}

// Cor do topo da página, para a faixa de cima parecer continuação do site
let lastTint = null;
async function sampleTint() {
  const t = tabs.get(activeId);
  let tint = null;
  if (t && !t.ntp && t.visible && bounds.width > 0) {
    try {
      const img = await t.view.webContents.capturePage({ x: 0, y: 0, width: bounds.width, height: 3 });
      if (img.isEmpty()) return;
      const px = img.resize({ width: 64, height: 1, quality: 'good' }).toBitmap(); // BGRA
      // A cor que mais aparece na linha (não a média, para logos e botões não misturarem)
      const buckets = new Map();
      for (let i = 0; i + 3 < px.length; i += 4) {
        const k = `${px[i + 2] >> 3},${px[i + 1] >> 3},${px[i] >> 3}`;
        const b = buckets.get(k) || { n: 0, r: 0, g: 0, b: 0 };
        b.n++; b.r += px[i + 2]; b.g += px[i + 1]; b.b += px[i];
        buckets.set(k, b);
      }
      const top = [...buckets.values()].sort((a, b) => b.n - a.n)[0];
      if (top) tint = `rgb(${Math.round(top.r / top.n)}, ${Math.round(top.g / top.n)}, ${Math.round(top.b / top.n)})`;
    } catch { return; }
  }
  if (tint !== lastTint) { lastTint = tint; send('page-tint', tint); }
}
setInterval(() => { if (!covered) sampleTint(); }, 1200);

function activateTab(id) {
  const t = tabs.get(id);
  if (!t) return;
  if (activeId !== id) tabs.get(activeId)?.view.webContents.stopFindInPage('clearSelection');
  activeId = id;
  if (t.pending) { const u = t.pending.url; t.pending = null; t.view.webContents.loadURL(u).catch(() => {}); }
  layout();
  send('tab-activated', id);
  send('hover-url', '');
  focusActive();
  setTimeout(sampleTint, 60);
}

function closeTab(id) {
  const t = tabs.get(id);
  if (!t) return;
  if (!t.ntp && !t.private) { closed.push(info(t).url); if (closed.length > 25) closed.shift(); }
  const i = order.indexOf(id);
  order.splice(i, 1);
  tabs.delete(id);
  win.contentView.removeChildView(t.view);
  t.view.webContents.close?.();
  answerPrompts((p) => p.wc === t.view.webContents, false);
  send('tab-closed', id);
  if (t.private && ![...tabs.values()].some((x) => x.private)) lockPrivate();
  if (!order.length) createTab(null);
  else if (activeId === id) activateTab(order[Math.min(i, order.length - 1)]);
}

// ---------- Cofre da aba anônima ----------
// Os favoritos anônimos ficam criptografados (AES-256-GCM) com uma chave tirada da senha (scrypt).
// Sem a senha não dá para ler nem saber quais sites são.

const derive = (pw, salt) => crypto.scryptSync(pw, Buffer.from(salt, 'base64'), 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
function seal(key, obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return { iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), ct: ct.toString('base64') };
}
function unseal(key, box) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'));
  d.setAuthTag(Buffer.from(box.tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(box.ct, 'base64')), d.final()]).toString('utf8'));
}

// Fechou a última aba anônima: tranca de novo e apaga cookies, logins, cache e downloads da lista
async function lockPrivate() {
  privKey = null;
  send('private-locked');
  downloads.forgetPrivate();
  await privSes().clearStorageData().catch(() => {});
  await privSes().clearCache().catch(() => {});
}

async function iconData(url) {
  try {
    const r = await privSes().fetch(url);
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 200000) return null;
    return `data:${r.headers.get('content-type') || 'image/x-icon'};base64,${buf.toString('base64')}`;
  } catch { return null; }
}

// ---------- Pedidos de permissão ----------
// Um de cada vez: aparece esticando a ilha da direita, com Permitir / Bloquear

const prompts = []; // { id, wc, origin, text, resolve }
let promptId = 1;
function askPermission({ wc, origin, text }) {
  return new Promise((resolve) => {
    prompts.push({ id: promptId++, wc, origin, text, resolve });
    if (prompts.length === 1) showPrompt();
  });
}
function showPrompt() {
  const p = prompts[0];
  if (!p) { send('perm-ask', null); return; }
  let host = p.origin;
  try { host = new URL(p.origin).hostname.replace(/^www\./, ''); } catch {}
  send('perm-ask', { id: p.id, host, text: p.text });
}
function answerPrompts(match, allow) {
  const was = prompts[0];
  for (let i = prompts.length - 1; i >= 0; i--) if (match(prompts[i])) { prompts[i].resolve(allow); prompts.splice(i, 1); }
  if (prompts[0] !== was) showPrompt();
}

// ---------- Atalhos (funcionam com o foco na página ou na interface) ----------

function keyAction(input) {
  const k = input.key.toLowerCase();
  const c = input.control || input.meta;
  if (c && input.shift && k === 't') return 'reopen';
  if (c && input.shift && k === 'i') return 'devtools';
  if (c && input.shift && k === 'n') return 'private';
  if (c && k === 't') return 'new-tab';
  if (c && k === 'w') return 'close-tab';
  if (c && k === 'l') return 'focus-omnibox';
  if (c && k === 'd') return 'bookmark';
  if (c && k === 'f') return 'find';
  if (c && k === 'h') return 'history';
  if (c && k === 'j') return 'downloads';
  if (c && k === 'p') return 'print';
  if ((c && k === 'r') || k === 'f5') return 'reload';
  if (c && k === 'tab') return input.shift ? 'prev-tab' : 'next-tab';
  if (c && (k === '=' || k === '+')) return 'zoom-in';
  if (c && k === '-') return 'zoom-out';
  if (c && k === '0') return 'zoom-reset';
  if (c && k >= '1' && k <= '9') return 'tab-' + k;
  if (input.alt && k === 'arrowleft') return 'back';
  if (input.alt && k === 'arrowright') return 'forward';
  if (input.alt && k === 'p') return 'pip';
  if (k === 'f12') return 'devtools';
  if (k === 'f11') return 'fullscreen';
  return null;
}

function onKey(e, input) {
  if (input.type !== 'keyDown') return;
  const a = keyAction(input);
  if (!a) return;
  e.preventDefault();
  runAction(a);
}

// Vídeo flutuante: pega o maior vídeo da página (de preferência o que está tocando)
const PIP_JS = `(async () => {
  if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return 'exit'; }
  const vs = [...document.querySelectorAll('video')].filter((v) => v.readyState > 0);
  if (!vs.length) return 'none';
  vs.sort((a, b) => (b.clientWidth * b.clientHeight) - (a.clientWidth * a.clientHeight));
  const v = vs.find((x) => !x.paused) || vs[0];
  v.disablePictureInPicture = false;
  await v.requestPictureInPicture();
  return 'ok';
})()`;
async function pip(wc) {
  try {
    const r = await wc.executeJavaScript(PIP_JS, true);
    if (r === 'none') send('toast', 'Nenhum vídeo nesta página');
    return r;
  } catch { send('toast', 'Este vídeo não pode flutuar'); return 'error'; }
}

function runAction(a) {
  const t = tabs.get(activeId);
  const wc = t && !t.ntp ? t.view.webContents : null;
  const h = wc?.navigationHistory;
  const zoom = (f) => { if (wc) { wc.setZoomFactor(f); push(t); } };
  switch (a) {
    case 'new-tab': createTab(null); win.webContents.focus(); send('focus-omnibox'); break;
    case 'close-tab': if (t) closeTab(t.id); break;
    case 'reopen': { const u = closed.pop(); if (u) createTab(u); break; }
    case 'focus-omnibox': win.webContents.focus(); send('focus-omnibox'); break;
    case 'bookmark': send('toggle-bookmark'); break;
    case 'private': win.webContents.focus(); send('private-request'); break;
    case 'find': if (wc) { win.webContents.focus(); send('find-open'); } break;
    case 'history': win.webContents.focus(); send('history-open'); break;
    case 'downloads': win.webContents.focus(); send('downloads-open'); break;
    case 'pip': if (wc) pip(wc); break;
    case 'reload': wc?.reload(); break;
    case 'stop': wc?.stop(); break;
    case 'back': if (h?.canGoBack()) h.goBack(); break;
    case 'forward': if (h?.canGoForward()) h.goForward(); break;
    case 'next-tab':
    case 'prev-tab': {
      const i = order.indexOf(activeId) + (a === 'next-tab' ? 1 : -1);
      activateTab(order[(i + order.length) % order.length]);
      break;
    }
    case 'zoom-in': if (wc) zoom(Math.min(5, +(wc.getZoomFactor() + 0.1).toFixed(2))); break;
    case 'zoom-out': if (wc) zoom(Math.max(0.25, +(wc.getZoomFactor() - 0.1).toFixed(2))); break;
    case 'zoom-reset': zoom(1); break;
    case 'print': wc?.print(); break;
    case 'devtools': wc?.toggleDevTools(); break;
    case 'fullscreen': win.setFullScreen(!win.isFullScreen()); break;
    default:
      if (a.startsWith('tab-')) {
        const n = +a.slice(4);
        activateTab(n === 9 ? order[order.length - 1] : order[n - 1]);
      }
  }
}

// ---------- Links vindos de outros programas ----------

function urlFromArgs(argv) {
  for (const a of argv.slice(1)) {
    if (/^(https?|file):/i.test(a)) return a;
    if (/\.(html?|pdf|svg)$/i.test(a) && fs.existsSync(a)) return pathToFileURL(a).href;
  }
  return null;
}
app.on('second-instance', (_e, argv) => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
  const u = urlFromArgs(argv);
  if (u) createTab(u);
});

// ---------- Janela ----------

function saveSession() {
  const list = order.map((id) => tabs.get(id)).filter((t) => !t.ntp && !t.private);
  settings.session = {
    tabs: list.map((t) => { const i = info(t); return { url: i.url, title: i.title, favicon: t.favicon, pinned: t.pinned }; }),
    active: Math.max(0, list.findIndex((t) => t.id === activeId)),
  };
  settings.windowBounds = { ...(win.isMaximized() ? settings.windowBounds : win.getBounds()), maximized: win.isMaximized() };
  saveSettings();
  history.flush();
}

function createWindow() {
  nativeTheme.themeSource = 'system';
  const dark = nativeTheme.shouldUseDarkColors;
  const b = settings.windowBounds || {};
  win = new BrowserWindow({
    width: b.width || 1360,
    height: b.height || 860,
    x: b.x, y: b.y,
    minWidth: 760,
    minHeight: 500,
    title: 'DH Navegador',
    icon: ICON,
    backgroundColor: dark ? '#1c1c1e' : '#f3f3f3',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: dark ? '#f5f5f7' : '#1d1d1f', height: BAR },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.setMenuBarVisibility(false);
  if (b.maximized) win.maximize();
  win.webContents.on('before-input-event', onKey);
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('resize', () => pageFullscreen && layout());
  win.on('app-command', (_e, cmd) => {
    if (cmd === 'browser-backward') runAction('back');
    if (cmd === 'browser-forward') runAction('forward');
  });
  win.on('close', saveSession);
  win.loadFile(path.join(__dirname, 'index.html'));

  // Abas da última vez: só carregam quando você clica nelas
  const restore = settings.restoreTabs !== false ? settings.session?.tabs || [] : [];
  restore.forEach((p) => p?.url && createTab(null, { activate: false, pending: p, pinned: !!p.pinned }));
  const fromArgs = urlFromArgs(process.argv);
  if (fromArgs) createTab(fromArgs, { activate: false });
  if (!order.length) createTab(null, { activate: false });
  activateTab(fromArgs ? order[order.length - 1] : order[Math.min(settings.session?.active || 0, order.length - 1)]);
}

app.whenReady().then(async () => {
  settings = loadSettings();
  if (!settings.favorites) settings.favorites = DEFAULT_FAVORITES;
  history = createHistory(path.join(app.getPath('userData'), 'history.json'));

  const permissions = createPermissions({ settings: () => settings, save: saveSettings, ask: askPermission });
  perms.normal = permissions.attach(session.defaultSession, true);
  perms.private = permissions.attach(privSes(), false);

  downloads.attach(session.defaultSession, false);
  downloads.attach(privSes(), true);

  // O bloqueador baixa as listas na primeira vez; o navegador abre sem esperar
  adblock = createAdblock({ cacheDir: app.getPath('userData') });
  adblock.start([session.defaultSession, privSes()], settings.adblock !== false);

  createWindow();
});
app.on('window-all-closed', () => app.quit());

// ---------- Conversa com a interface ----------

// A interface nunca recebe o cofre, nem criptografado
const publicSettings = () => { const { privateVault, permissions, ...rest } = settings; return rest; };

ipcMain.handle('init', () => ({
  settings: publicSettings(),
  tabs: order.map((id) => info(tabs.get(id))),
  active: activeId,
  userName: os.userInfo().username,
  downloads: downloads.list(),
}));

ipcMain.handle('tab-new', (_e, url, opts = {}) => {
  // Links abertos a partir de uma aba anônima continuam anônimos
  const priv = opts.private ?? (opts.after && tabs.get(activeId)?.private);
  createTab(url || null, { after: opts.after ? activeId : undefined, activate: opts.activate !== false, private: !!priv });
});
ipcMain.handle('tab-activate', (_e, id) => activateTab(id));
ipcMain.handle('tab-close', (_e, id) => closeTab(id));
ipcMain.handle('nav', (_e, a) => runAction(a));

// Arrastar abas: a interface manda a nova posição
ipcMain.handle('tab-move', (_e, id, to) => {
  const from = order.indexOf(id);
  if (from < 0) return;
  order.splice(from, 1);
  order.splice(Math.max(0, Math.min(to, order.length)), 0, id);
  normalizeOrder();
});
ipcMain.handle('tab-pin', (_e, id, pinned) => {
  const t = tabs.get(id);
  if (!t) return;
  t.pinned = !!pinned;
  // Fixar leva para o fim das fixadas; desafixar, para o começo das normais
  order.splice(order.indexOf(id), 1);
  order.splice(pinnedCount() - (t.pinned ? 1 : 0), 0, id);
  normalizeOrder();
  push(t);
});

ipcMain.handle('private-status', () => ({ exists: !!settings.privateVault, unlocked: !!privKey }));
ipcMain.handle('private-unlock', async (_e, pw) => {
  if (typeof pw !== 'string' || pw.length < 4) return { ok: false };
  const v = settings.privateVault;
  if (!v) {
    const salt = crypto.randomBytes(16).toString('base64');
    privKey = derive(pw, salt);
    settings.privateVault = { salt, box: seal(privKey, { favorites: [] }) };
    saveSettings();
    return { ok: true, favorites: [] };
  }
  try {
    const key = derive(pw, v.salt);
    const data = unseal(key, v.box);
    privKey = key;
    return { ok: true, favorites: data.favorites || [] };
  } catch {
    await new Promise((r) => setTimeout(r, 700)); // atrasa quem tenta adivinhar
    return { ok: false };
  }
});
ipcMain.handle('private-favs', (_e, list) => {
  if (!privKey || !settings.privateVault) return;
  settings.privateVault.box = seal(privKey, { favorites: list });
  saveSettings();
});
ipcMain.handle('private-reset', () => {
  [...tabs.values()].filter((t) => t.private).forEach((t) => closeTab(t.id));
  delete settings.privateVault;
  saveSettings();
  lockPrivate();
});

ipcMain.handle('navigate', (_e, id, url) => {
  const t = tabs.get(id);
  if (!t) return;
  t.ntp = false;
  t.pending = null;
  t.view.webContents.loadURL(url).catch(() => {});
  push(t);
  if (id === activeId) { layout(); t.view.webContents.focus(); setTimeout(sampleTint, 400); }
});

ipcMain.handle('tab-action', (_e, id, action) => {
  const t = tabs.get(id);
  if (!t) return;
  const wc = t.view.webContents;
  if (action === 'reload') { if (t.pending) activateTab(id); else wc.reload(); }
  if (action === 'duplicate') createTab(info(t).url || null, { after: id, private: t.private });
  if (action === 'mute') { wc.setAudioMuted(!wc.isAudioMuted()); push(t); }
  if (action === 'close-others') order.filter((x) => x !== id && !tabs.get(x).pinned).forEach(closeTab);
});

ipcMain.handle('page-action', (_e, action) => {
  if (!menuCtx || !tabs.has(menuCtx.t.id)) return;
  const { t, p } = menuCtx;
  const wc = t.view.webContents;
  switch (action) {
    case 'link-new-tab': createTab(p.linkURL, { activate: false, after: t.id, private: t.private }); break;
    case 'copy-link': clipboard.writeText(p.linkURL); break;
    case 'save-link': wc.downloadURL(p.linkURL); break;
    case 'image-new-tab': createTab(p.srcURL, { activate: false, after: t.id, private: t.private }); break;
    case 'copy-image': wc.copyImageAt(p.x, p.y); break;
    case 'save-image': wc.downloadURL(p.srcURL); break;
    case 'cut': case 'copy': case 'paste': case 'selectAll': wc[action](); break;
    case 'inspect': wc.inspectElement(p.x, p.y); break;
    case 'view-source': createTab('view-source:' + wc.getURL(), { after: t.id, private: t.private }); break;
    case 'pip': pip(wc); break;
    default: runAction(action);
  }
});

// Buscar na página
ipcMain.handle('find', (_e, text, opts = {}) => {
  const wc = tabs.get(activeId)?.view.webContents;
  if (!wc) return;
  if (!text) { wc.stopFindInPage('clearSelection'); send('find-result', { active: 0, matches: 0 }); return; }
  wc.findInPage(text, { forward: opts.forward !== false, findNext: !!opts.findNext });
});
ipcMain.handle('find-stop', () => tabs.get(activeId)?.view.webContents.stopFindInPage('clearSelection'));

// Histórico e sugestões (só da navegação normal)
ipcMain.handle('suggest', (_e, q) => history.suggest(q, settings.favorites || []));
ipcMain.handle('history-list', (_e, q) => history.list(q));
ipcMain.handle('history-remove', (_e, url) => history.remove(url));
ipcMain.handle('history-clear', () => history.clear());

// Permissões
ipcMain.handle('perm-answer', (_e, id, allow) => answerPrompts((p) => p.id === id, allow));
ipcMain.handle('perm-site', () => {
  const t = tabs.get(activeId);
  if (!t || t.ntp) return [];
  return (t.private ? perms.private : perms.normal).list(t.view.webContents.getURL());
});
ipcMain.handle('perm-reset', () => {
  const t = tabs.get(activeId);
  if (t && !t.ntp) (t.private ? perms.private : perms.normal).reset(t.view.webContents.getURL());
});

// Downloads
ipcMain.handle('dl-cancel', (_e, id) => downloads.cancel(id));
ipcMain.handle('dl-open', (_e, id) => downloads.open(id));
ipcMain.handle('dl-show', (_e, id) => downloads.show(id));
ipcMain.handle('dl-clear', () => downloads.clear());

// Bloqueador de anúncios
ipcMain.handle('adblock-status', () => adblock.status(tabs.get(activeId)?.view.webContents.id));
ipcMain.handle('adblock-set', (_e, on) => {
  settings.adblock = !!on;
  saveSettings();
  adblock.set(!!on);
  tabs.get(activeId)?.view.webContents.reload();
});

// Navegador padrão do Windows
ipcMain.handle('make-default', () => defaultBrowser.makeDefault(app.isPackaged ? process.execPath : ICON));

ipcMain.on('set-bounds', (_e, r) => {
  bounds = { x: Math.round(r.x), y: Math.round(r.y), width: Math.max(0, Math.round(r.width)), height: Math.max(0, Math.round(r.height)) };
  layout();
});

// Foto da página para mostrar no lugar dela enquanto um menu está aberto
ipcMain.handle('snapshot', async () => {
  const t = tabs.get(activeId);
  if (!t || !t.visible) return null;
  try {
    const img = await t.view.webContents.capturePage();
    return img.isEmpty() ? null : 'data:image/jpeg;base64,' + img.toJPEG(88).toString('base64');
  } catch { return null; }
});
ipcMain.handle('cover', (_e, on) => {
  covered = !!on;
  layout();
  if (covered) win.webContents.focus(); else focusActive();
});
ipcMain.handle('focus-page', () => focusActive());

ipcMain.handle('settings-get', () => publicSettings());
ipcMain.handle('settings-set', (_e, patch) => {
  const { privateVault, permissions, ...safe } = patch || {};
  settings = { ...settings, ...safe };
  saveSettings();
  return publicSettings();
});

ipcMain.handle('title-bar', (_e, theme) => {
  win.setTitleBarOverlay({ color: '#00000000', symbolColor: theme === 'dark' ? '#f5f5f7' : '#1d1d1f', height: BAR });
});

ipcMain.handle('clear-data', async () => {
  await session.defaultSession.clearStorageData();
  await session.defaultSession.clearCache();
  history.clear();
});

ipcMain.handle('show-item', (_e, p) => shell.showItemInFolder(p));
