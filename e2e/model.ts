import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { closeServer, listen } from './server';

export type Call = { name: string; arguments: Record<string, unknown> };
export type Script = (body: string, turn: number) => Call[];

/** A stand-in for Ollama on loopback. Everything it receives really left the extension. */
export class FakeModel {
  readonly received: string[] = [];
  #server: Server | undefined;

  async start(script: Script): Promise<string> {
    this.#server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        this.received.push(body);
        const tool_calls = script(body, this.received.length).map((call) => ({ function: call }));
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ message: { role: 'assistant', content: '', tool_calls }, done_reason: 'stop' }));
      });
    });
    await listen(this.#server);
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    if (this.#server) await closeServer(this.#server);
  }
}
