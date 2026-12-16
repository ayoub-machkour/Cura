/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** En dev, l'API est jointe via Nginx (docker compose, :8088) ; le proxy garde une seule origine (cookies SameSite=Strict). */
const API_TARGET = process.env.VITE_API_TARGET ?? 'http://localhost:8088';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      // ws : la connexion temps réel passe par /api/socket.io.
      '/api': { target: API_TARGET, ws: true, changeOrigin: false },
    },
  },
  build: {
    // Pas de source maps en production : elles livreraient tout le code source à n'importe quel visiteur.
    sourcemap: false,
    rollupOptions: {
      output: {
        /*
         * Toutes les bibliothèques dans UN fichier « vendor », mis en cache d'une version à l'autre.
         * Ne pas les répartir en plusieurs fichiers : ils s'importent mutuellement (ex. Radix ↔ React),
         * et un cycle entre fichiers exécute l'un avant l'autre → page blanche en production.
         * `pnpm build` vérifie l'absence de cycle (scripts/check-chunks.mjs).
         */
        manualChunks: (id) => (id.includes('/node_modules/') ? 'vendor' : undefined),
      },
    },
    // Le fichier vendor (React, Radix, React Query, Zod, Socket.io) dépasse 500 kB ; il est mis en cache un an.
    chunkSizeWarningLimit: 800,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['src/test/setup.ts'],
    // Les tests de bout en bout (e2e/) tournent avec Playwright, dans un vrai navigateur.
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
    restoreMocks: true,
    // Le premier chargement d'une page (import dynamique) est transformé à la volée par Vite.
    testTimeout: 15_000,
  },
});
