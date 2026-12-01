// Downloads: vão direto para a pasta Downloads, com progresso, cancelar e abrir
const fs = require('fs');
const path = require('path');
const { shell } = require('electron');

module.exports = function createDownloads({ dir, send }) {
  const list = []; // mais recente primeiro
  const live = new Map(); // id -> DownloadItem enquanto baixa
  let nextId = 1;
  let timer = null;

  const pub = (d) => ({ id: d.id, name: d.name, state: d.state, received: d.received, total: d.total, private: d.private });
  // Progresso chega muitas vezes por segundo; a interface recebe no máximo ~6 por segundo
  const emit = () => {
    if (timer) return;
    timer = setTimeout(() => { timer = null; send('downloads', list.map(pub)); }, 160);
  };

  function attach(ses, isPrivate) {
    ses.on('will-download', (_e, item) => {
      const ext = path.extname(item.getFilename());
      const base = path.basename(item.getFilename(), ext);
      let name = item.getFilename();
      for (let n = 1; fs.existsSync(path.join(dir(), name)) || list.some((d) => d.name === name && d.state === 'progressing'); n++) name = `${base} (${n})${ext}`;
      const file = path.join(dir(), name);
      item.setSavePath(file);
      const d = { id: nextId++, name, file, state: 'progressing', received: 0, total: item.getTotalBytes(), private: isPrivate };
      list.unshift(d);
      if (list.length > 30) list.length = 30;
      live.set(d.id, item);
      send('toast', `Baixando ${name}…`);
      emit();
      item.on('updated', (_ev, st) => {
        d.state = st === 'interrupted' ? 'interrupted' : 'progressing';
        d.received = item.getReceivedBytes();
        d.total = item.getTotalBytes();
        emit();
      });
      item.once('done', (_ev, st) => {
        live.delete(d.id);
        d.state = st; // completed | cancelled | interrupted
        d.received = item.getReceivedBytes();
        emit();
        if (st === 'completed') send('toast', `Download concluído: ${name}`, d.id);
        else if (st === 'interrupted') send('toast', `Download falhou: ${name}`);
      });
    });
  }

  const find = (id) => list.find((d) => d.id === id);
  return {
    attach,
    list: () => list.map(pub),
    cancel(id) { live.get(id)?.cancel(); },
    open(id) { const d = find(id); if (d?.state === 'completed') shell.openPath(d.file); },
    show(id) { const d = find(id); if (d) shell.showItemInFolder(d.file); },
    clear() { for (let i = list.length - 1; i >= 0; i--) if (list[i].state !== 'progressing') list.splice(i, 1); emit(); },
    // A anônima não deixa lista para trás
    forgetPrivate() { for (let i = list.length - 1; i >= 0; i--) if (list[i].private && list[i].state !== 'progressing') list.splice(i, 1); emit(); },
  };
};
