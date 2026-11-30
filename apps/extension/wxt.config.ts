import { defineConfig } from 'wxt';

const icons = { 16: 'icon/16.png', 32: 'icon/32.png', 48: 'icon/48.png', 128: 'icon/128.png' };

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  imports: false,
  zip: { artifactTemplate: 'understudy-chromium.zip' },
  manifest: {
    name: 'Understudy',
    description: 'On-device PII and credential redactor for browser agents.',
    permissions: ['activeTab', 'tabs', 'scripting', 'storage', 'sidePanel', 'offscreen'],
    host_permissions: ['<all_urls>'],
    icons,
    action: { default_title: 'Open Understudy', default_icon: icons },
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
  },
});
