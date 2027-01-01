import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@qbsheet/ui/tokens.css';
import '@qbsheet/ui/components.css';
import './app.css';
import './places.css';
import './print/print.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Answers } from './Answers';

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <Answers>
      <App />
    </Answers>,
  );
}
