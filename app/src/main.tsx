import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

// Files dropped outside a drop area are ignored instead of opening in the window.
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => e.preventDefault());

createRoot(document.getElementById('root')!).render(<App />);
