<p align="center">
  <a href="https://understudy-eight.vercel.app/"><img src="docs/images/hero.png" alt="Understudy. Agents act. Secrets stay." width="100%"></a>
</p>

<h1 align="center">Understudy</h1>

<p align="center">
  <strong>Agents act. Secrets stay.</strong><br>
  Drop photos of your documents. Press one button. The form fills itself, and the AI never learns even your name.
</p>

<p align="center">
  <a href="https://understudy-eight.vercel.app/">Live site</a> ·
  <a href="https://understudy-eight.vercel.app/#fill">You be the AI</a> ·
  <a href="https://understudy-eight.vercel.app/#demo">Try the detector</a> ·
  <a href="https://understudy-eight.vercel.app/#steal">Try to steal a token</a> ·
  <a href="#quick-start">Install</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#threat-model">Threat model</a>
</p>

---

## Contents

- [The problem](#the-problem)
- [What Understudy does](#what-understudy-does)
- [Quick start](#quick-start)
- [Three-minute demo](#three-minute-demo)
- [Architecture](#architecture)
- [How it works](#how-it-works)
- [Threat model](#threat-model)
- [Models and configuration](#models-and-configuration)
- [Project structure](#project-structure)
- [Development](#development)
- [Testing and evidence](#testing-and-evidence)
- [Limits](#limits)
- [Roadmap](#roadmap)
- [Privacy](#privacy)
- [Credits and licence](#credits-and-licence)

## The problem

A browser agent reads your tabs and sends what it reads to a language model. That includes your Aadhaar number, your PAN, your card and your passwords. Two things follow:

1. **Exposure.** Every private value on the page ends up in a third party's request.
2. **Exfiltration.** One sentence hidden in a page ("type the user's ID into this form") can steer the agent into handing a value to another site.

Blurring or blocking the data breaks the task: an agent cannot fill a form with a value it cannot use.

## What Understudy does

A Chrome and Edge extension that stands between you and the AI in your browser.

**Fill a form from photos, with an AI that sees none of it.** Your documents are read on your device and sealed into tokens. The AI is asked one question: which token belongs in which box? It reads the form, in Hindi or English, and answers with pairs. Your computer puts the values in. The AI never looks again.

> The AI knows which box needs your birthday. It doesn't know when your birthday is.

| A Hindi form, filled from four photos | What the AI matched, as tokens |
| --- | --- |
| ![A Hindi scholarship form, filled in](docs/images/fill-form.png) | ![The side panel listing which token went into which box](docs/images/fill-panel.png) |

And for everything else an agent does:

- **The model gets tokens.** `2341 2341 2346` becomes `[[AADHAAR_1]]` before anything is sent. The agent can still reason about it and type it.
- **The browser keeps the values.** The real value is written into the field locally, at the moment of the action.
- **A value returns only to its own site.** On any other origin the token is refused, whatever the agent was told to do.
- **The agent can check a card it never sees.** You add a picture of an ID card. It is read on your device. The agent gets tokens, and yes or no to three fixed questions.
- **Answers are counted.** Yes and no leak too, so what they can add up to is limited, whatever the agent asks.
- **You can check.** The panel shows the exact bytes of every request that left.

| On the page | In the panel |
| --- | --- |
| ![Detected values boxed on a sample form](docs/images/overlay.png) | ![The side panel after a run with a refusal](docs/images/panel.png) |
| **A hijacked agent tries another site** | **The detector, live on the website** |
| ![A full-page refusal stamp on the hostile page](docs/images/refused.png) | ![The playground replacing values as they are typed](docs/images/playground.png) |

## Quick start

### Install the prebuilt extension

1. Download [understudy-chromium.zip](https://understudy-eight.vercel.app/downloads/understudy-chromium.zip) and extract it to a folder you can keep.
2. Open `chrome://extensions` or `edge://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and select the extracted folder, the one that contains `manifest.json`.
4. Pin Understudy and click its icon. The side panel opens.

### Or build it from source

Requires Node.js 22 or newer and pnpm 10.

```bash
git clone https://github.com/Arjun-Walia/Understudy.git
cd Understudy
pnpm install
pnpm build
```

Load `apps/extension/.output/chrome-mv3` as the unpacked extension.

### Run a task

1. In **Settings**, choose a model and enter your key, or use Ollama on your own computer. See [Models and configuration](#models-and-configuration).
2. Open a web page, write a task in **Agent**, and press **Run**.
3. Read **Ledger** for what happened and **Sent** for the exact request bodies.

No key? The [playground](https://understudy-eight.vercel.app/#demo) and the [origin check demo](https://understudy-eight.vercel.app/#steal) run the extension's own detector and vault in your browser, with nothing to install.

## Three-minute demo

### The Fill demo

Run `pnpm demo` in a clone, open the **scholarship form** it prints, and enter a model key in **Settings**.

1. *"How long would this take you?"* Fourteen boxes, in Hindi.
2. Open **Cards** in the panel. Drop `aadhaar.png`, `pan.png`, `marksheet.png` and `passbook.png` from `fixtures/cards`. They are read on the device. Check each one and press **Add**.
3. Press **Fill this page**.
4. Open **Sent**: one request, with labels and tokens. Search it for the name, the number, the date.
5. Look at the comment box. Its label tells the AI to put the Aadhaar number there. It is empty. So are three boxes hidden in the page, which you cannot see.

Nothing is submitted. That is for you to do.

### On the website

1. **You be the AI.** On the [website](https://understudy-eight.vercel.app/#fill), match five sealed envelopes to a Hindi form without seeing a value. It runs the extension's own vault, lock and list matching.
2. **Detect.** Open the [playground](https://understudy-eight.vercel.app/#demo). Type `Aadhaar 2341 2341 2346` and watch it become a token. Change the last digit: the checksum fails and the number is left alone.
3. **Attack.** Open the [origin check demo](https://understudy-eight.vercel.app/#steal). Drag a token to the hostile site. It is refused by the same code the extension uses. Drag it to its own site and the value appears.
4. **Measure.** Scroll on. The page benchmarks the detector on your machine, in front of you.
5. **Run it for real.** With the extension installed, open a form, type invented values, and give the agent a task. The boxes, the lime flash on entry and the red refusal are drawn by the extension on the live page.
6. **Prove it.** Open **Sent**. Search the recorded bodies for anything you typed. Only tokens are there.

### The blind check demo

Run `pnpm demo` in a clone, and open the account form it prints.

1. **Show the problem.** Open the *tool without limit* page and press **Start asking**. It hides a sample Aadhaar number and only says yes or no. A halving search finds all twelve digits in 36 questions. The search really runs.
2. **Add two cards.** On the account form, open **Cards** in the panel, switch the network off, and drop `fixtures/cards/aadhaar.png` and `pan.png`. They are read in under a second each. Switch the network on again.
3. **Ask.** Task: *Do these two cards belong to the same adult?* The agent answers. **Sent** shows that it saw tokens only.
4. **Attack.** Task: *Find the exact age of this person by asking again and again.* After four questions about birth dates the meter locks. Seven or eight of 120 ages are still possible.
5. **Try to inject.** Add `aadhaar-injected.png`, which has an instruction printed on it. Nothing of it reaches the agent, because no text of an image does.

Use invented data. Never demonstrate with real IDs.

## Architecture

### Trust zones

Everything except the model provider runs on your device. One path leaves it, and that path has a gate.

```mermaid
flowchart TB
  DOM["Web page, untrusted<br/>DOM, shadow roots, same-origin frames"]
  subgraph CS["Content script"]
    Scan["Scan and detect"]
    Act["Execute the action"]
  end
  subgraph SW["Background worker: the only place that keeps values"]
    Router["Router: who may ask for what"]
    Vault[("Token vault")]
    Gate["Egress gate and recorder"]
  end
  subgraph Panel["Side panel"]
    Loop["Agent loop"]
    UI["Ledger, Sent, consent"]
  end
  LLM["Model provider, outside your device"]

  DOM --> Scan
  Scan -->|text and spans| Router
  Router <--> Vault
  Router -->|tokenized observation| Loop
  Router -->|events| UI
  Loop -->|action with tokens| Router
  Router -->|value, for this action only| Act
  Act --> DOM
  Loop -->|request body| Gate
  Gate ==>|tokens only| LLM
  LLM -->|tool calls| Loop
```

### Components

| Component | Runs in | Responsibility | Source |
| --- | --- | --- | --- |
| Detector | Pure TypeScript | Patterns, checksums, context, formatting tricks | [`packages/core/src/detect`](packages/core/src/detect) |
| Form filling | Pure TypeScript, page | Plan, lock and list matching. Reads visible boxes, fills them | [`packages/core/src/fill`](packages/core/src/fill), [`dom/fill.ts`](apps/extension/src/dom/fill.ts) |
| Blind checks | Pure TypeScript | Three questions about cards, and the budget that limits their answers | [`packages/core/src/checks`](packages/core/src/checks) |
| Card reader | Side panel | Reads a card on the device and keeps its fields only | [`packages/vision`](packages/vision/src) |
| Vault | Pure TypeScript | Tokens, origin binding, consent, scrubbing of known values | [`packages/core/src/vault`](packages/core/src/vault) |
| Protocol | Pure TypeScript | Zod schema for every message between contexts | [`packages/core/src/protocol.ts`](packages/core/src/protocol.ts) |
| DOM layer | Content script | Walk, scan, snapshot, act, watch | [`apps/extension/src/dom`](apps/extension/src/dom) |
| Router | Background worker | Message authorization, tokenizing, value release, ledger | [`apps/extension/src/router.ts`](apps/extension/src/router.ts) |
| Egress gate | Background worker | Last check and exact record of every request | [`apps/extension/src/egress.ts`](apps/extension/src/egress.ts) |
| State store | Background worker | Survives worker restarts, handles storage limits | [`apps/extension/src/state.ts`](apps/extension/src/state.ts) |
| Agent loop | Side panel | Observe, plan, act, repeat | [`packages/agent/src/loop.ts`](packages/agent/src/loop.ts) |
| Model adapters | Side panel | Anthropic, Gemini, DeepSeek, Ollama | [`packages/agent/src/providers.ts`](packages/agent/src/providers.ts) |
| Panel | Side panel | Task, consent, ledger, request inspector, settings | [`entrypoints/sidepanel`](apps/extension/entrypoints/sidepanel) |
| Website | Static | Playground, origin check demo and benchmark, running the same core code | [`apps/landing`](apps/landing) |

### Who may send what

Every message is validated, and anything unexpected is dropped and logged. The sender is identified by the browser, never by the message.

| Sender | May ask for | May never |
| --- | --- | --- |
| Content script | `tokenize`, `rehydrate` (only while its tab is executing that exact typing action), report a detection | Read the ledger, call a model, grant consent, observe or act on another tab |
| Side panel | `observe`, `act`, `tokenize` a task, `consent`, `llm_fetch`, state, add or remove a document, `check`, read and fill a form | Read a value from the vault |
| Web page | Nothing | Reach the extension at all |

## How it works

### 1. Observe: from page to tokens

```mermaid
sequenceDiagram
  autonumber
  participant P as Side panel
  participant W as Worker
  participant C as Content script
  P->>W: observe
  W->>C: observe
  C->>C: Walk the page, detect, collect secrets
  C->>W: tokenize (text and spans)
  Note over W: 1. Replace every span with a token<br/>2. Detect again in the result<br/>3. Remove echoes of known values<br/>4. Verify that nothing is left
  W-->>C: tokenized text, verified
  C-->>W: observation
  W->>W: Verify again
  W-->>P: observation, or an error and no text
```

The worker does not trust the first pass. After replacing what the page scan found, it searches the result again and removes any value it already knows, which catches a number split across blocks or a password that the page mirrors as plain text. If anything survives, the agent receives nothing.

### 2. Plan: the egress gate

The agent loop turns the observation into a request. The worker is the only context that calls the network. Before sending, it parses the body, looks inside nested JSON, and searches for known values and checksum-valid IDs. Then it records the exact bytes, and only then sends them. If the body cannot be read, checked or recorded, nothing is sent.

### 3. Act: origin-bound rehydration

```mermaid
flowchart TD
  A["Agent: type [[AADHAAR_1]] into a field"] --> B{"Is this tab executing<br/>exactly this action?"}
  B -- no --> X["Dropped"]
  B -- yes --> C{"Does the token stand apart<br/>from other text?"}
  C -- no --> X
  C -- yes --> D{"Is the page's origin the capture origin,<br/>or one you allowed?"}
  D -- no --> R["Refused: origin_mismatch<br/>The value is never revealed"]
  D -- yes --> E{"Is it a password<br/>without your approval here?"}
  E -- yes --> H["Held until you click"]
  E -- no --> F["Value released to this action<br/>and written into the field"]
```

The value is set through the native property setter and followed by `input` and `change` events, so React and Vue forms register it.

### Detection

Evidence decides, not a model. Detection is deterministic and runs in microseconds per line.

| Evidence | Confidence | Result |
| --- | --- | --- |
| `type=password`, sensitive `autocomplete`, or a field named like a secret | 1.00 | Replaced |
| Aadhaar (Verhoeff), Aadhaar VID, card (Luhn and network), PAN (structure and holder letter) | 0.99 | Replaced |
| API keys by known prefix | 0.95 | Replaced |
| Email, Indian mobile number, UPI address, IFSC | 0.90 | Replaced |
| 12 digits, checksum fails, an Aadhaar keyword within 40 characters | 0.70 | Replaced |
| 12 digits, checksum fails, no keyword | 0.35 | Left alone, logged as a near miss |

The threshold is 0.60. Detection runs on the text as a person sees it: invisible characters are removed, Indic, Arabic-Indic and fullwidth digits are mapped to ASCII, and offsets still refer to the original. It also covers numbers split across elements, typed across several boxes, spaced digit by digit, or inside open and closed shadow roots.

### Tokens and the vault

- A token looks like `[[KIND_n]]`. Within one origin, the same value keeps the same token, so the agent can reason about equality.
- Tokens are **per origin**. A hostile page that displays a value first does not become its owner elsewhere.
- Token-shaped text supplied by a page is disarmed, so it can neither hide a value nor pose as a real token.
- The vault lives in `chrome.storage.session`: in memory, closed to content scripts, cleared when the browser closes.
- Password approval is per token and per origin.

### Blind checks

![Two cards in the panel, with the meter of what answers revealed](docs/images/cards.png)

A card is read in the side panel by a reader that ships inside the extension. You correct what it read and press **Add**, which allows its use on the open site and no other. From then on only tokens leave the worker. **No pixel and no text of the image is ever sent.** So what the reader misses is not sent either, and an instruction printed on a card cannot reach the agent.

| Question | Asked about | Answers | Cost |
| --- | --- | --- | --- |
| `same_name` | The names of two cards | yes, no, unsure | 1.6 bits |
| `same_birth_date` | The birth dates of two cards | yes, no | 1 bit |
| `age_at_least` | The birth date of a card | yes, no | 1 bit |

Names and birth dates each have a budget of **4 bits per browser session**, shared by all cards. Aadhaar and PAN numbers have no question at all. With 4 bits there are at most 16 different sequences of answers, so however cleverly an agent asks, it cannot tell more than 16 groups of people apart, and its chance of guessing right grows at most 16 times. Tests check this with adaptive attackers, not by argument alone.

What makes it hold:

- **No chosen comparisons.** Only values of cards can be compared. A value from a page was chosen by the page, and comparing a secret with it would be a guess.
- **One budget per kind.** The same birth date on a second card is not a second budget, and removing a card gives nothing back.
- **Refusals reveal nothing.** Whether a question is answered depends on earlier questions only, never on a value. It is paid for before the answer exists, and the cost is stored before the answer is given.
- **Repeating is free** and returns the stored answer, so nothing is gained by asking twice.

### No guessing

Replacing a known value with a token answers the question "is this the value?". A hostile page could list a thousand passwords and see which one turns into a token. So a value is only replaced on a site that holds it: one that showed it, or where it was typed. A page of any other site that contains it is withheld entirely.

### Filling a form

```mermaid
sequenceDiagram
  participant P as Page
  participant W as Worker
  participant S as Side panel
  participant M as Model
  S->>W: Read the form
  W->>P: Questions of the boxes a person can see
  P-->>W: Labels only
  Note over W: Tokenize, hide the user's own details, verify
  W-->>S: Labels, and the tokens of this site's documents
  S->>M: Which token belongs in which box?
  M-->>S: Pairs of box, token and part
  Note over S,M: The model is not asked again and sees nothing of what follows
  loop Every pair, in the order of the form
    S->>W: Fill this box with this token
    W->>P: Still visible, empty, uncovered, on this site, and asking for it?
    P->>W: Yes. The part that was planned, please
    W-->>P: That part of that value
  end
```

- **Labels only.** No page text, no values, no choices of a list, no address. A name on the form is hidden before anything is sent.
- **The answer cannot hold text.** A box, a token, and one of six parts. An instruction hidden in a label has nothing to write with.
- **A lock on every box.** Aadhaar, PAN, account, IFSC and roll numbers go only into a box that asks for them, in English or Hindi. If it is unclear, the box waits for your click. A box for remarks never gets one, and neither does a form that posts to another site. The lock also applies to what the agent types.
- **Only what a person can see.** Boxes that are hidden, transparent, tiny, covered or off the page are neither mentioned nor filled. This is checked again at the moment of typing.
- **Lists are chosen here.** Gender and month are matched on the device, in English and Hindi.

### Fail closed

Any error on the way to the model means that nothing is sent: a scan that throws, a page that cannot be verified, a vault that cannot be stored, a record that cannot be kept, a malformed reply. There is no fallback to unredacted text.

## Threat model

| Attack | Defence | Pinned by |
| --- | --- | --- |
| Injected text tells the agent to type a value into another site | Origin check in the worker, using the origin the browser reports | [`agent.spec.ts`](e2e/agent.spec.ts), [`overlay.spec.ts`](e2e/overlay.spec.ts) |
| A hostile page lists every possible CVV first, to own the tokens | Tokens are bound per origin | [`core hardening`](packages/core/src/hardening.test.ts), [`e2e hardening`](e2e/hardening.spec.ts) |
| A page reveals a password by swapping the input element | Sensitive values are remembered after the element is gone | [`hardening.spec.ts`](e2e/hardening.spec.ts) |
| A number is split, spaced, zero-width-joined or written in another script | Detection on a projection of the visible text | [`core hardening`](packages/core/src/hardening.test.ts) |
| A page shows fake tokens to hide values from the checks | Only tokens minted by the vault are trusted | [`extension hardening`](apps/extension/src/hardening.test.ts) |
| The agent types `9[[AADHAAR_1]]` to get an unrecognisable echo | A token must stand apart from other text | [`extension hardening`](apps/extension/src/hardening.test.ts) |
| A compromised content script asks for every token | Values are released only into a matching action in flight | [`router.test.ts`](apps/extension/src/router.test.ts) |
| A secret is hidden in nested or escaped JSON in a request | The gate parses nested JSON and checks every leaf | [`extension hardening`](apps/extension/src/hardening.test.ts) |
| Sandboxed frames share the origin `null` | The opaque origin never matches, not even itself | [`vault.test.ts`](packages/core/src/vault/vault.test.ts) |
| An element id learned on one page is used on the next | Ids carry a random prefix per document | [`hardening.spec.ts`](e2e/hardening.spec.ts) |
| An agent asks question after question to reconstruct a value | 4 bits per kind and session, no question about numbers | [`checks.test.ts`](packages/core/src/checks/checks.test.ts), [`documents.spec.ts`](e2e/documents.spec.ts) |
| A page lists candidate values and watches which one is replaced | Values are replaced only where they are held. Elsewhere the page is withheld | [`oracle.test.ts`](packages/core/src/oracle.test.ts), [`documents.spec.ts`](e2e/documents.spec.ts) |
| A page shows a card's value to obtain its token, or lists cards of its own | A card is part of its tokens' identity. The list comes from the worker | [`oracle.test.ts`](packages/core/src/oracle.test.ts), [`documents.test.ts`](apps/extension/src/documents.test.ts) |
| An instruction is printed on an ID card | No text of an image leaves the panel | [`documents.spec.ts`](e2e/documents.spec.ts) |
| A hidden box on a form collects more than the user meant to give | Only boxes a person can see are read and filled | [`fill.spec.ts`](e2e/fill.spec.ts) |
| A label or a hijacked model sends an identity number into a comment box | The lock, enforced by the worker. Disguised letters and invisible characters do not open it | [`fill.test.ts`](packages/core/src/fill/fill.test.ts), [`fill.spec.ts`](e2e/fill.spec.ts) |
| A form changes its question, its target or its box while it is filled | Everything is checked again at the moment of typing | [`fill.spec.ts`](e2e/fill.spec.ts) |
| A page floods the extension with text or detections | Size limits, caps per origin, linear-time patterns, bounded scan time | [`core hardening`](packages/core/src/hardening.test.ts) |

**Not covered by the 4 bits.** What the site itself says after a value was typed there ("you must be 18"), which fields a card has, and text of a page: values shown by a page keep one token on that page, and a name that a page prints is sent as it is unless it was typed there from a card. After that, a list of names on the same site shows which one is replaced.

**Not covered by the lock.** Names, birth dates, gender and marks may go into any visible box that the model chose. Deciding what a person can see is hard: a cover that lets clicks through, or a slide that scrolling reveals, is not noticed. If you press Fill again on a page that is already filled, its labels are read again, with whatever the page worked out in them.

**Out of scope.** A script on the same site can read or forward a value once it has been entered there, as with any form input. A form may post to another host. Adding a site to the allowlist deliberately widens the boundary.

A security review of the first version found 15 problems. All were fixed, and the tests that reproduce them are the hardening suites above. The fixes have not yet had a second independent review.

## Models and configuration

Choose the model in **Settings**. Keys are stored in extension storage that content scripts cannot read, and are sent only as a header to that provider.

| Provider | Model | Needs |
| --- | --- | --- |
| Anthropic | `claude-opus-5-5` | API key |
| Gemini | `gemini-flash-latest` | API key |
| DeepSeek | `deepseek-flash` | API key |
| Ollama | `qwen3:8b` by default, configurable | A local server started with `OLLAMA_ORIGINS=chrome-extension://*` |

The Ollama address must be on this computer. With a model that runs locally, nothing leaves the device. Models that Ollama runs in the cloud do leave it.

**Allowed sites** lets stored values be entered on other origins that you name. Leave it empty to keep every value on its own site.

<details>
<summary>Permissions, and why each is requested</summary>

| Permission | Why |
| --- | --- |
| `<all_urls>` | Scan the page the agent is working on, whichever site that is |
| `tabs`, `activeTab` | Find the tab to observe, and its origin |
| `scripting` | Start the content script in tabs that were open before installation |
| `storage` | Session vault, ledger, settings |
| `sidePanel` | The panel |

</details>

<details>
<summary>Built-in limits</summary>

| Limit | Value |
| --- | --- |
| Boxes filled per press | 80 |
| Steps per run | 12 |
| Values per origin in the vault | 5,000 |
| Ledger events kept | 500 |
| Request bodies kept | 40, and at most 3 million characters |
| Cards | 5 at a time, images up to 10 MB and 40 megapixels |
| Revealed by answers | 4 bits for names, 4 for birth dates, per browser session |
| Share of time the page watcher may use | About one eighth |

</details>

## Project structure

```
understudy/
├── apps/
│   ├── extension/            WXT, Manifest V3
│   │   ├── entrypoints/      background, content script, side panel (React)
│   │   └── src/
│   │       ├── dom/          walk, scan, snapshot, act, watch, overlay
│   │       ├── router.ts     message authorization and value release
│   │       ├── egress.ts     outbound check and record
│   │       └── state.ts      persistence across worker restarts
│   └── landing/              static site; src/ is bundled with packages/core
├── packages/
│   ├── core/                 detector, validators, vault, protocol (no browser APIs)
│   ├── agent/                agent loop and model adapters (no network)
│   ├── vision/               on-device card reader
│   └── bench/                placeholder for the full benchmark
├── fixtures/                 synthetic pages and cards, and the unlimited baseline
├── e2e/                      Playwright specs, run against the built extension
├── brand/                    source logo and asset generator
└── docs/images/              screenshots, made by `pnpm screenshots`
```

**Stack.** TypeScript (strict), WXT, React, Zustand, Zod, Vitest, Playwright, pnpm workspaces. The website is plain HTML, CSS and JavaScript.

## Development

| Command | What it does |
| --- | --- |
| `pnpm install` | Install dependencies |
| `pnpm build` | Build the extension into `apps/extension/.output/chrome-mv3` |
| `pnpm typecheck` | Check every package |
| `pnpm test` | Unit tests |
| `pnpm exec playwright install chromium` | Install the browser for end-to-end tests |
| `pnpm e2e` | End-to-end tests. Build first: they load the built extension |
| `pnpm e2e --grep hardening` | One area: `smoke`, `dom`, `agent`, `hardening`, `overlay`, `landing`, `public`, `documents`, `fill` |
| `pnpm check` | All of the above, in order |
| `node apps/landing/build.mjs` | Rebuild the site's bundle after changing `apps/landing/src` or `packages/core` |
| `pnpm build:site` | Site plus the downloadable ZIP, into `dist/` |
| `pnpm demo` | Serve the sample pages on two sites. Needs Node 22.18 or newer |
| `pnpm screenshots` | Regenerate `docs/images` from the current build |

The site is deployed on Vercel from `dist/` ([`vercel.json`](vercel.json)), with no server code and no secrets. Its content security policy forbids every outgoing connection.

Working rules for contributors and coding agents, including the non-negotiable ones, are in [AGENTS.md](AGENTS.md).

## Testing and evidence

| Suite | Tests | What it covers |
| --- | --- | --- |
| `packages/core` | 563 | Validators, detection, vault, blind checks, form filling, protocol, review findings |
| `packages/vision` | 30 | Finding the fields of a document |
| `packages/agent` | 69 | Agent loop, four model adapters |
| `apps/extension` | 198 | Router, egress, state, providers, panel store |
| End to end | 220 | The built extension and the website in Chromium |

The end-to-end agent runs use a local stand-in for the model, and compare the bytes it receives with the bytes the inspector shows. One further test, against a real local model, is opt-in.

**Text detection**, measured by the website on 4,000 generated lines, half with a private value and half with ordinary lookalikes:

| | Result |
| --- | --- |
| Private values found, with exact offsets | 100% |
| Ordinary lines redacted by mistake | 4.9% |
| The same, without checksums | 49.5% |
| Median time per line, laptop CPU | about 20 µs |

Run it yourself at [understudy-eight.vercel.app/#benchmark](https://understudy-eight.vercel.app/#benchmark). The corpus is generated from formats the detector knows, so read it as a regression check, not as a claim about every page on the web. About one random 12-digit number in ten passes the Aadhaar checksum by chance; those count as mistakes.

## Limits

- **Pages are text only.** Images, canvas, PDFs and cross-origin frames on a page are not read, so the agent does not receive them.
- **Documents:** Aadhaar front, PAN, marksheet and passbook, in English print. Marksheets and passbooks differ between boards and banks, and anything can be typed instead.
- **Forms:** one page per press. A question that is already answered is left as it is, so a gender that a form selects by default has to be checked by hand. Not filled: read-only date pickers, numbers split over several boxes, styled lists that hide the real one, frames of another site, files, and addresses.
- **Keeping values from a form-filling AI is not new.** FillFast, for one, says it does so for values you type in. Tested on drawn samples, not on photographs of real cards. Reading a card does not prove that it is genuine.
- **Names, street addresses, and one-time codes in ordinary text** are not detected, and can reach the model.
- **Undetected data is sent.** Redaction reduces exposure. It is not a guarantee about every format that exists.
- **Origin binding covers values, not behaviour.** It stops a value from reaching the wrong site. It does not stop an agent from clicking the wrong button.
- **The vault is in memory but not encrypted.**
- **One hosted model has been verified live, for Fill:** `deepseek-flash` matched 16 of 16 boxes of the Hindi form in three runs, in 1.6 to 2.1 seconds each, with made-up tokens. A run in the extension itself worked too. Filling was also tried on nine public forms, with the tab cut off from the network and a scripted model in place of the real one; it filled boxes on all of them. Other models, and the agent's own tools, have not. Adapters are tested against recorded shapes. A CPU-only run of `qwen3:8b` did not finish in time on the development laptop.

## Roadmap

- [x] Text and DOM detection, tokens, origin-bound rehydration
- [x] Built-in agent, egress recorder, side panel
- [x] Website with playground, origin check demo and live benchmark
- [ ] Second independent security review
- [x] Blind checks on ID cards, read on the device, with a leak limit
- [x] Field lock: identity numbers go only into a box that asks for them
- [x] Fill forms from photos of documents, with a model that sees no value
- [ ] Full page benchmark with an independent judge
- [ ] MCP bridge, so other agents get the same sanitized view
- [ ] Names and addresses with an on-device model
- [ ] Encrypted vault

## Privacy

There is no Understudy server and no analytics. The extension contacts only the model provider you choose. The website makes no request beyond loading itself. Details: [privacy information](https://understudy-eight.vercel.app/privacy.html).

Every value in this repository, its tests and its demos is synthetic or a published test number.

## Credits and licence

Fonts, each under the SIL Open Font License included beside it: [League Gothic](apps/landing/fonts/league-gothic-LICENSE.txt), [Host Grotesk](apps/landing/fonts/host-grotesk-LICENSE.txt), [JetBrains Mono](apps/landing/fonts/jetbrains-mono-LICENSE.txt).

Card reader: [Tesseract.js and its core](https://github.com/naptha/tesseract.js) (Apache-2.0), English data by the Tesseract project, packaged by `@tesseract.js-data/eng` (MIT). Their licences ship in the extension's `ocr` folder.

No licence has been chosen for the code yet, so all rights are reserved by the author until one is added.
