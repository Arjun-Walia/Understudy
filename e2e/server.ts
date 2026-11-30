import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';

const PAGES = resolve(import.meta.dirname, '../fixtures/pages');

export interface FixtureServer {
  origin: string;
  close(): Promise<void>;
}

/** Serves fixtures/pages on a random loopback port. "/x.js" is bundled from "x.tsx". */
export async function serveFixtures(host = '127.0.0.1', port = 0): Promise<FixtureServer> {
  const server = createServer((req, res) => {
    const name = new URL(req.url ?? '/', 'http://x').pathname.slice(1);
    respond(name).then(
      ({ type, body }) => res.writeHead(200, { 'content-type': type }).end(body),
      () => res.writeHead(404).end(),
    );
  });
  await listen(server, host, port);
  return {
    origin: `http://${host}:${(server.address() as AddressInfo).port}`,
    close: () => closeServer(server),
  };
}

async function respond(name: string): Promise<{ type: string; body: string | Uint8Array }> {
  if (!/^[a-z-]+\.(html|js)$/.test(name)) throw new Error('not found');
  if (name.endsWith('.html')) return { type: 'text/html; charset=utf-8', body: await readFile(join(PAGES, name)) };
  const result = await build({
    entryPoints: [join(PAGES, name.replace(/js$/, 'tsx'))],
    bundle: true,
    write: false,
    format: 'esm',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  return { type: 'text/javascript; charset=utf-8', body: result.outputFiles[0]!.contents };
}

export function listen(server: Server, host = '127.0.0.1', port = 0): Promise<void> {
  return new Promise((done) => server.listen(port, host, done));
}

export function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((done) => server.close(() => done()));
}
