import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Every browser that can run these pages reads woff2, and the other kind would be sent for nothing. */
const oneFont: Plugin = {
  name: 'one-font',
  enforce: 'pre',
  transform: (code, id) =>
    id.includes('@fontsource') && id.endsWith('.css')
      ? { code: code.replace(/,\s*url\([^)]*\.woff\)\s*format\('woff'\)/g, ''), map: null }
      : null,
};

/**
 * The hub serves the built page itself. In development Vite serves it and passes requests along.
 *
 * With `--mode away` this makes dist/away/app.js and app.css instead, which hold everything. The hub sends those
 * two to a device that somebody directs from. Build it second, because the ordinary build empties dist.
 */
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: mode === 'away' ? [oneFont, react()] : [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  ...(mode === 'away' && {
    build: {
      outDir: 'dist/away',
      cssCodeSplit: false,
      assetsInlineLimit: () => true,
      modulePreload: false,
      rolldownOptions: {
        input: 'src/main-away.tsx',
        output: {
          format: 'iife',
          codeSplitting: false,
          entryFileNames: 'app.js',
          assetFileNames: 'app[extname]',
        },
      },
    },
  }),
  server: {
    strictPort: true,
    fs: { allow: ['../..'] },
    proxy: { '/api': { target: process.env.HUB ?? 'http://127.0.0.1:4779', changeOrigin: true, ws: true } },
  },
}));
