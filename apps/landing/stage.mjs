import { copyFile, cp, mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';

const landing = import.meta.dirname;
const output = resolve(landing, '../../dist');
const downloads = resolve(output, 'downloads');
const archive = 'understudy-chromium.zip';

// Only these files are served. Source, test fixtures, and the workspace stay outside the site.
const pages = ['index.html', 'install.html', 'privacy.html'];
const styles = ['styles.css', 'motion.css', 'interactive.css', 'fill.css', 'privacy.css'];
const directories = ['assets', 'brand', 'fonts'];

// A file removed from the site must not be served from an earlier build.
await rm(output, { recursive: true, force: true });
await mkdir(downloads, { recursive: true });
await copyFile(resolve(landing, '../extension/.output', archive), resolve(downloads, archive));
await Promise.all([
  ...[...pages, ...styles, 'main.js'].map((file) => copyFile(resolve(landing, file), resolve(output, file))),
  ...directories.map((name) => cp(resolve(landing, name), resolve(output, name), { recursive: true })),
]);
