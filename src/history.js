// Histórico da navegação normal (a aba anônima nunca passa por aqui) e sugestões da barra de endereço
const fs = require('fs');
const path = require('path');

const bare = (u) => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
const MAX = 5000;

module.exports = function createHistory(file) {
  let items = [];
  try { items = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  let timer = null;
  const write = () => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(items)); };
  const save = () => { clearTimeout(timer); timer = setTimeout(() => { timer = null; try { write(); } catch {} }, 800); };

  return {
    visit(url, title) {
      if (!/^https?:/i.test(url)) return;
      const e = items.find((x) => x.url === url);
      if (e) {
        e.visits++;
        e.last = Date.now();
        if (title) e.title = title;
        items = [e, ...items.filter((x) => x !== e)];
      } else {
        items.unshift({ url, title: title || '', visits: 1, last: Date.now() });
        if (items.length > MAX) items.length = MAX;
      }
      save();
    },
    title(url, title) {
      const e = items.find((x) => x.url === url);
      if (e && title && e.title !== title) { e.title = title; save(); }
    },
    list(q = '', limit = 300) {
      const s = q.trim().toLowerCase();
      const out = s ? items.filter((e) => e.url.toLowerCase().includes(s) || e.title.toLowerCase().includes(s)) : items;
      return out.slice(0, limit);
    },
    // Endereços que começam com o que foi digitado vêm primeiro; favoritos e sites muito visitados sobem
    suggest(q, favorites = [], limit = 6) {
      const s = q.trim().toLowerCase();
      if (!s) return [];
      const score = (e, fav) => {
        const u = bare(e.url).toLowerCase();
        const t = (e.title || '').toLowerCase();
        let v;
        if (u.startsWith(s)) v = 100;
        else if (u.split(/[./?#=-]/).some((p) => p.startsWith(s))) v = 60;
        else if (t.split(/\s+/).some((w) => w.startsWith(s))) v = 45;
        else if (u.includes(s) || t.includes(s)) v = 20;
        else return 0;
        if (fav) v += 25;
        v += Math.min(30, Math.log2(1 + (e.visits || 1)) * 6);
        if (!bare(e.url).includes('/')) v += 12; // página inicial do site
        return v;
      };
      const seen = new Set();
      const all = [];
      for (const f of favorites) { const v = score(f, true); if (v) all.push({ url: f.url, title: f.title, icon: f.icon, fav: true, v }); }
      for (const e of items.slice(0, 3000)) { const v = score(e, false); if (v) all.push({ url: e.url, title: e.title, v }); }
      return all.sort((a, b) => b.v - a.v).filter((e) => { const k = bare(e.url); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, limit);
    },
    remove(url) { items = items.filter((e) => e.url !== url); save(); },
    clear() { items = []; save(); },
    flush() { if (timer) { clearTimeout(timer); timer = null; try { write(); } catch {} } },
  };
};
