// Recursos extras da interface: buscar na página, permissões, sugestões, histórico, downloads e arrastar abas

// A ilha muda de largura suavemente quando o conteúdo dela troca
function morph(el, change) {
  const w0 = el.getBoundingClientRect().width;
  change();
  const w1 = el.getBoundingClientRect().width;
  if (Math.abs(w1 - w0) < 1) return;
  el.style.width = w0 + 'px';
  void el.offsetWidth;
  el.classList.add('morphing');
  el.style.width = w1 + 'px';
  clearTimeout(el._morph);
  el._morph = setTimeout(() => { el.classList.remove('morphing'); el.style.width = ''; placeGlider(); }, 580);
}

// ---------- 1. Buscar na página: a ilha do meio vira a caixa de busca ----------

const findInput = $('findInput');
let findOpen = false;
$('find').querySelector('.find-ic').innerHTML = ic('search', 13);
$('findPrev').innerHTML = ic('up', 13);
$('findNext').innerHTML = ic('down', 13);
$('findClose').innerHTML = ic('close', 11);

function openFind() {
  const t = activeTab();
  if (!t || t.ntp) return;
  if (!findOpen) {
    findOpen = true;
    morph($('mid'), () => { $('mid').classList.add('finding'); $('find').hidden = false; });
  }
  findInput.focus();
  findInput.select();
  if (findInput.value) startFind();
}
function closeFind(refocus = true) {
  if (!findOpen) return;
  findOpen = false;
  api.findStop();
  $('findCount').textContent = '';
  morph($('mid'), () => { $('mid').classList.remove('finding'); $('find').hidden = true; });
  if (refocus) api.focusPage();
}
// Logo depois de carregar, o Chromium às vezes ignora a primeira busca: tenta de novo se não vier resposta
let findRetry;
function startFind() {
  api.find(findInput.value);
  clearTimeout(findRetry);
  if (findInput.value) findRetry = setTimeout(() => api.find(findInput.value), 450);
}
findInput.addEventListener('input', startFind);
findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); if (findInput.value) api.find(findInput.value, { findNext: true, forward: !e.shiftKey }); }
  else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
});
$('findPrev').onclick = () => findInput.value && api.find(findInput.value, { findNext: true, forward: false });
$('findNext').onclick = () => findInput.value && api.find(findInput.value, { findNext: true, forward: true });
$('findClose').onclick = () => closeFind();
api.on('find-result', (r) => { clearTimeout(findRetry); $('findCount').textContent = findInput.value ? (r.matches ? `${r.active} de ${r.matches}` : 'Nada') : ''; });
api.on('find-open', openFind);
api.on('find-close', () => closeFind(false));
api.on('tab-activated', () => closeFind(false));

// ---------- 2. Pedido de permissão: a ilha da direita se estica ----------

api.on('perm-ask', (p) => {
  const el = $('perm');
  if (!p) { el.classList.remove('show'); return; }
  $('toast').classList.remove('show');
  $('permIn').innerHTML = `<span><b>${esc(p.host)}</b> quer ${esc(p.text)}</span>
    <button class="pbtn" data-a="0">Bloquear</button><button class="pbtn primary" data-a="1">Permitir</button>`;
  $('permIn').onclick = (e) => {
    const b = e.target.closest('[data-a]');
    if (b) api.permAnswer(p.id, b.dataset.a === '1');
  };
  el.classList.add('show');
});

// ---------- 3. Sugestões enquanto digita ----------

const suggs = new Map([[addr, { list: $('cmdSugg'), rows: [], sel: 0, seq: 0 }], [$('ntpSearch'), { list: $('ntpSugg'), rows: [], sel: 0, seq: 0 }]]);

const rowIcon = (r) => r.icon ? `<img src="${esc(r.icon)}" alt="">` : ic(r.kind === 'search' ? 'search' : r.kind === 'fav' ? 'star' : r.kind === 'go' ? 'globe' : 'clock', 13);
function renderSugg(s) {
  s.list.hidden = s.rows.length < 2 && s.rows[0]?.kind !== 'go';
  s.list.innerHTML = s.rows.map((r, i) => `
    <li class="sg${i === s.sel ? ' sel' : ''}" data-i="${i}">
      <span class="sg-ic">${rowIcon(r)}</span>
      <span class="sg-t">${esc(r.title)}</span>
      ${r.kind === 'search' || r.kind === 'go' ? '' : `<span class="sg-u">${esc(displayHost(r.url))}</span>`}
    </li>`).join('');
  s.list.querySelectorAll('img').forEach((img) => (img.onerror = () => img.replaceWith(Object.assign(document.createElement('span'), { innerHTML: ic('globe', 13) }))));
}
const displayHost = (u) => (u || '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

for (const [input, s] of suggs) {
  input.addEventListener('input', async () => {
    const q = input.value;
    const seq = ++s.seq;
    if (!q.trim()) { suggestClose(input); return; }
    const t = activeTab();
    // Na anônima só os favoritos anônimos (nada de histórico)
    const found = t?.private
      ? state.privFavs.filter((f) => (f.url + ' ' + f.title).toLowerCase().includes(q.trim().toLowerCase())).slice(0, 5).map((f) => ({ ...f, fav: true }))
      : await api.suggest(q);
    if (seq !== s.seq) return;
    const typed = toUrl(q);
    const isSearch = typed.startsWith(ENGINE.url);
    s.rows = [
      { kind: isSearch ? 'search' : 'go', url: typed, title: isSearch ? `Pesquisar “${q.trim()}”` : displayHost(typed) },
      ...found.filter((f) => f.url !== typed).map((f) => ({ kind: f.fav ? 'fav' : 'hist', url: f.url, title: f.title || displayHost(f.url), icon: f.icon })),
    ];
    s.sel = 0;
    renderSugg(s);
  });
  input.addEventListener('blur', () => setTimeout(() => suggestClose(input), 120));
  s.list.addEventListener('mousedown', (e) => {
    const li = e.target.closest('[data-i]');
    if (!li) return;
    e.preventDefault();
    const url = s.rows[+li.dataset.i]?.url;
    suggestClose(input);
    if (input === addr) closeCmd().then(() => navigate(url));
    else { input.value = ''; navigate(url); }
  });
  s.list.addEventListener('mousemove', (e) => {
    const li = e.target.closest('[data-i]');
    if (li && +li.dataset.i !== s.sel) { s.sel = +li.dataset.i; renderSugg(s); }
  });
}

// Setas escolhem a sugestão; devolve true quando a tecla foi usada aqui
function suggestKey(e, input) {
  const s = suggs.get(input);
  if (!s || s.list.hidden || !s.rows.length) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    s.sel = (s.sel + (e.key === 'ArrowDown' ? 1 : -1) + s.rows.length) % s.rows.length;
    renderSugg(s);
    return true;
  }
  if (e.key === 'Escape') { e.preventDefault(); suggestClose(input); return true; }
  return false;
}
function suggestPick(input) {
  const s = suggs.get(input);
  return s && !s.list.hidden ? s.rows[s.sel]?.url : null;
}
function suggestClose(input) {
  const s = suggs.get(input);
  if (!s) return;
  s.seq++;
  s.rows = [];
  s.list.hidden = true;
}

// Histórico (Ctrl+H)
const dayLabel = (ts) => {
  const d = new Date(ts), today = new Date();
  const diff = Math.round((new Date(today.toDateString()) - new Date(d.toDateString())) / 864e5);
  return diff === 0 ? 'Hoje' : diff === 1 ? 'Ontem' : d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
};
async function openHistory() {
  if (activeTab()?.private) return;
  await openModal(`
    <div class="pane-head"><h2>Histórico</h2><button class="icon-btn" data-close title="Fechar">${ic('close', 12)}</button></div>
    <label class="pane-search">${ic('search', 13)}<input id="histQ" type="text" spellcheck="false" placeholder="Buscar no histórico"></label>
    <ul class="hist-list" id="histList"></ul>
    <div class="modal-actions"><button class="link" id="histClear">Limpar todo o histórico</button><button class="btn" data-close>Fechar</button></div>`);
  $('modal').classList.add('wide');
  let items = [];
  const render = async () => {
    items = await api.historyList($('histQ').value);
    let last = '';
    $('histList').innerHTML = items.map((e, i) => {
      const day = dayLabel(e.last);
      const head = day !== last ? `<li class="hist-day">${esc(day)}</li>` : '';
      last = day;
      const time = new Date(e.last).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      return `${head}<li class="hist-row" data-i="${i}"><span class="hist-time">${time}</span><span class="hist-t">${esc(e.title || displayHost(e.url))}</span><span class="hist-u">${esc(host(e.url))}</span><button class="icon-btn hist-x" data-x="${i}" title="Remover">${ic('close', 10)}</button></li>`;
    }).join('') || '<li class="hist-empty">Nada por aqui</li>';
  };
  $('histQ').addEventListener('input', render);
  $('histQ').focus();
  $('histList').onclick = async (e) => {
    const x = e.target.closest('[data-x]');
    if (x) { await api.historyRemove(items[+x.dataset.x].url); render(); return; }
    const row = e.target.closest('[data-i]');
    if (row) { const url = items[+row.dataset.i].url; await closeModal(); navigate(url); }
  };
  $('histClear').onclick = async () => { await api.historyClear(); render(); toast('Histórico apagado'); };
  render();
}
api.on('history-open', openHistory);

// ---------- 4. Downloads ----------

let dls = [];
let dlPanelOpen = false;
const fmtBytes = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB').replace('.', ',');

function setDownloads(list) {
  dls = list || [];
  const b = $('btnDl');
  const active = dls.filter((d) => d.state === 'progressing');
  const total = active.reduce((s, d) => s + (d.total || 0), 0);
  const got = active.reduce((s, d) => s + d.received, 0);
  const p = active.length ? (total ? got / total : 0.15) : 1;
  const C = 2 * Math.PI * 9;
  // O botão só aparece quando existe algum download; enquanto baixa, um anel mostra o progresso
  morph(document.querySelector('.island.right'), () => { b.hidden = !dls.length; });
  b.classList.toggle('busy', active.length > 0);
  b.innerHTML = `<svg class="ring" viewBox="0 0 22 22" width="22" height="22"><circle cx="11" cy="11" r="9" class="ring-bg"/><circle cx="11" cy="11" r="9" class="ring-fg" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - p)}"/></svg>${ic('download', 12)}`;
  if (dlPanelOpen) renderDlPanel();
}
api.on('downloads', setDownloads);

function dlStatus(d) {
  if (d.state === 'progressing') return d.total ? `${fmtBytes(d.received)} de ${fmtBytes(d.total)}` : fmtBytes(d.received);
  if (d.state === 'completed') return fmtBytes(d.received || d.total);
  if (d.state === 'cancelled') return 'Cancelado';
  return 'Falhou';
}
function renderDlPanel() {
  const m = $('menu');
  m.innerHTML = `
    <div class="pane-head small"><b>Downloads</b>${dls.some((d) => d.state !== 'progressing') ? '<button class="link" data-dl="clear">Limpar</button>' : ''}</div>
    ${dls.map((d) => `
      <div class="dl-row ${d.state}" data-open="${d.id}">
        <span class="dl-ic">${ic(d.state === 'completed' ? 'file' : 'download', 14)}</span>
        <span class="dl-info"><span class="dl-name">${esc(d.name)}</span><span class="dl-st">${dlStatus(d)}</span>
          ${d.state === 'progressing' ? `<span class="dl-bar"><i style="width:${d.total ? (100 * d.received / d.total).toFixed(1) : 8}%"></i></span>` : ''}</span>
        ${d.state === 'progressing' ? `<button class="icon-btn" data-dl="cancel" data-id="${d.id}" title="Cancelar">${ic('close', 11)}</button>`
          : d.state === 'completed' ? `<button class="icon-btn" data-dl="show" data-id="${d.id}" title="Mostrar na pasta">${ic('folder', 13)}</button>` : ''}
      </div>`).join('') || '<div class="dl-empty">Nenhum download ainda</div>'}`;
}
async function openDownloads() {
  const r = ($('btnDl').hidden ? $('btnMenu') : $('btnDl')).getBoundingClientRect();
  await showMenu(r.right, r.bottom + 8, [{ label: '' }]);
  $('menu').classList.add('panel');
  dlPanelOpen = true;
  renderDlPanel();
  const w = $('menu').offsetWidth;
  $('menu').style.left = Math.max(6, Math.min(r.right - w, innerWidth - w - 6)) + 'px';
}
$('btnDl').onclick = openDownloads;
api.on('downloads-open', openDownloads);
$('menu').addEventListener('click', (e) => {
  if (!dlPanelOpen) return;
  const b = e.target.closest('[data-dl]');
  if (b) {
    const id = +b.dataset.id;
    if (b.dataset.dl === 'cancel') api.dlCancel(id);
    if (b.dataset.dl === 'show') api.dlShow(id);
    if (b.dataset.dl === 'clear') api.dlClear();
    return;
  }
  const row = e.target.closest('[data-open]');
  if (row?.classList.contains('completed')) { api.dlOpen(+row.dataset.open); hideMenu(); }
});
// O painel usa o mesmo lugar dos menus; ao fechar, volta a ser menu
new MutationObserver(() => { if ($('menu').hidden) { dlPanelOpen = false; $('menu').classList.remove('panel'); } }).observe($('menu'), { attributes: true, attributeFilter: ['hidden'] });

// ---------- 7. Arrastar abas para reordenar ----------

const tabDrag = { active: false, justDropped: false };
let drag = null;
const liveTabs = () => [...$('tabList').children].filter((c) => !c.classList.contains('leaving'));

// Move a aba no DOM e as vizinhas deslizam da posição antiga para a nova
function flipMove(li, ref) {
  const els = liveTabs();
  const before = new Map(els.map((x) => [x, x.offsetLeft]));
  $('tabList').insertBefore(li, ref);
  for (const x of els) {
    if (x === li) continue;
    const dx = before.get(x) - x.offsetLeft;
    if (!dx) continue;
    x.style.transition = 'none';
    x.style.transform = `translateX(${dx}px)`;
    void x.offsetWidth;
    x.style.transition = '';
    x.style.transform = '';
  }
}

$('tabList').addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const li = e.target.closest('.tab');
  if (!li || e.target.closest('button') || li.classList.contains('leaving')) return;
  drag = { li, id: +li.dataset.id, x0: e.clientX, started: false };
});
window.addEventListener('pointermove', (e) => {
  const d = drag;
  if (!d) return;
  if (!d.started) {
    if (Math.abs(e.clientX - d.x0) < 6) return;
    d.started = true;
    tabDrag.active = true;
    d.grab = d.x0 - d.li.getBoundingClientRect().left;
    d.li.classList.add('dragging');
  }
  const list = $('tabList');
  const lr = list.getBoundingClientRect();
  const left = Math.max(0, Math.min(e.clientX - lr.left - d.grab, lr.width - d.li.offsetWidth));
  // Fixadas só trocam com fixadas, normais com normais
  const pinned = d.li.classList.contains('pinned');
  const group = liveTabs().filter((x) => x.classList.contains('pinned') === pinned);
  const others = group.filter((x) => x !== d.li);
  const center = left + d.li.offsetWidth / 2;
  const target = others.find((x) => center < x.offsetLeft + x.offsetWidth / 2);
  const ref = target || (others.length ? others[others.length - 1].nextSibling : d.li.nextSibling);
  if (ref !== d.li && ref !== d.li.nextSibling) flipMove(d.li, ref);
  d.li.style.transform = `translateX(${left - d.li.offsetLeft}px)`;
  if (d.id === state.active) {
    const g = $('glider');
    g.classList.add('instant');
    g.style.transform = `translateX(${left}px)`;
  }
});
window.addEventListener('pointerup', () => {
  const d = drag;
  drag = null;
  if (!d?.started) return;
  const ids = liveTabs().map((x) => +x.dataset.id);
  state.order = ids;
  api.moveTab(d.id, ids.indexOf(d.id));
  d.li.classList.remove('dragging');
  d.li.style.transform = '';
  $('glider').classList.remove('instant');
  placeGlider();
  tabDrag.active = false;
  tabDrag.justDropped = true;
  setTimeout(() => (tabDrag.justDropped = false), 60);
});
