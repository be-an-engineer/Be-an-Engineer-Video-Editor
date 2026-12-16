import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './agent/api';
import { boot } from './store/media';
import { initPwa } from './pwa';
import { App } from './ui/App';

function unsupported(): string | null {
  if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') return 'This editor needs WebCodecs: open it in desktop Chrome or Edge.';
  return null;
}

const root = createRoot(document.getElementById('root')!);
const problem = unsupported();
if (problem) {
  root.render(
    <div style={{ padding: 40, fontFamily: 'Inter, sans-serif', color: '#e6e8ee', background: '#0b0f17', minHeight: '100%' }}>
      <h1 style={{ fontSize: 20 }}>Be an Engineer Video Editor</h1>
      <p>{problem}</p>
    </div>,
  );
} else {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  void boot().then(() => import('./agent/bridge').then((m) => m.autoConnectBridge()));
  initPwa();
}
