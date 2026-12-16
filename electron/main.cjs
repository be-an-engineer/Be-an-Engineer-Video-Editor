// Be an Engineer Video Editor as a Mac app.
//
// Electron runs the same built editor (dist/) in its own Chromium window, so
// WebCodecs, WebGPU, File System Access and the GPU chroma key behave exactly as
// in desktop Chrome. The files are served on a private app://editor origin
// instead of a local web server: nothing listens on a port, and projects live in
// the app's own storage (~/Library/Application Support/Be an Engineer Video Editor).

const { app, BrowserWindow, protocol, net, shell, session, Menu } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ORIGIN = 'app://editor';
const DIST = path.join(__dirname, '..', 'dist');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true },
  },
]);

function serveDist() {
  protocol.handle('app', (req) => {
    const { host, pathname } = new URL(req.url);
    if (host !== 'editor') return new Response('not found', { status: 404 });
    let rel = decodeURIComponent(pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.normalize(path.join(DIST, rel));
    // Never serve anything outside dist/.
    if (!file.startsWith(DIST + path.sep)) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1100,
    minHeight: 700,
    title: 'Be an Engineer Video Editor',
    backgroundColor: '#07090d',
    show: false,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win.show());

  // Links to other sites open in the normal browser, not inside the editor.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(ORIGIN)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(ORIGIN)) {
      e.preventDefault();
      void shell.openExternal(url);
    }
  });

  void win.loadURL(`${ORIGIN}/`);
  return win;
}

app.setName('Be an Engineer Video Editor');

app.whenReady().then(() => {
  serveDist();
  // Microphone for voiceover; nothing else is granted.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => {
    done(['media', 'clipboard-sanitized-write', 'fileSystem'].includes(permission));
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
  ]));
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
