import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  imports: false,
  manifest: {
    name: 'Understudy',
    description: 'On-device PII and credential redactor for browser agents.',
    permissions: ['activeTab', 'tabs', 'scripting', 'storage', 'sidePanel', 'offscreen'],
    host_permissions: ['<all_urls>'],
    action: { default_title: 'Open Understudy' },
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
  },
  vite: () => ({ plugins: [tailwindcss()] }),
});
