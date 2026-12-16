// Installable app: a service worker that keeps the built editor cached (so the
// Dock icon works even when the local server isn't running) and the browser's
// install prompt.

import { setState, toast } from './store/store';

interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPrompt | null = null;

export function initPwa() {
  // The Mac app (Electron) loads the editor from its own files, so it needs no
  // service worker and no install prompt.
  if (isDesktopApp()) return;
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((e) => console.warn('service worker', e));
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPrompt;
    setState({ installable: true });
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    setState({ installable: false });
    toast('Installed — it now has its own icon in the Dock and Launchpad', 'ok');
  });
}

export async function installApp() {
  if (!deferred) return;
  await deferred.prompt();
  await deferred.userChoice.catch(() => null);
  deferred = null;
  setState({ installable: false });
}

export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches ?? false;

/** True inside the Mac app (Electron wrapper in electron/main.cjs). */
export const isDesktopApp = () => /\bElectron\//.test(navigator.userAgent);
