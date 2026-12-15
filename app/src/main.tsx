import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

// Files dropped outside a drop area are ignored instead of opening in the window.
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => e.preventDefault());

// On Android there is no Electron preload: the phone's own api (src/mobile/api.ts) takes its place.
(window.api ? Promise.resolve() : import('./mobile/api').then(() => document.documentElement.classList.add('android')))
  .then(() => createRoot(document.getElementById('root')!).render(<App />));
