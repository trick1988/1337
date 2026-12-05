import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

// Texterkennung für fotografierte Bestelllisten (Tesseract, läuft gratis im Browser): Programm, Kern und deutsche Sprachdaten
// werden unter ocr/ mit der App ausgeliefert, nicht von einem fremden Server geladen. Erst beim ersten Foto geladen, nicht vorab.
const need = createRequire(import.meta.url);
const pkg = (name: string) => dirname(need.resolve(name + '/package.json'));
const OCR_FILES: Record<string, () => string> = {
  'worker.min.js': () => join(pkg('tesseract.js'), 'dist/worker.min.js'),
  'tesseract-core-lstm.wasm.js': () => join(pkg('tesseract.js-core'), 'tesseract-core-lstm.wasm.js'),
  'tesseract-core-simd-lstm.wasm.js': () => join(pkg('tesseract.js-core'), 'tesseract-core-simd-lstm.wasm.js'),
  'tesseract-core-relaxedsimd-lstm.wasm.js': () => join(pkg('tesseract.js-core'), 'tesseract-core-relaxedsimd-lstm.wasm.js'),
  'deu.traineddata.gz': () => join(pkg('@tesseract.js-data/deu'), '4.0.0_best_int/deu.traineddata.gz'),
  'LIZENZ-tesseract.txt': () => join(pkg('tesseract.js-core'), 'LICENSE')
};
function ocrAssets(): Plugin {
  return {
    name: 'trick2-ocr',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = req.url?.match(/\/ocr\/([\w.-]+)$/);
        const f = m && OCR_FILES[m[1]]?.();
        if (!f || !existsSync(f)) return next();
        res.setHeader('Content-Type', f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
        res.end(readFileSync(f));
      });
    },
    generateBundle() {
      for (const [name, file] of Object.entries(OCR_FILES)) this.emitFile({ type: 'asset', fileName: 'ocr/' + name, source: readFileSync(file()) });
    }
  };
}

// "demo"-Modus: läuft ohne Supabase mit Beispieldaten und relativen Pfaden (für Vorschauen).
export default defineConfig(({ mode }) => ({
  base: mode === 'demo' ? './' : '/',
  build: { outDir: mode === 'demo' ? 'dist-demo' : 'dist' },
  plugins: [
    react(),
    ocrAssets(),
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
        // Texterkennung (rund 10 MB) nicht vorab auf jedes Gerät laden; der Browser speichert sie beim ersten Gebrauch
        globIgnores: ['ocr/**'],
        // Supabase-Anfragen nie aus dem Cache bedienen
        runtimeCaching: [{ urlPattern: /\.supabase\.co\//, handler: 'NetworkOnly' }]
      }
    })
  ]
}));
