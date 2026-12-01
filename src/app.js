// Interface do DH Navegador: ilhas de cima (navegação, abas, menu), endereço sob demanda e aba anônima
const api = window.dh;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const state = { settings: {}, tabs: new Map(), order: [], active: null, privFavs: [], privUnlocked: false };

const ENGINE = { name: 'Google', url: 'https://www.google.com/search?q=' };
const activeTab = () => state.tabs.get(state.active);
// Cada mundo tem seus favoritos: os da aba anônima só existem quando ela está desbloqueada
const favsFor = (t) => (t?.private ? state.privFavs : state.settings.favorites || []);
const favorites = () => favsFor(activeTab());
const isFav = (t) => !!t?.url && favsFor(t).some((f) => f.url === t.url);
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };

// O que foi digitado vira endereço ou pesquisa
function toUrl(text) {
  const s = text.trim();
  if (!s) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^(about|chrome|data|view-source|file):/i.test(s)) return s;
  if (/^localhost(:\d+)?(\/|$)/i.test(s) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/|$)/.test(s)) return 'http://' + s;
  if (!/\s/.test(s) && /^[^/\s]+\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(s)) return 'https://' + s;
  return ENGINE.url + encodeURIComponent(s);
}

const navigate = (url, id = state.active) => url && api.navigate(id, url);

// Tema claro/escuro vem do Windows; os botões de janela acompanham a cor da ilha
const dark = matchMedia('(prefers-color-scheme: dark)');
const syncTitleBar = () => api.setTitleBar(dark.matches || activeTab()?.private ? 'dark' : 'light');
dark.addEventListener('change', syncTitleBar);

// ---------- Abas ----------

function setFav(box, t) {
  const key = t.ntp ? (t.private ? 'pntp' : 'ntp') : t.loading ? 'spin' : t.favicon || (t.private ? 'mask' : 'globe');
  if (box.dataset.k === key) return;
  box.dataset.k = key;
  if (key === 'ntp') box.innerHTML = ic('search', 12);
  else if (key === 'pntp' || key === 'mask') box.innerHTML = ic('mask', 14);
  else if (key === 'spin') box.innerHTML = '<span class="spin"></span>';
  else if (key === 'globe') box.innerHTML = ic('globe', 13);
  else {
    const img = new Image();
    img.alt = '';
    img.onerror = () => { box.dataset.k = 'globe'; box.innerHTML = ic('globe', 13); };
    img.src = key;
    box.replaceChildren(img);
  }
}

const tabEls = new Map();
function renderTabs() {
  const list = $('tabList');
  // Aba fechada: encolhe até sumir antes de sair da tela
  for (const [id, el] of tabEls) {
    if (state.tabs.has(id)) continue;
    tabEls.delete(id);
    el.classList.add('leaving');
    setTimeout(() => { el.remove(); placeGlider(); }, 560);
  }
  const live = () => [...list.children].filter((c) => !c.classList.contains('leaving'));
  state.order.forEach((id, i) => {
    const t = state.tabs.get(id);
    let el = tabEls.get(id);
    if (!el) {
      el = document.createElement('li');
      el.className = 'tab entering';
      el.dataset.id = id;
      el.innerHTML = `<span class="fav"></span><span class="name"></span><button class="tab-audio" hidden></button><button class="tab-x" title="Fechar aba (Ctrl+W)">${ic('close', 10)}</button>`;
      tabEls.set(id, el);
      tabResize.observe(el);
      requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('entering')));
    }
    const cur = live();
    if (cur[i] !== el) list.insertBefore(el, cur[i] || null);
    el.classList.toggle('active', id === state.active);
    el.classList.toggle('private', !!t.private);
    el.classList.toggle('pinned', !!t.pinned);
    setFav(el.querySelector('.fav'), t);
    const name = el.querySelector('.name');
    if (name.textContent !== t.title) name.textContent = t.title;
    el.title = t.ntp ? (t.private ? 'Nova aba anônima' : 'Nova aba') : `${t.title}\n${t.url}`;
    const audio = el.querySelector('.tab-audio');
    audio.hidden = !(t.audible || t.muted);
    const ak = t.muted ? 'mute' : 'speaker';
    if (audio.dataset.k !== ak) { audio.dataset.k = ak; audio.innerHTML = ic(ak, 11); audio.title = t.muted ? 'Ativar som' : 'Silenciar aba'; }
  });
  document.body.classList.toggle('private', !!activeTab()?.private);
  placeGlider();
}

// Fundo da aba ativa desliza de uma aba para outra
let gliderReady = false;
function placeGlider() {
  const g = $('glider');
  const el = tabEls.get(state.active);
  if (!el) { g.style.opacity = '0'; return; }
  g.style.opacity = '1';
  if (!gliderReady) g.classList.add('instant');
  g.style.transform = `translateX(${el.offsetLeft}px)`;
  g.style.width = el.offsetWidth + 'px';
  if (!gliderReady) { void g.offsetWidth; g.classList.remove('instant'); gliderReady = true; }
  requestAnimationFrame(() => tabEls.forEach((t) => t.classList.toggle('narrow', t.offsetWidth < 60 && !t.classList.contains('active') && !t.classList.contains('pinned'))));
}
let gliderFrame = 0;
const tabResize = new ResizeObserver(() => { cancelAnimationFrame(gliderFrame); gliderFrame = requestAnimationFrame(placeGlider); });

$('tabList').addEventListener('click', (e) => {
  const li = e.target.closest('.tab');
  if (!li || li.classList.contains('leaving') || tabDrag.justDropped) return;
  const id = +li.dataset.id;
  if (e.target.closest('.tab-x')) api.close(id);
  else if (e.target.closest('.tab-audio')) api.tabAction(id, 'mute');
  else if (id === state.active) openCmd(); // clicar na aba ativa mostra o endereço
  else api.activate(id);
});
$('tabList').addEventListener('auxclick', (e) => {
  const li = e.target.closest('.tab');
  if (li && e.button === 1) api.close(+li.dataset.id);
});
$('tabList').addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
$('tabList').addEventListener('contextmenu', (e) => {
  const li = e.target.closest('.tab');
  if (!li) return;
  e.preventDefault();
  const t = state.tabs.get(+li.dataset.id);
  if (!t) return;
  showMenu(e.clientX, e.clientY, [
    { text: t.pinned ? 'Desafixar aba' : 'Fixar aba', icon: 'pin', run: () => api.pinTab(t.id, !t.pinned) },
    { text: 'Recarregar', icon: 'reload', run: () => api.tabAction(t.id, 'reload') },
    { text: 'Duplicar', icon: 'copy', run: () => api.tabAction(t.id, 'duplicate') },
    { text: t.muted ? 'Ativar som' : 'Silenciar', icon: t.muted ? 'speaker' : 'mute', run: () => api.tabAction(t.id, 'mute') },
    !t.ntp && { text: isFav(t) ? 'Remover dos favoritos' : 'Favoritar', icon: 'star', run: () => toggleFav(t) },
    '-',
    { text: 'Fechar outras abas', disabled: state.order.length < 2, run: () => api.tabAction(t.id, 'close-others') },
    { text: 'Fechar aba', kbd: 'Ctrl+W', run: () => api.close(t.id) },
  ], { fromLeft: true });
});

// ---------- Ilhas ----------

function renderChrome() {
  const t = activeTab();
  if (!t) return;
  $('btnBack').disabled = !t.canBack;
  $('btnForward').disabled = !t.canForward;
  const rk = t.loading ? 'close' : 'reload';
  const rb = $('btnReload');
  if (rb.dataset.k !== rk) { rb.dataset.k = rk; rb.innerHTML = ic(rk, 14); rb.title = t.loading ? 'Parar' : 'Recarregar (F5)'; }
  rb.disabled = t.ntp;
  $('ntp').hidden = !t.ntp;
  $('ntpPrivate').hidden = !t.private;
  $('ntpSearch').placeholder = t.private ? 'Pesquisar anonimamente' : 'Pesquisar no Google ou digitar um endereço';
  document.title = t.ntp ? 'DH Navegador' : `${t.title} — DH Navegador`;
  syncTitleBar();
}

$('btnBack').innerHTML = ic('back', 15);
$('btnForward').innerHTML = ic('forward', 15);
$('btnNewTab').innerHTML = ic('plus', 14);
$('btnMenu').innerHTML = ic('more', 15);
$('btnStar').innerHTML = ic('star', 14);
document.querySelector('.ntp-search .search-ic').innerHTML = ic('search', 15);
$('ntpPrivate').innerHTML = `${ic('mask', 26)}<b>Aba anônima</b><span>Logins, cookies e histórico somem quando você fecha a última aba anônima. Só os favoritos ficam, trancados pela sua senha.</span>`;

$('btnBack').onclick = () => api.nav('back');
$('btnForward').onclick = () => api.nav('forward');
$('btnReload').onclick = () => api.nav(activeTab()?.loading ? 'stop' : 'reload');
// "+" abre uma aba do mesmo tipo da que está ativa
$('btnNewTab').onclick = () => (activeTab()?.private ? api.newTab(null, { private: true }) : api.newTab(null));

$('btnMenu').onclick = async () => {
  const r = $('btnMenu').getBoundingClientRect();
  const t = activeTab();
  const page = t && !t.ntp;
  const [ab, sitePerms] = await Promise.all([api.adblockStatus(), page ? api.permSite() : []]);
  const favs = favorites().map((f) => ({ text: f.title || host(f.url), img: f.icon, mono: initialOf(f), run: () => navigate(f.url) }));
  showMenu(r.right, r.bottom + 8, [
    { text: 'Nova aba', icon: 'plus', kbd: 'Ctrl+T', run: () => api.newTab(null) },
    { text: 'Nova aba anônima', icon: 'mask', kbd: 'Ctrl+Shift+N', run: openPrivate },
    { text: 'Reabrir aba fechada', icon: 'undo', kbd: 'Ctrl+Shift+T', run: () => api.nav('reopen') },
    '-',
    { text: 'Endereço', icon: 'search', kbd: 'Ctrl+L', run: openCmd },
    page && { text: 'Buscar na página', icon: 'find', kbd: 'Ctrl+F', run: openFind },
    page && { text: isFav(t) ? 'Remover dos favoritos' : 'Favoritar esta página', icon: 'star', kbd: 'Ctrl+D', run: () => toggleFav(t) },
    '-',
    favs.length && { label: t?.private ? 'Favoritos anônimos' : 'Favoritos' },
    ...favs,
    '-',
    !t?.private && { text: 'Histórico', icon: 'clock', kbd: 'Ctrl+H', run: openHistory },
    { text: 'Downloads', icon: 'download', kbd: 'Ctrl+J', run: openDownloads },
    '-',
    page && { label: `Zoom ${t.zoom}%` },
    page && { text: 'Aumentar', icon: 'zoomIn', kbd: 'Ctrl +', run: () => api.nav('zoom-in') },
    page && { text: 'Diminuir', icon: 'zoomOut', kbd: 'Ctrl −', run: () => api.nav('zoom-out') },
    page && t.zoom !== 100 && { text: 'Tamanho padrão', kbd: 'Ctrl+0', run: () => api.nav('zoom-reset') },
    '-',
    page && { text: 'Vídeo flutuante', icon: 'pip', kbd: 'Alt+P', run: () => api.nav('pip') },
    page && { text: 'Imprimir…', icon: 'print', kbd: 'Ctrl+P', run: () => api.nav('print') },
    { text: 'Tela cheia', icon: 'expand', kbd: 'F11', run: () => api.nav('fullscreen') },
    page && { text: 'Ferramentas do desenvolvedor', icon: 'code', kbd: 'F12', run: () => api.nav('devtools') },
    '-',
    ab.enabled && page && { label: ab.count ? `${ab.count} anúncios e rastreadores bloqueados aqui` : 'Nada bloqueado nesta página' },
    { text: 'Bloquear anúncios', icon: 'shield', check: ab.enabled, run: () => api.adblockSet(!ab.enabled).then(() => toast(ab.enabled ? 'Bloqueador desligado' : 'Bloqueador ligado')) },
    sitePerms.length && { text: `Redefinir permissões de ${host(t.url)}`, icon: 'lock', run: () => api.permReset().then(() => toast('Permissões redefinidas')) },
    { text: 'Tornar navegador padrão…', icon: 'panda', run: () => api.makeDefault() },
    { text: 'Limpar dados de navegação…', icon: 'trash', danger: true, run: confirmClear },
  ]);
};

function confirmClear() {
  openModal(`
    <h2>Limpar dados de navegação?</h2>
    <p>Apaga cookies, logins nos sites, cache e dados dos sites. Você vai sair das contas em que está conectado. Favoritos e abas continuam.</p>
    <div class="modal-actions"><button class="btn" data-close>Cancelar</button><button class="btn danger" id="doClear">Limpar</button></div>`);
  $('doClear').onclick = async () => {
    await api.clearData();
    closeModal();
    toast('Dados de navegação apagados');
  };
}

// ---------- Aba anônima com senha ----------

async function openPrivate() {
  const st = await api.privateStatus();
  if (st.unlocked) { api.newTab(null, { private: true }); return; }
  const create = !st.exists;
  await openModal(`
    <div class="lock-head">
      <span class="lock-ic">${ic(create ? 'mask' : 'lock', 20)}</span>
      <h2>${create ? 'Crie a senha da aba anônima' : 'Aba anônima'}</h2>
      <p>${create ? 'Ela protege seus favoritos anônimos. Sem ela ninguém entra nem vê o que você salvou.' : 'Digite sua senha para entrar.'}</p>
    </div>
    <input class="pw" id="pw1" type="password" placeholder="Senha" autocomplete="off">
    ${create ? '<input class="pw" id="pw2" type="password" placeholder="Repita a senha" autocomplete="off">' : ''}
    <div class="pw-err" id="pwErr"></div>
    <div class="modal-actions">
      ${create ? '' : '<button class="link" id="pwForgot">Esqueci a senha</button>'}
      <button class="btn" data-close>Cancelar</button>
      <button class="btn primary" id="pwGo">${create ? 'Criar e entrar' : 'Entrar'}</button>
    </div>`);
  const pw1 = $('pw1'), pw2 = $('pw2');
  pw1.focus();
  const fail = (msg) => {
    $('pwErr').textContent = msg;
    const m = $('modal');
    m.classList.remove('shake'); void m.offsetWidth; m.classList.add('shake');
    pw1.select();
  };
  const go = async () => {
    if (pw1.value.length < 4) return fail('Use pelo menos 4 caracteres');
    if (create && pw1.value !== pw2.value) return fail('As senhas não são iguais');
    $('pwGo').disabled = true;
    const r = await api.privateUnlock(pw1.value);
    $('pwGo').disabled = false;
    if (!r.ok) return fail('Senha incorreta');
    state.privFavs = r.favorites;
    state.privUnlocked = true;
    await closeModal();
    api.newTab(null, { private: true });
  };
  $('pwGo').onclick = go;
  [pw1, pw2].forEach((i) => i?.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }));
  $('pwForgot')?.addEventListener('click', () => {
    $('modal').innerHTML = `
      <h2>Apagar a aba anônima?</h2>
      <p>Sem a senha não dá para recuperar os favoritos anônimos. Você pode apagar tudo e criar uma senha nova.</p>
      <div class="modal-actions"><button class="btn" data-close>Cancelar</button><button class="btn danger" id="pwReset">Apagar e recomeçar</button></div>`;
    $('pwReset').onclick = async () => { await api.privateReset(); state.privFavs = []; await closeModal(); openPrivate(); };
  });
}

// ---------- Endereço sob demanda ----------

const addr = $('address');
async function openCmd() {
  const t = activeTab();
  if (t?.ntp) { $('ntpSearch').focus(); return; }
  if (!$('cmd').hidden) { addr.select(); return; }
  await coverPage(true);
  const secure = /^https:/.test(t?.url || '');
  $('cmdIc').innerHTML = ic(t?.private ? 'mask' : secure ? 'lock' : 'globe', 14);
  $('cmdIc').title = secure ? 'Conexão segura' : 'Conexão não segura';
  $('btnStar').classList.toggle('on', isFav(t));
  $('btnStar').hidden = !t;
  addr.value = t?.url || '';
  $('cmd').classList.remove('out');
  $('cmd').hidden = false;
  addr.focus();
  addr.select();
}
async function closeCmd() {
  const c = $('cmd');
  if (c.hidden || c.classList.contains('out')) return;
  c.classList.add('out');
  await sleep(170);
  c.hidden = true;
  c.classList.remove('out');
  await coverPage(false);
}
addr.addEventListener('keydown', async (e) => {
  if (suggestKey(e, addr)) return;
  if (e.key === 'Enter') {
    const u = suggestPick(addr) || toUrl(addr.value);
    await closeCmd();
    if (!u) return;
    if (e.altKey) api.newTab(u, { after: true }); else navigate(u);
  } else if (e.key === 'Escape') closeCmd();
});
$('cmd').addEventListener('mousedown', (e) => { if (e.target === $('cmd')) closeCmd(); });
$('btnStar').onclick = async () => { await toggleFav(activeTab()); $('btnStar').classList.toggle('on', isFav(activeTab())); };

// ---------- Favoritos ----------

const initialOf = (f) => (f.title || host(f.url))[0]?.toUpperCase() || '?';

function renderFavs() {
  const t = activeTab();
  const list = favorites();
  $('ntpFavs').innerHTML = list.map((f, i) => `
    <button class="fav-tile" data-i="${i}" title="${esc(f.url)}">
      <span class="tile-ic">${f.icon ? `<img src="${esc(f.icon)}" alt="" data-mono="${esc(initialOf(f))}">` : `<span class="mono">${esc(initialOf(f))}</span>`}</span>
      <span class="label">${esc(f.title || host(f.url))}</span>
      <span class="tile-x" data-remove title="Remover">${ic('close', 9)}</span>
    </button>`).join('') || (t?.private ? '<span class="ntp-empty">Use Ctrl+D numa página para guardar aqui</span>' : '');
  // Ícone que não carregou vira a inicial do site
  $('ntpFavs').querySelectorAll('img[data-mono]').forEach((img) => {
    img.onerror = () => { const s = document.createElement('span'); s.className = 'mono'; s.textContent = img.dataset.mono; img.replaceWith(s); };
  });
}
let favsCtx = null;
const renderFavsIfChanged = () => { const k = activeTab()?.private ? 'p' : 'n'; if (k !== favsCtx) { favsCtx = k; renderFavs(); } };

async function saveFavs(list, priv) {
  if (priv) {
    state.privFavs = list;
    await api.privateFavs(list);
  } else {
    state.settings = await api.setSettings({ favorites: list });
  }
  renderFavs();
}

async function toggleFav(t) {
  if (!t || t.ntp) return;
  const list = favsFor(t);
  if (isFav(t)) {
    await saveFavs(list.filter((f) => f.url !== t.url), t.private);
    toast('Removido dos favoritos');
  } else {
    await saveFavs([...list, { url: t.url, title: t.title, icon: t.favicon }], t.private);
    toast(t.private ? 'Guardado nos favoritos anônimos' : 'Adicionado aos favoritos');
  }
}

$('ntpFavs').addEventListener('click', (e) => {
  const tile = e.target.closest('[data-i]');
  if (!tile) return;
  const i = +tile.dataset.i;
  const priv = !!activeTab()?.private;
  if (e.target.closest('[data-remove]')) saveFavs(favorites().filter((_, j) => j !== i), priv);
  else navigate(favorites()[i].url);
});
$('ntpFavs').addEventListener('auxclick', (e) => {
  const tile = e.target.closest('[data-i]');
  if (tile && e.button === 1) api.newTab(favorites()[+tile.dataset.i].url, { activate: false, after: true });
});

// Guarda o ícone do site no favorito quando a página carrega
function refreshFavIcon(t) {
  if (!t.favicon || t.ntp) return;
  const list = favsFor(t);
  const f = list.find((x) => x.url === t.url);
  if (f && f.icon !== t.favicon) saveFavs(list.map((x) => (x === f ? { ...x, icon: t.favicon } : x)), t.private);
}

$('ntpSearch').addEventListener('keydown', (e) => {
  if (suggestKey(e, e.target)) return;
  if (e.key !== 'Enter') return;
  const u = suggestPick(e.target) || toUrl(e.target.value);
  if (u) { navigate(u); e.target.value = ''; suggestClose(e.target); }
});

// ---------- A página ocupa todo o espaço abaixo das ilhas ----------

function sendBounds() {
  const r = $('content').getBoundingClientRect();
  api.setBounds({ x: r.left, y: r.top, width: r.width, height: r.height });
}
new ResizeObserver(sendBounds).observe($('content'));
window.addEventListener('resize', () => { sendBounds(); placeGlider(); });

// A página é desenhada por cima da interface; para mostrar menus por cima dela,
// trocamos ela por uma foto enquanto estão abertos
let coverDepth = 0;
async function coverPage(on) {
  const snap = $('snap');
  if (on) {
    if (coverDepth++ > 0) return;
    const shot = await api.snapshot();
    if (shot) {
      snap.src = shot;
      try { await snap.decode(); } catch {}
      snap.hidden = false;
    }
    await api.cover(true);
  } else {
    if (coverDepth === 0 || --coverDepth > 0) return;
    await api.cover(false);
    requestAnimationFrame(() => requestAnimationFrame(() => { if (!coverDepth) snap.hidden = true; }));
  }
}

// ---------- Menu ----------

let menuEntries = null;
async function showMenu(x, y, entries, { fromLeft = false } = {}) {
  if (menuEntries) await hideMenu(true);
  entries = entries.filter(Boolean).filter((e, i, a) => e !== '-' || (i > 0 && a[i - 1] !== '-' && i < a.length - 1));
  menuEntries = entries;
  await coverPage(true);
  const m = $('menu');
  m.innerHTML = entries.map((e, i) => {
    if (e === '-') return '<hr>';
    if (e.label) return `<div class="menu-label">${esc(e.label)}</div>`;
    const lead = e.img ? `<img class="mi" src="${esc(e.img)}" alt="">` : e.mono ? `<span class="mono-mi">${esc(e.mono)}</span>`
      : e.icon === 'panda' ? '<span class="mi-panda"></span>' : e.icon ? ic(e.icon, 14) : '<span class="ic-sp"></span>';
    const tail = e.check !== undefined ? `<span class="check${e.check ? ' on' : ''}"></span>` : e.kbd ? `<kbd>${esc(e.kbd)}</kbd>` : '';
    return `<button data-i="${i}" class="${e.danger ? 'danger' : ''}" ${e.disabled ? 'disabled' : ''}>${lead}<span>${esc(e.text)}</span>${tail}</button>`;
  }).join('');
  m.querySelectorAll('img.mi').forEach((img) => (img.onerror = () => (img.style.visibility = 'hidden')));
  m.classList.toggle('from-left', fromLeft);
  m.classList.remove('out');
  m.hidden = false;
  const w = m.offsetWidth, h = m.offsetHeight;
  let left = fromLeft ? x : x - w;
  let top = y;
  if (left + w > innerWidth - 6) left = innerWidth - w - 6;
  if (top + h > innerHeight - 6) top = Math.max(6, y - h);
  m.style.left = Math.max(6, left) + 'px';
  m.style.top = top + 'px';
}

async function hideMenu(instant) {
  if (!menuEntries) return;
  menuEntries = null;
  const m = $('menu');
  if (!instant) { m.classList.add('out'); await sleep(170); }
  if (!menuEntries) m.hidden = true;
  await coverPage(false);
}

$('menu').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-i]');
  if (!b || !menuEntries) return;
  const entry = menuEntries[+b.dataset.i];
  await hideMenu(true);
  entry.run?.();
});
document.addEventListener('mousedown', (e) => {
  if (menuEntries && !e.target.closest('#menu')) hideMenu();
}, true);
window.addEventListener('blur', () => hideMenu());

// Clique direito dentro de uma página
function pageMenu(c) {
  const act = (a) => () => api.pageAction(a);
  const E = [];
  if (c.linkURL) E.push(
    { text: 'Abrir link em nova aba', icon: 'plus', run: act('link-new-tab') },
    { text: 'Copiar endereço do link', icon: 'link', run: act('copy-link') },
    { text: 'Baixar link', icon: 'download', run: act('save-link') }, '-');
  if (c.mediaType === 'image' && c.srcURL) E.push(
    { text: 'Abrir imagem em nova aba', icon: 'image', run: act('image-new-tab') },
    { text: 'Copiar imagem', icon: 'copy', run: act('copy-image') },
    { text: 'Baixar imagem', icon: 'download', run: act('save-image') }, '-');
  if (c.isEditable) E.push(
    { text: 'Recortar', kbd: 'Ctrl+X', disabled: !c.canCut, run: act('cut') },
    { text: 'Copiar', kbd: 'Ctrl+C', disabled: !c.canCopy, run: act('copy') },
    { text: 'Colar', kbd: 'Ctrl+V', disabled: !c.canPaste, run: act('paste') },
    { text: 'Selecionar tudo', kbd: 'Ctrl+A', run: act('selectAll') }, '-');
  else if (c.selectionText) {
    const q = c.selectionText.trim();
    E.push(
      { text: 'Copiar', icon: 'copy', kbd: 'Ctrl+C', run: act('copy') },
      { text: `Pesquisar “${q.length > 28 ? q.slice(0, 28) + '…' : q}”`, icon: 'search', run: () => api.newTab(ENGINE.url + encodeURIComponent(q), { after: true }) }, '-');
  }
  if (!c.linkURL && !c.isEditable && !c.selectionText && c.mediaType !== 'image') E.push(
    { text: 'Voltar', icon: 'back', kbd: 'Alt+←', disabled: !c.canBack, run: act('back') },
    { text: 'Avançar', icon: 'forward', kbd: 'Alt+→', disabled: !c.canForward, run: act('forward') },
    { text: 'Recarregar', icon: 'reload', kbd: 'F5', run: act('reload') }, '-',
    { text: 'Imprimir…', icon: 'print', kbd: 'Ctrl+P', run: act('print') },
    { text: 'Ver código-fonte', icon: 'code', run: act('view-source') });
  E.push({ text: 'Inspecionar', icon: 'code', kbd: 'F12', run: act('inspect') });
  showMenu(c.x, c.y, E, { fromLeft: true });
}

// ---------- Janela (modal) ----------

async function openModal(html) {
  await coverPage(true);
  $('modal').className = 'modal';
  $('modal').innerHTML = html;
  $('overlay').hidden = false;
}
async function closeModal() {
  if ($('overlay').hidden) return;
  $('overlay').hidden = true;
  await coverPage(false);
}
$('overlay').addEventListener('mousedown', (e) => { if (e.target === $('overlay')) closeModal(); });
$('modal').addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeModal(); });

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (menuEntries) hideMenu();
  else if (!$('overlay').hidden) closeModal();
});

// ---------- Aviso: a ilha da direita se estica ----------

let toastTimer;
function toast(msg, dlId) {
  $('toastIn').innerHTML = `<span>${esc(msg)}</span>${dlId ? '<button>Mostrar</button>' : ''}`;
  if (dlId) $('toastIn').querySelector('button').onclick = () => api.dlShow(dlId);
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), dlId ? 6000 : 2600);
}

// ---------- Eventos do processo principal ----------

api.on('tab-created', (t, idx) => {
  state.tabs.set(t.id, t);
  if (!state.order.includes(t.id)) state.order.splice(idx, 0, t.id);
  renderTabs();
});
api.on('tab-update', (t) => {
  if (!state.tabs.has(t.id)) return;
  state.tabs.set(t.id, t);
  renderTabs();
  if (t.id === state.active) renderChrome();
  refreshFavIcon(t);
});
api.on('tab-order', (order) => {
  if (tabDrag.active) return; // durante o arrasto a interface já está na ordem certa
  state.order = order.filter((id) => state.tabs.has(id));
  renderTabs();
});
api.on('tab-closed', (id) => {
  state.tabs.delete(id);
  state.order = state.order.filter((x) => x !== id);
  renderTabs();
});
api.on('tab-activated', (id) => {
  state.active = id;
  closeCmd();
  renderTabs();
  renderChrome();
  renderFavsIfChanged();
});
api.on('focus-omnibox', openCmd);
api.on('toggle-bookmark', () => toggleFav(activeTab()));
api.on('private-request', openPrivate);
api.on('private-locked', () => { state.privFavs = []; state.privUnlocked = false; favsCtx = null; renderFavsIfChanged(); });
api.on('page-tint', (c) => {
  const root = document.documentElement;
  if (c) root.style.setProperty('--tint', c);
  else root.style.removeProperty('--tint');
  // Site escuro: as ilhas clareiam um pouco para não sumirem no fundo
  const [r, g, b] = (c?.match(/\d+/g) || [255, 255, 255]).map(Number);
  document.body.dataset.tint = 0.2126 * r + 0.7152 * g + 0.0722 * b < 60 ? 'dark' : 'light';
});
api.on('page-menu', pageMenu);
api.on('toast', toast);

window.addEventListener('DOMContentLoaded', async () => {
  const s = await api.init();
  state.settings = s.settings;
  s.tabs.forEach((t) => state.tabs.set(t.id, t));
  state.order = s.tabs.map((t) => t.id);
  state.active = s.active;
  setDownloads(s.downloads);
  renderFavsIfChanged();
  renderTabs();
  renderChrome();
  sendBounds();
  // A página só aparece depois da intro
  playIntro(() => {
    api.cover(false);
    if (activeTab()?.ntp) $('ntpSearch').focus();
  });
});
