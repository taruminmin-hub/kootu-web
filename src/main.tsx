import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// スタンプ用の明朝体（太字）。CDN は使わず、アプリに同梱したものを読み込む
import '@fontsource/noto-serif-jp/700.css';
import './index.css';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
