import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// "demo"-Modus: läuft ohne Supabase mit Beispieldaten und relativen Pfaden (für Vorschauen).
export default defineConfig(({ mode }) => ({
  base: mode === 'demo' ? './' : '/',
  build: { outDir: mode === 'demo' ? 'dist-demo' : 'dist' },
  plugins: [
    react(),
    VitePWA({
      disable: mode === 'demo',
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Trick2',
        short_name: 'Trick2',
        description: 'Einsatzplanung, Monitoringpläne und Team für Aussendienst-Betriebe',
        lang: 'de-CH',
        theme_color: '#12294A',
        background_color: '#F6F9FC',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      },
      workbox: {
        navigateFallback: '/index.html',
        // Supabase-Anfragen nie aus dem Cache bedienen
        runtimeCaching: [{ urlPattern: /\.supabase\.co\//, handler: 'NetworkOnly' }]
      }
    })
  ]
}));
