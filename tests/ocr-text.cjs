// Hilfsprogramm: Text eines Fotos mit derselben Texterkennung wie in der App (Tesseract, Deutsch, ein Textblock Zeile für Zeile).
// Damit entstehen die Vorlagen tests/fixtures/ocr-*.txt für tests/importer.test.mjs.
// Start: npm run build:demo && node tests/ocr-text.cjs <bild.jpg> [weitere Bilder]
const { createWorker } = require('tesseract.js');
const path = require('path'), os = require('os');
(async () => {
  const w = await createWorker('deu', 1, { langPath: path.join(__dirname, '..', 'dist-demo', 'ocr'), gzip: true, cachePath: os.tmpdir() });
  await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
  for (const f of process.argv.slice(2)) { const r = await w.recognize(f); console.log((process.argv.length > 3 ? '=== ' + path.basename(f) + '\n' : '') + r.data.text); }
  await w.terminate();
})().catch((e) => { console.error(e); process.exit(1); });
