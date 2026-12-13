/**
 * Ponto de entrada do renderer.
 */
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('elemento #root nao encontrado no index.html');

createRoot(container).render(<App />);
