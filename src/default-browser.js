// Registra o DH Navegador no Windows como navegador (só na conta do usuário, sem pedir administrador)
// e abre a tela do Windows onde ele pode ser escolhido como padrão.
const { app, shell } = require('electron');
const { execFile } = require('child_process');

const KEY = 'DHNavegador';
const NAME = 'DH Navegador';

const reg = (args) => new Promise((res) => execFile('reg', args, { windowsHide: true }, (err) => res(!err)));
const add = (key, name, value) => reg(['add', key, ...(name === null ? ['/ve'] : ['/v', name]), '/t', 'REG_SZ', '/d', value, '/f']);

function command() {
  const exe = process.execPath;
  // Rodando pelo código (sem instalar): o Electron precisa saber a pasta do app
  return app.isPackaged ? `"${exe}" "%1"` : `"${exe}" "${app.getAppPath()}" "%1"`;
}

async function register(iconPath) {
  const base = `HKCU\\Software\\Clients\\StartMenuInternet\\${KEY}`;
  const caps = `${base}\\Capabilities`;
  const cmd = command();
  const icon = `${iconPath},0`;
  const steps = [
    [base, null, NAME],
    [`${base}\\DefaultIcon`, null, icon],
    [`${base}\\shell\\open\\command`, null, cmd.replace(' "%1"', '')],
    [caps, 'ApplicationName', NAME],
    [caps, 'ApplicationDescription', 'Navegador minimalista baseado em Chromium'],
    [caps, 'ApplicationIcon', icon],
    [`${caps}\\URLAssociations`, 'http', `${KEY}URL`],
    [`${caps}\\URLAssociations`, 'https', `${KEY}URL`],
    [`${caps}\\FileAssociations`, '.htm', `${KEY}HTML`],
    [`${caps}\\FileAssociations`, '.html', `${KEY}HTML`],
    [`${caps}\\FileAssociations`, '.pdf', `${KEY}HTML`],
    [`${caps}\\StartMenu`, 'StartMenuInternet', KEY],
    ['HKCU\\Software\\RegisteredApplications', NAME, `Software\\Clients\\StartMenuInternet\\${KEY}\\Capabilities`],
  ];
  for (const cls of [`${KEY}URL`, `${KEY}HTML`]) {
    const k = `HKCU\\Software\\Classes\\${cls}`;
    steps.push([k, null, `${NAME} ${cls.endsWith('URL') ? 'URL' : 'Documento'}`], [`${k}\\DefaultIcon`, null, icon], [`${k}\\shell\\open\\command`, null, cmd]);
    if (cls.endsWith('URL')) steps.push([k, 'URL Protocol', '']);
  }
  for (const [k, n, v] of steps) if (!(await add(k, n, v))) return false;
  return true;
}

module.exports = {
  async makeDefault(iconPath) {
    const ok = await register(iconPath);
    // Windows 10/11 não deixa um app virar padrão sozinho: abre a tela certa para o usuário escolher
    await shell.openExternal(`ms-settings:defaultapps?registeredAppUser=${encodeURIComponent(NAME)}`).catch(() => shell.openExternal('ms-settings:defaultapps'));
    return ok;
  },
};
