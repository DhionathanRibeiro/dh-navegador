// Pedidos de permissão dos sites (câmera, microfone, localização, notificações...).
// Na sessão normal a escolha fica guardada por site; na anônima só vale até fechar.

// Coisas inofensivas que todo navegador libera sem perguntar
const AUTO = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'keyboardLock', 'speaker-selection', 'mediaKeySystem', 'storage-access', 'top-level-storage-access']);

const LABELS = {
  camera: 'usar sua câmera',
  microphone: 'usar seu microfone',
  'camera+microphone': 'usar sua câmera e seu microfone',
  geolocation: 'saber sua localização',
  notifications: 'enviar notificações',
  'clipboard-read': 'ver o que você copiou',
  midi: 'usar dispositivos MIDI',
  midiSysex: 'controlar dispositivos MIDI',
  hid: 'acessar dispositivos conectados',
  serial: 'acessar portas seriais',
  usb: 'acessar dispositivos USB',
  'idle-detection': 'saber quando você está ausente',
  'window-management': 'ver e usar suas telas',
  openExternal: 'abrir outro aplicativo',
};
const NAMES = { camera: 'Câmera', microphone: 'Microfone', geolocation: 'Localização', notifications: 'Notificações', 'clipboard-read': 'Área de transferência', openExternal: 'Abrir aplicativos' };

const originOf = (u) => { try { const o = new URL(u).origin; return o === 'null' ? u : o; } catch { return u || ''; } };

// Permissão "media" vira câmera e/ou microfone, para guardar cada um separado
function keysOf(permission, details) {
  if (permission === 'media') {
    const types = details?.mediaTypes?.length ? details.mediaTypes : ['video', 'audio'];
    return types.map((t) => (t === 'video' ? 'camera' : 'microphone'));
  }
  if (permission === 'openExternal') return ['openExternal'];
  return [permission];
}

module.exports = function createPermissions({ settings, save, ask }) {
  const stored = () => (settings().permissions ||= {});

  function attach(ses, persistent) {
    const mem = {};
    const table = () => (persistent ? stored() : mem);
    const get = (o, k) => table()[o]?.[k];
    const set = (o, k, v) => { (table()[o] ||= {})[k] = v; if (persistent) save(); };

    ses.setPermissionRequestHandler((wc, permission, callback, details) => {
      if (AUTO.has(permission)) return callback(true);
      const origin = originOf(details?.requestingUrl || wc?.getURL());
      const keys = keysOf(permission, details);
      const saved = keys.map((k) => get(origin, k));
      if (saved.some((v) => v === false)) return callback(false);
      if (saved.every((v) => v === true)) return callback(true);
      const text = LABELS[keys.join('+')] || LABELS[keys[0]] || `usar: ${permission}`;
      ask({ wc, origin, text }).then((allow) => {
        if (allow !== null) keys.forEach((k) => set(origin, k, allow));
        callback(!!allow);
      });
    });

    ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
      if (AUTO.has(permission)) return true;
      const origin = originOf(requestingOrigin || wc?.getURL());
      if (permission === 'media') return get(origin, details?.mediaType === 'video' ? 'camera' : 'microphone') === true;
      return get(origin, permission) === true;
    });

    return {
      list: (url) => Object.entries(table()[originOf(url)] || {}).map(([k, v]) => ({ key: k, name: NAMES[k] || k, allow: v })),
      reset: (url) => { delete table()[originOf(url)]; if (persistent) save(); },
    };
  }

  return { attach, originOf };
};
