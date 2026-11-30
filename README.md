# Understudy

A Chrome extension that lets a browser agent work on pages with private data without seeing that data.

Understudy finds Aadhaar, PAN, card, UPI, IFSC, phone and email values, passwords and API keys on the device, and replaces each with a token before the agent's model sees the page. The agent types `[[AADHAAR_1]]`; the extension writes the real number, and only on the site it came from.

## Status

The DOM path works end to end: detection, tokens, origin-bound rehydration, a built-in demo agent, and a side panel that shows the exact bytes sent to the model. The screenshot path (OCR, faces), benchmark, MCP bridge and landing page are not built yet.

## Try it

Needs Node 22 or newer, pnpm 10 and Chrome or Edge.

```bash
pnpm install
pnpm build
```

Then open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and pick `apps/extension/.output/chrome-mv3`. Click the toolbar icon to open the panel.

In **Settings**, choose a model and add your key, or use Ollama to keep everything on this computer. Ollama must accept requests from extensions: start it with `OLLAMA_ORIGINS=chrome-extension://*`.

## How it works

1. The content script reads the page, including shadow roots and same-origin frames, and marks fields and numbers. Aadhaar is checked with Verhoeff, cards with Luhn, PAN by structure, so a random 12-digit order number is left alone.
2. The background worker replaces every value with a token. It then searches the result again, and removes any echo of a value it already knows, such as a password mirrored as text. If anything survives, the agent gets nothing.
3. The agent plans with tokens only. Each request to the model is checked once more, recorded byte for byte, then sent.
4. When the agent types a token, the worker releases the value only to the tab performing that action, and only if that page's origin is the one the value came from or one you allowed. A password also needs your click.

## Limits

- Names and street addresses in page text are not detected yet.
- Text in images, canvas, PDFs and cross-origin frames is not read, so the agent does not receive it at all.
- Origin binding stops a value from reaching another site. It does not stop a hostile script on the same site.

## Development

See [AGENTS.md](AGENTS.md).
