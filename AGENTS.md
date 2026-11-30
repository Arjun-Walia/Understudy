# Working on Understudy

Understudy is a Manifest V3 extension between a browser agent and the page. It replaces PII and credentials with tokens such as `[[AADHAAR_1]]` before anything reaches the agent, and writes the real value back only on the origin it came from.

The plan, decisions, status and session log are kept in the owner's Obsidian vault, in the `Understudy` folder. Read `HANDOFF.md` there first, and add to `SESSION_LOG.md` after every finished task. Do not commit the plan to this public repository.

## Commands

```bash
pnpm install
pnpm typecheck
pnpm test                 # unit tests, all packages
pnpm build                # apps/extension/.output/chrome-mv3
pnpm e2e                  # Playwright; needs a fresh build first
pnpm e2e --grep dom       # one area: smoke, dom, agent
pnpm check                # all of the above, in order
node apps/landing/build.mjs   # after any change in apps/landing/src or packages/core
```

`pnpm e2e` loads the built extension, so always build before running it.

## Where things live

| Path | Responsibility |
|---|---|
| `packages/core` | Pure TypeScript: validators, `detectText`, `TokenVault`, message schemas. No browser APIs. |
| `packages/agent` | Model clients and the observe, plan, act loop. No browser APIs, no network. |
| `apps/extension/src/router.ts` | The worker's brain: who may ask for what, vault, ledger, egress. Tested without a browser. |
| `apps/extension/src/egress.ts` | Record of every byte sent, and the last check before sending. |
| `apps/extension/src/dom/` | Content-script side: walk, scan, snapshot, act, watch, overlay. Tested by Playwright. |
| `apps/extension/entrypoints/` | Thin glue to Chrome APIs, and the side panel. |
| `apps/extension/src/dom/overlay*.ts` | What a person sees on the page: boxes, entered, refused. Decoration: it may never change a result. |
| `apps/landing/` | Public page. `src/` is bundled with the real detector and vault into `main.js` (generated, committed). Plain files, opens from disk. |
| `fixtures/`, `e2e/` | Synthetic pages and their Playwright specs. |
| `packages/core/src/checks` | Blind checks on cards and the leak budget. `LEAK_LIMIT` is the promise made in the README. |
| `packages/core/src/fill` | What a model may say about a form, the lock on boxes, list matching. `packages/agent/src/fill.ts` holds the prompt that passed a live test: test again before changing it. |
| `packages/vision` | Reads a card in the side panel. Its files must all be local: the library has a CDN fallback. |
| `packages/bench` | Empty until Task 12. |

## Rules that are not negotiable

1. **No page content leaves the device except the sanitized payload.** Every model request goes through `llm_fetch` in the router. Do not call `fetch` anywhere else.
2. **Fail closed.** On any error the agent receives nothing. Never fall back to unsanitized text, an empty vault, or a retry that skips a check.
3. **The sender's origin comes from the browser** (`sender.origin`), never from the message.
4. **Values stay in the worker.** Ledger events, errors and logs hold kinds, tokens and origins only. The content script may receive a value only while it is executing the action that types it.
5. **Every cross-context message is parsed with `parseMsg`.** Replies too (`parseMsgResult`).
6. **Synthetic data only.** Use documented test numbers. Build API-key fixtures at runtime so scanners do not flag them.
7. **No text or pixel of an image leaves the panel.** Only the fields the user confirmed, to the worker, and tokens from there.
8. **Never replace a value on a site that does not hold it**, and never compare a secret with a value a page chose. Either one answers a guess.
9. **Fill sends labels and tokens only, once.** The answer is pairs, never text. The lock is enforced by the worker, and an absent answer counts as no.
10. **No remote code.** CSP is `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'`.
11. **Tests first.** Watch the test fail for the right reason, then implement. For a security check, also break the check once and confirm that a test notices.

## Interface rules

- Every animation is inside `@media (prefers-reduced-motion: no-preference)`. Without it, every state is already final.
- The interactive parts of the landing page run the code the extension ships. Never fake a result and never type a figure by hand.
- A control that is meant to be pressed does not move by itself.

## Style

Files under 400 lines, one responsibility each. New objects instead of mutation. Schemas (Zod, imported from `@understudy/core`) at every boundary. Comments explain why, not what. Commit messages follow `type(scope): summary`.
