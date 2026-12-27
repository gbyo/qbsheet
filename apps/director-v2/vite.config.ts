import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** The hub serves the built page itself. In development Vite serves it and passes requests along. */
export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  server: {
    strictPort: true,
    fs: { allow: ['../..'] },
    proxy: { '/api': { target: process.env.HUB ?? 'http://127.0.0.1:4779', changeOrigin: true, ws: true } },
  },
});
