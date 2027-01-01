/** The same pages in one script, for a device somewhere else. See away.ts. */
import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@qbsheet/ui/tokens.css';
import '@qbsheet/ui/components.css';
import './app.css';
import './places.css';
import './print/print.css';
import './away.css';
import { createRoot } from 'react-dom/client';
import { Answers } from './Answers';
import { Away } from './App';

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <Answers>
      <Away />
    </Answers>,
  );
}
