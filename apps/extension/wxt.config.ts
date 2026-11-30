import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { defineConfig } from 'wxt';

/** The card reader's own files. They ship inside the extension, so reading works offline and runs no remote code. */
const fromVision = createRequire(resolve(import.meta.dirname, '../../packages/vision/package.json'));
const READER_FILES = [
  [resolve(dirname(fromVision.resolve('tesseract.js/package.json')), 'dist/worker.min.js'), 'ocr/worker.min.js'],
  [fromVision.resolve('tesseract.js-core/tesseract-core-simd-lstm.wasm.js'), 'ocr/core.wasm.js'],
  [fromVision.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'), 'ocr/eng.traineddata.gz'],
  [resolve(dirname(fromVision.resolve('tesseract.js/package.json')), 'LICENSE.md'), 'ocr/LICENSE-tesseract.js.txt'],
  [fromVision.resolve('tesseract.js-core/LICENSE'), 'ocr/LICENSE-tesseract.js-core.txt'],
] as const;

const icons = { 16: 'icon/16.png', 32: 'icon/32.png', 48: 'icon/48.png', 128: 'icon/128.png' };

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  imports: false,
  hooks: {
    'build:publicAssets': (_wxt, files) => {
      for (const [absoluteSrc, relativeDest] of READER_FILES) files.push({ absoluteSrc, relativeDest });
    },
  },
  zip: { artifactTemplate: 'understudy-chromium.zip' },
  manifest: {
    name: 'Understudy',
    description: 'On-device PII and credential redactor for browser agents.',
    permissions: ['activeTab', 'tabs', 'scripting', 'storage', 'sidePanel'],
    host_permissions: ['<all_urls>'],
    icons,
    action: { default_title: 'Open Understudy', default_icon: icons },
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
  },
});
