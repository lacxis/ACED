import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/global.css';
import './ui/tokens.css';
import './styles/bridge.css';
import { listenForInstall } from './features/auth/install';

listenForInstall();

createRoot(document.getElementById('root')!).render(
  <StrictMode><App /></StrictMode>,
);
