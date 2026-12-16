import { defineConfig, loadEnv, type Plugin } from 'vite';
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

// Anfrageformular für fremde Websites: trick2.com/anfrage.js (eine Zeile auf der Firmen-Website, siehe src/anfrage/widget.ts).
// Aus src/anfrage/source.ts und widget.ts nur übersetzt (TypeScript → JavaScript), nicht verkleinert: bleibt lesbar.
export function widgetScript(api: string): string {
  const ts = need('typescript') as typeof import('typescript');
  const tr = (f: string) => ts.transpileModule(readFileSync(new URL(f, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2019, module: ts.ModuleKind.ESNext }
  }).outputText
    .replace(/^import .*?;\s*$/gm, '')
    .replace(/^export \{\s*\};?\s*$/gm, '')
    .replace(/^export (?=(async )?function |const |let |class )/gm, '');
  return [
    '/* Trick2 · Anfrageformular für die eigene Website',
    ' * Einbauen: <script src="https://trick2.com/anfrage.js" data-firma="IHR-LINK-NAME"></script>',
    ' * Quelle (lesbar, nicht verkleinert): src/anfrage/source.ts und src/anfrage/widget.ts */',
    '(function () {',
    "'use strict';",
    `var __TRICK2_API__ = ${JSON.stringify(api)};`,
    tr('./src/anfrage/source.ts'),
    tr('./src/anfrage/widget.ts'),
    'autoInit();',
    '})();',
    ''
  ].join('\n');
}
function leadWidget(api: string): Plugin {
  return {
    name: 'trick2-anfrage',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.match(/\/anfrage\.js(\?|$)/)) return next();
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        res.end(widgetScript(api));
      });
    },
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'anfrage.js', source: widgetScript(api) }); }
  };
}

// "demo"-Modus: läuft ohne Supabase mit Beispieldaten und relativen Pfaden (für Vorschauen).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  // Edge Function des Anfrageformulars (ohne Supabase, also in der Demo: leer)
  const leadApi = mode !== 'demo' && env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY ? env.VITE_SUPABASE_URL.replace(/\/+$/, '') + '/functions/v1/trick2-anfrage' : '';
  return {
  base: mode === 'demo' ? './' : '/',
  build: { outDir: mode === 'demo' ? 'dist-demo' : 'dist' },
  define: { __TRICK2_API__: JSON.stringify(leadApi) },
  plugins: [
    react(),
    ocrAssets(),
    leadWidget(leadApi),
    VitePWA({
      disable: mode === 'demo',
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Trick2',
        short_name: 'Trick2',
        description: 'Einsatzplanung, Monitoringpläne und Team für jeden Betrieb',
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
        // Push-Nachrichten anzeigen und beim Antippen öffnen (public/push-sw.js, lesbar)
        importScripts: ['push-sw.js'],
        // Texterkennung (rund 10 MB) nicht vorab auf jedes Gerät laden; der Browser speichert sie beim ersten Gebrauch
        // Ebenso die Kartenbibliothek MapLibre (rund 1 MB): erst beim ersten Öffnen einer Karte
        globIgnores: ['ocr/**', 'assets/maplibre-gl-*'],
        // Supabase-Anfragen nie aus dem Cache bedienen
        runtimeCaching: [{ urlPattern: /\.supabase\.co\//, handler: 'NetworkOnly' }]
      }
    })
  ]
  };
});
