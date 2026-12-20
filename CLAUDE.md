# @aspiro/ai

How every app talks to Claude: the model registry, the tool loop, rate limiting,
opt-in prompt caching and JSON extraction, and the AI chat every app shares (its
server turn, and its window on the page in `/chat`). ESM, no build step: the apps
transpile it (`transpilePackages`). Everything but `/chat` is server-side or pure.
Eleven apps depend on it, so the model registry here decides which model eleven
products actually call.

## Read this first — three docs, three jobs

| You are doing | Read |
|---|---|
| Deciding how the apps *should* use AI | vault `40-Areas/Indie-Dev/10-Foundations/Foundations-AI.md` |
| Calling this package from an app | `README.md` — the API, the tool loop, worked examples |
| Changing this package | this file |

That vault note is deliberately short, because the implementation lives here.
What cannot live in code — the rules and the reasoning — lives there.

## This package is Claude-only, on purpose

The name leaves room for another provider; **nothing here pretends to abstract
one**. `runToolLoop` returns Anthropic content blocks, `cache_control` is an
Anthropic concept, and `extractJson` handles Anthropic's specific habit of
fencing JSON in Markdown.

A provider abstraction built before there is a second provider is a guess, and
it would make each of those things worse. **If a second provider ever lands it
gets its own entry point** — don't pre-emptively generalise this one.

**`/images` is that second provider** (v0.3.0, 2026-09-29): Higgsfield image
generation, first for CookBook's recipe photos. It shares nothing with the
Claude core but the registry rule — `src/images/models.js` is the one place an
image model id is written. Two things to keep true:

- **It returns a URL, never bytes.** Downloading is a URL fetch, and URL fetches
  stay in the apps behind their SSRF guards (the same line `@aspiro/media` drew
  in its v0.3.0). The app copies the result with `uploadBuffer`.
- **Never cancel on a timeout.** Only a *queued* job can be cancelled; a
  processing one runs on, holds one of the account's 2 concurrency slots, and
  is charged on completion. v0.3.0 cancelled at 50s and the first CookBook
  backfill lost 9 of 20 photos to it (2026-09-29). Submit, store the id,
  collect by webhook or status check.
- **It bills a prepaid Higgsfield API balance** (`HF_CREDENTIALS`, from
  console.higgsfield.ai). A Higgsfield web/CLI subscription's credits are not
  reachable from here — that is the CLI's login, on a desktop.

## Editing this package changes nothing on its own

**Apps pin a tagged tarball**, so a change reaches an app only when a tag is cut
*and* that app's pin is bumped:

```jsonc
"@aspiro/ai": "https://github.com/ashishgupta1982/aspiro-ai/archive/refs/tags/v0.3.0.tar.gz"
```

Never `github:owner/repo` — npm writes `git+ssh://` into the lockfile and the
Vercel build fails.

Read the live pins rather than trusting a list, including one written here:

```bash
grep -h '"@aspiro/ai"' ../*/package.json
```

**This matters more here than anywhere else in the suite**, because a tier
repoint is invisible from inside the app: an app on an older pin keeps calling
the older model, correctly and silently, with nothing to notice. A model swap is
a version bump here *plus* a redeploy per app. A runtime fetch would propagate
instantly but adds a network dependency to every AI call, and the only central
service is loopback-only — so this is deliberate, not an oversight.

## Releasing

1. Change the code; add or update a test under `test/`.
2. Bump `version` in `package.json`.
3. Commit, then `git tag vX.Y.Z && git push && git push --tags`. **The tag is
   the release** — without it the tarball URL 404s.
4. Bump each consuming app deliberately. After a tier repoint, say plainly which
   apps are still on the old model.

## Layout

```
src/
├── index.js       TIERS, normalizeModel, estimateCost — safe to import anywhere
├── models.js      the registry: live ids, retired ids, aliases, tier pointers
├── json.js        extractJson
├── chat.js        shapeTurns, imageBlock, splitFollowUps: a chat's shared pieces, pure
├── chat/          the chat on the page (React, `@aspiro/ai/chat`): ChatProvider, ChatPanel, CardRow, the guard for an app's modals, chat.css
├── adminModels.js loadModelSettings / saveModelSettings: the admin page's side
├── images/        generateImage on Higgsfield — its own provider, its own entry
│   ├── models.js      IMAGE_MODELS: the one place an image model id is written
│   └── higgsfield.js  submitImage / getImageStatus (the queue shape); generateImage for scripts
└── server/
    ├── client.js      getClient — the SDK instance
    ├── ask.js         createAsk: ask / askForData, the way to call Claude from an app
    ├── call.js        callClaude: one call with the model named by the caller
    ├── toolLoop.js    runToolLoop (older call path; a chat uses chatTurn.js)
    ├── chatTurn.js    runChatTurn: one turn of an app's AI chat, through the app's ask
    ├── modelConfig.js the model resolver and the admin route
    ├── caching.js     withCaching
    ├── usage.js       usageRecord, usageCost, createUsageStore: what each call used, per person and feature
    └── rateLimit.js
```

**Four entry points:** `@aspiro/ai` (pure, no SDK), `/server`, `/images`
(Higgsfield, server-only, plain `fetch` — no SDK dependency), and `/chat` (React,
the chat window; React is an optional peer, so a server-only app needs none). Consuming apps
list this in `transpilePackages`.

## Rules that must not be undone

- **`fast` carries a date suffix and the others do not.** There is no bare
  `claude-haiku-4-5`, and ids from 4.6 onward are rejected *with* a suffix.
  Getting it backwards is a silent 404 — it already happened once, to every
  MoneyHub user who had selected `claude-sonnet-4-20250514`. Not an
  inconsistency to tidy up.
- **`CURRENT_MODELS` and `TIERS` are separate on purpose.** `createAsk` sends an
  effort setting, which Haiku 4.5 rejects, so it runs only on `CURRENT_MODELS`.
  `TIERS` is followed by call code that still sends `temperature`, a prefill or a
  forced tool, which the current models reject. Merge them once no app calls
  Claude any other way than `createAsk`.
- **No forced `tool_choice` and no hand-parsed JSON in `ask.js`.** Data comes back
  through structured outputs, the one method every current model accepts.
- **4.x ids are deliberately not aliased onto 5.** Both `claude-sonnet-4-6` and
  `claude-opus-4-8` are still served, so an app that pinned one keeps getting
  it. An app that wants to follow the suite stores a **tier name** — `fast`,
  `balanced`, `deep` — not a literal id; a repoint here then reaches it on the
  next release.
- **Prompt caching is opt-in, never automatic.** A cache write costs more than
  sending the tokens normally, so it pays only on a large prefix re-sent inside
  the 5-minute TTL. For a one-shot call it is a straight loss. The prefix must
  also clear the model minimum (1024 tokens Sonnet/Opus, 2048 Haiku) and be
  byte-identical between calls — interpolating a timestamp or a user name into a
  "static" system prompt defeats it entirely.
- **No retry layer here.** `@anthropic-ai/sdk` already retries 408, 409, 429 and
  every 5xx including 529, with backoff, honouring `retry-after`. Stacking
  another would multiply to nine attempts and turn a real outage into a slow,
  expensive one. Tune it on the client: `getClient({ maxRetries: 3 })`.
- **`normalizeModel` must always return something sendable.** It accepts a live
  id, a retired one or a tier name. Anything stored in an app's database was
  valid once and must not become a 404 later — that is the whole reason the
  retired-id map exists.

- **Model settings have one shape each way.** The route answers
  `{ models, options, efforts, effortOptions }` and takes `{ task: modelId }`
  and/or `efforts: { task: effort }`, nothing else; pages go through
  `loadModelSettings` / `saveModelSettings` / `saveEffortSettings` and draw
  `options` and `effortOptions`, never a list of their own. With one shape, a page that sends the wrong thing gets a
  400 instead of a save of something else under a "Saved." message.
- **Effort is a setting per task, stored beside its model** (`efforts`, written
  whole so a `$set` per key cannot drop the others). `createAsk` reads it through
  `getEfforts`; a call's own `effort` still wins.
- **The chat is one package, not a new one** (Ash: no more shared
  packages). Its behaviour is shared; its look is CSS variables and its words,
  avatar, cards and pills are props, so the apps do not look alike. A fix to how
  the chat behaves goes here, never into one app's copy.
- **The chat panel is a non-modal Radix dialog, as the apps' own chats were.**
  Radix's layers are what keep it working over an app's modal (taps, focus,
  Escape); a plain portal lost all three. `@radix-ui/react-dialog` is a peer
  dependency so it is the app's own copy: two copies do not see each other's
  layers. Don't rebuild it without Radix or patch around a layer problem.
- **`choices` is per app because call code differs.** An app on `createAsk`
  offers `CURRENT_MODELS`; one still sending `temperature` or a prefill offers
  only models that accept them. A save outside `choices` is refused.

## Gotchas

- **The registry is the only place a model id is written.** A literal id in an
  app or in this package outside `models.js` is the bug this package exists to
  prevent.
- **`npm test` is `node:test`** — no framework.
- **Rate limiting is per app**, using the app's own bucket; this package does
  not hold shared state.
- **Usage records are numbers only, and never break an answer.** `onUsage` is
  awaited (a serverless route ends with its last call) but its failure is
  only logged. Command Center reads each app's `aiusagedays`, so its shape
  (`createUsageStore`) is a contract: add fields, never rename them.
