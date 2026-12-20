# @aspiro/ai

Shared AI integration for the Aspiro app suite: the Claude tool-use loop, central
model configuration, JSON recovery, and durable rate limiting — plus, as its own
entry point, image generation on Higgsfield (`@aspiro/ai/images`).

Sibling to [`@aspiro/auth`](https://github.com/ashishgupta1982/aspiro-auth) and
[`@aspiro/media`](https://github.com/ashishgupta1982/aspiro-media). Install it;
don't clone another app.

## Scope: the core is Claude-only

The name leaves room for another provider later. Nothing here pretends to
abstract one — `runToolLoop` returns Anthropic content blocks, `cache_control`
is an Anthropic concept, and `extractJson` handles Anthropic's specific habit of
fencing JSON in Markdown. That is deliberate. A provider abstraction built
before there is a second provider is a guess, and it would make every one of
those things worse. A second provider gets its own entry point — which is what
`/images` is (v0.3.0).

## Why this exists

Eight apps each call Claude. Four grew their own tool-use loop — CookBook 292
lines, DoIt 377, RunCoach 361, GolfSoc 80 — running the **same algorithm** and
differing only in tool definitions, `max_tokens`, and which safety nets they
happened to have. Five wrote out the same admin model-config route by hand.

Where the copies drifted, they drifted on things that fail quietly:

**Model ids went stale in the database.** When Anthropic retired
`claude-sonnet-4-20250514`, every MoneyHub user who had selected it got a 404
until someone noticed and patched that one app. 113 hardcoded ids across 43
files meant there was no other way to fix it. `normalizeModel` now heals a stale
stored value on read, so no data migration is ever needed.

**The admin model picker never worked in production in three apps.** CookBook,
DoIt and Tutor App persisted their config with `fs.writeFileSync` into
`src/config/aiModels.json` — at runtime. On Vercel `/var/task` is read-only, so
the save threw `EROFS`; even had it written, the change would vanish at the next
cold start and never reach another instance. `createModelResolver` takes a
storage hook so those apps can move to the Mongo document RunCoach and
chessMaster already use.

**One missing `tool_result` is a hard 400.** Claude can emit several `tool_use`
blocks in one turn. The API rejects the next request with "tool_use ids were
found without tool_result blocks" if even one is unanswered. CookBook documented
this carefully. GolfSoc's copy had no per-tool error handling at all, so a
single throwing tool killed the whole request.

**Taking the first text block truncated answers.** Server-side web search
returns many small text blocks, one per citation segment. Three apps used
`.find(b => b.type === 'text')` and silently returned the first fragment.

## Install

```jsonc
// package.json
"dependencies": {
  "@aspiro/ai": "https://github.com/ashishgupta1982/aspiro-ai/archive/refs/tags/v0.3.0.tar.gz",
  "@anthropic-ai/sdk": "^0.36.3"
}
```

Pin the tag. Never `github:owner/repo` — npm rewrites that to `git+ssh://`,
which fails on Vercel.

Ships no React, so it needs no `transpilePackages` and no Tailwind content glob.

## Entry points

| Import | Contains | Safe in the browser |
|---|---|---|
| `@aspiro/ai` | model registry, `normalizeModel`, `extractJson` | yes |
| `@aspiro/ai/server` | everything above plus the SDK, tool loop, config, limits | **no** |
| `@aspiro/ai/images` | `submitImage`, `submitRequest`, `uploadInput`, `getImageStatus`, `generateImage` on Higgsfield, `IMAGE_MODELS` | **no** (needs the API key) |

## Images — `@aspiro/ai/images`

**It is a queue — submit, store the id, collect later.** Don't hold a request
open waiting: a Soul image takes ~55s when Higgsfield is quiet and several
minutes when it isn't.

```js
import { submitImage, getImageStatus } from '@aspiro/ai/images';

const { requestId } = await submitImage({ prompt, webhookUrl });   // returns at once
// …store requestId; later, from a webhook or a sweep:
const { status, url } = await getImageStatus(requestId);            // one check
```

`generateImage` (submit + wait) is for scripts and one-offs only.

**Any model, not just Soul** (v0.5.0): `submitRequest({ path, body })` posts to
any model path (`kling-video/v3.0/pro/image-to-video`, …) for callers that keep
their own registry of paths and fields — Command Center's Higgsfield tab does.
`uploadInput(buffer, contentType)` uploads a start frame or reference and
returns the `public_url` to pass as `image_url`. `readResult` returns
`{ status, url, kind }`, reading images, video and audio alike.

Facts from Higgsfield's docs (2026-09-29) that the design rests on:

- **Concurrency counts queued AND processing jobs** (2 on the Aspiro account).
  Over it is a 400, surfaced as `code: 'busy'` — treat as "wait", never a failure.
- **Only a queued job can be cancelled.** A processing one runs on, holds its
  slot and is **charged when it completes** — so nothing here cancels on a
  timeout. (v0.3.0 did; it freed nothing and paid for discarded images.)
- **Charged on success only**; `failed` / `nsfw` are free.
- **`cancelRequest(id)`** (v0.6.0) cancels a job Higgsfield still reports as
  `queued`, and it is refunded. It is for a person pressing Cancel, never for a
  timeout: a started job answers `code: 'started'` and is charged anyway.
- **Webhooks:** `webhookUrl` adds `?hf_webhook=`. Higgsfield POSTs
  `{ request_id, status, error, payload }`, retries 5xx for two hours, and may
  repeat — dedupe on `request_id` + status. No signature is documented, so put
  a secret in the URL. `readResult(body)` reads a webhook or status body alike.

- **Credentials:** `HF_CREDENTIALS=<key id>:<key secret>` from console.higgsfield.ai.
  Billed from that console's **prepaid API balance** — not a Higgsfield web or CLI
  subscription, whose credits cannot be spent from a server.
- **It returns a URL, never bytes.** Higgsfield hosts the result for about seven
  days, so an app that keeps it copies it — fetch it behind the app's own SSRF
  guard, then `uploadBuffer` from `@aspiro/media/server`. Fetching stays in the
  app, as `@aspiro/media` requires.
- **Models:** `IMAGE_MODELS` in `src/images/models.js`, the one place an image
  model id is written. `soul-v2` (the default) is the cheap text-to-image model.
  The docs list only `prompt` for it; pass anything else via `params`.
  `gpt-image-flare` is GPT Image 2.5, far more realistic food at roughly ten
  times the price (billed per token): pass `model` and its `params`
  (`aspect_ratio`, `quality`, `resolution`), as CookBook does.

## Models

```js
import { TIERS, normalizeModel, estimateCost } from '@aspiro/ai';

TIERS.fast      // claude-haiku-4-5-20251001
TIERS.balanced  // claude-sonnet-5
TIERS.deep      // claude-opus-5
```

`src/models.js` is the authority for what these point at today; the tiers were
repointed to Opus 5 and Sonnet 5 in v0.2.0. v0.7.0 adds Haiku 5.5, Sonnet 5.5,
Opus 5.5 and Fable 5.1 to the registry without repointing a tier: they reject
sampling params and prefill and think by default, so an app's call code changes
before it selects one (see the note in `src/models.js`). The 4.x ids are still served and are
deliberately **not** aliased onto the 5 ids, so an app that stored a literal
`claude-sonnet-4-6` keeps getting it — storing a tier name is what makes an app
follow the repoint.

Apps map their own task names onto tiers. A model swap becomes a version bump
here rather than a sweep through eight repos — though still a redeploy per app.
A runtime fetch would propagate instantly, but it adds a network dependency to
every AI call and the only central service is loopback-only.

`normalizeModel(stored, fallback)` accepts a live id, a retired one, or a tier
name, and always returns something sendable.

> **`fast` carries a date suffix and the others do not.** That is not an
> inconsistency to tidy up. There is no bare `claude-haiku-4-5`, and ids from
> 4.6 onward are rejected *with* a suffix. Getting it backwards is a silent 404.

## Calling Claude

```js
// lib/claude.js in the app
import { createAsk, textOf, aiErrorMessage } from '@aspiro/ai/server';
import { getAIModels } from './aiModels';   // a resolver with normalize: currentModel

export const { ask, askForData } = createAsk({ getModels: getAIModels });
export { textOf, aiErrorMessage };
```

```js
const response = await ask({ workload: 'chat', system, messages });        // textOf(response)
const { data } = await askForData({ workload: 'general', shape, messages }); // data fits the shape
```

- Both take what `messages.create` takes, with `workload` in place of `model`,
  and work the same on every model in `CURRENT_MODELS`.
- `shape` is a JSON schema with an object at the top. List every property in
  `required` unless it may be missing: at most about 24 can be optional.
- `onText` streams the answer as it is written; `max_tokens` overrides the
  usual 16,000 (thinking counts towards the limit).
- **Effort** (how hard the model thinks first: `low`, `medium`, `high`) is the
  workload's own admin setting when `createAsk` is given the resolver's
  `getEfforts` (`createAsk({ getModels, getEfforts })`), else `medium`. A call's
  `effort` overrides it. Thinking is most of a slow answer's time: a chat on
  `medium` spent seconds on it before a two-line reply.
- A failed call throws an `AiError` with a `code`: `AI_DECLINED`, `AI_CUT_OFF`,
  `AI_BUSY`, `AI_BAD_DATA` or `ANTHROPIC_<status>`. Show the person
  `aiErrorMessage(err, 'your usual message')`.
- The admin page's list comes from the server: see *Model configuration*.

## Usage per person

Every call can be recorded for the person and feature it was for, so an app
knows what each user's AI costs (to see how it scales, and where a paid tier
may be needed). Numbers only: never what was asked or answered.

```js
import { createAsk, createUsageStore } from '@aspiro/ai/server';

const store = createUsageStore(mongoose.connection.collection('aiusagedays'));
export const { ask, askForData } = createAsk({ getModels, getEfforts, app: 'doit', onUsage: store });

await ask({ workload: 'chat', messages, usage: { user: userId, feature: 'assistant' } });
```

- `usage` (`{ user, feature }`) is never sent to Claude. `runChatTurn` takes it
  too and passes it to each call. No `usage`: `user: ''`, feature = workload.
- `onUsage(record)` runs after every call that came back, cut off or declined
  included: `{ app, user, feature, workload, model, input, output, cacheRead,
  cacheWrite, webSearches, costUsd, at }`. It is awaited, so a route's last
  call is not lost, but a failure is only logged.
- `createUsageStore(collection)` keeps one document per person, feature and
  London day, `_id` `"user:feature:YYYY-MM-DD"`, adding `calls`, the token
  counts, `webSearches`, `costUsd` and `models.<id>`. About 300 bytes a day
  each: keep them as long as wanted.
- `costUsd` is `usageCost` at public prices, cache reads at a tenth of input,
  writes at 1.25 times, a web search at a cent: a gauge, not an invoice. A
  model with a long-prompt rate (`cost.over`, Haiku 5.5 past 100k tokens)
  prices the whole call at it.
- An app that knows the person only deep in a request can fill `usage` from
  its own request scope (Let's Do It: `lib/aiUsage.js`, AsyncLocalStorage).

## The tool loop

```js
import { runToolLoop } from '@aspiro/ai/server';

const { assistantMessage, toolsUsed } = await runToolLoop({
  model: await models.getModel('chat'),
  maxTokens: 4096,          // your value — see below
  system: buildSystemPrompt(user),
  messages: history,
  tools,                    // your definitions
  execute: async (name, input) => {
    switch (name) {
      case 'get_recipes': return getRecipes(userId, input);
      default: return undefined;   // -> { error: 'Unknown tool: ...' }
    }
  },
});
```

Returns a **superset** of `{ assistantMessage, toolsUsed }` — the shape all four
apps already returned — so existing call sites need no change. Also on the
result: `usage`, `estimatedCost`, `iterations`, `exhausted`, `stopReason`,
`response`.

What stays in your app: tool definitions, executors, system prompts, and
`max_tokens`. Those are product decisions, not plumbing.

> **`max_tokens` values are deliberate.** They were tuned per use case over
> time. The package never supplies one.

## AI chat

An app's chat (Basil, Let's Do It's assistant) is a turn on the server and a
few pieces both sides share.

```js
import { shapeTurns, imageBlock, splitFollowUps } from '@aspiro/ai';   // pure: pages can use them
import { runChatTurn } from '@aspiro/ai/server';

const turns = shapeTurns(req.body.messages);          // null when there is no question
const photo = imageBlock(req.body.image);             // throws a message fit to show
const { text, endedOnShowing } = await runChatTurn({
  ask,                                                 // the app's createAsk ask: model and effort per workload
  system,
  messages,                                            // as Claude takes them
  tools,
  execute: async (name, input, { beside }) => run(name, input),
  shownOnly: ['propose_experiences', 'show_my_items'], // tools that only put things on screen
  keepTextWith: ['show_my_items'],                     // their turn's text starts the reply
});
const { text: reply, followUps } = splitFollowUps(cleanCitations(text));
```

- **A turn that only showed things ends there** when every call in it is in
  `shownOnly`, none failed or returned `keepGoing: true`, no web search is still
  under way, and it wrote its answer beside them. That saves the call that would
  only add a closing line. Pass `reply: false` when the page shows only the
  cards: the turn then ends there with or without words.
- Return `keepGoing: true` from `execute` when Claude must hear back, for
  example when cards it proposed were dropped. The key is not sent to Claude.
- The reply comes back raw: the app strips citations its own way and takes the
  follow-ups off with `splitFollowUps`.

## The chat on the page (`@aspiro/ai/chat`)

The chat window every app shares, React. The behaviour is the package's; the
look, words, avatar, cards and extra pills are the app's.

The panel is a non-modal Radix dialog, from the app's own
`@radix-ui/react-dialog` (a peer dependency, so it shares the app's copy). That
makes it one of Radix's layers: over the app's Radix modal it takes its own taps,
the modal's focus trap pauses under it, and Escape closes it first. The modal
still needs `keepsOpen` in its `onInteractOutside`, so a tap in the chat does
not close it.

```js
// pages/_app.js
import '@aspiro/ai/chat/chat.css';
import { ChatProvider } from '@aspiro/ai/chat';
<ChatProvider closeOn={router.asPath.split('?')[0]}>…</ChatProvider>

// the app's chat
import { ChatPanel, CardRow, useChat, useChatScreen, keepsOpen } from '@aspiro/ai/chat';
<ChatPanel
  storageKey={`app:chat:${userId}`}
  send={async ({ history, photo, context }) => {   // the app's server call
    const data = await post('/api/chat', { messages: history, image: photo, screen });
    return { text: data.reply, followUps: data.followUps, ideas: data.ideas };
  }}
  avatar={<img src="/icon-192.png" alt="" />}
  title="Your AI assistant"
  subtitle={`Looking at: ${where}`}
  suggestions={pillsForThePage}
  actions={(api) => [{ key: 'web', label: 'Search the web', icon: Globe, onClick: () => api.run({ … }) }]}
  renderText={(text) => <ReactMarkdown>{text}</ReactMarkdown>}
  renderExtras={(m, i, api, where) => where === 'below' && m.ideas && <CardRow>{…}</CardRow>}
  className="app-chat"                              // the app's look: CSS variables
/>
```

- **On a phone** it opens as a speech bubble over the dimmed page, above the
  button that opened it, with Expand for the whole screen; as a bubble that
  button closes it (the app shows its cross on it), full screen its own cross
  does. `openChat({ full: true })` / `askChat(q, ctx, { full: true })` open it
  full. **From 768px** it is a window above the button at the bottom right.
- **The look** is CSS variables on the panel: `--ac-bg`, `--ac-ink`,
  `--ac-text`, `--ac-muted`, `--ac-accent`, `--ac-accent-strong`,
  `--ac-accent-soft`, `--ac-accent-ring`, `--ac-user` (the person's bubble),
  `--ac-head`, `--ac-shadow`, `--ac-word` (the thinking line's shine),
  `--ac-font`, `--ac-z`; and where the bubble stands, `--ac-phone-foot` /
  `--ac-phone-tail` (the button's centre from the panel's right), `--ac-low-*`
  (`low`: the button at the screen's foot), `--ac-wide-*`.
- **An app's modal** that closes on a tap outside lets the chat's taps
  through: `onInteractOutside={(e) => { if (keepsOpen(e)) e.preventDefault(); }}`.
- `api` (to `actions` and `renderExtras`): `messages`, `busy`, `wide`,
  `bubble`, `ask(q, context)`, `run({ userText, work, thinking })` for an app's
  own step (Search the web), `patchMessage(i, change)`, `close()`.
- The conversation is kept on the device under `storageKey` until New (the
  last 30 messages, a photo only as a mark).

## Model configuration

```js
const models = createModelResolver({
  defaults: { chat: 'claude-sonnet-4-6', parsing: TIERS.fast },
  // What the admin page offers and a save accepts. Leave it out to offer
  // CURRENT_MODELS; an app on older call code lists the 4.x ids it can send.
  choices: ['claude-haiku-4-5-20251001', 'claude-sonnet-4-6', 'claude-opus-4-8'],
  loadConfig: async () => (await AppConfig.findById('ai-models').lean())?.aiModels,
  saveConfig: async (partial) => AppConfig.findByIdAndUpdate(
    'ai-models',
    { $set: Object.fromEntries(Object.entries(partial).map(([k, v]) => [`aiModels.${k}`, v])) },
    { upsert: true },
  ),
});

// pages/api/admin/ai-models.js
export default createAdminModelsHandler({ resolver: models, requireAdmin });
```

**Effort per task:** `effortDefaults: { chat: 'low' }` sets a task's fallback
(the rest think at `medium`), and the admin page can change each. Efforts are
stored in the same config, under `efforts` (`{ chat: 'low' }`), written whole by
`setEfforts`; no task may be called `efforts`. Only `CURRENT_MODELS` take an
effort, so an app on older call code does not draw the picker.

`defaults` are **fallbacks, not a description of production**. Once an admin
saves anything the stored value wins. RunCoach's stored config had every
workload on Haiku while its defaults file said Sonnet — the admin page is the
authoritative answer, not the source.

`requireAdmin(req, res)` returns the user, or `null` *after sending its own
response* to deny — the same contract as `resolveOwner` in `@aspiro/media`.

Every default must be one of the `choices`, or the resolver throws at start.

**The admin page** reads and saves through the two helpers, and draws the
picker in its own style:

```js
import { loadModelSettings, saveModelSettings, saveEffortSettings } from '@aspiro/ai';

const { models, options, efforts, effortOptions } = await loadModelSettings();  // options: [{ value, label }]
const saved = await saveModelSettings({ chat: 'claude-opus-4-8' });   // same shape back
await saveEffortSettings({ chat: 'low' });                            // same shape back
```

All take the route as a second argument when it is not `/api/admin/ai-models`,
and throw the server's message when a save is refused. The route answers
`{ models, options, efforts, effortOptions }` and takes `{ task: modelId }`
and/or `{ efforts: { task: effort } }`: an unknown key, a model the app does not
offer or an effort not in `EFFORTS` is a 400 and nothing is written.

Config is cached for the resolver's `ttlMs` (5 minutes unless set), so another
warm instance can show the old choice for up to that long.

## Rate limiting

The in-memory limiters the apps ship reset on every serverless cold start and
multiply by instance count — burst shields, not budgets. These counters live in
your database.

```js
const counter = createWindowedCounter({
  count: createMongoCounter({ model: RateLimit, connect: dbConnect }),
  buckets: {
    'claude-insights': { hour: 4, day: 12 },
    'claude-total':    { hour: 15, day: 50 },   // the ceiling
  },
});
const checkClaudeRate = createClaudeRateLimit({ counter });

const verdict = await checkClaudeRate(userId, 'claude-insights');
if (!verdict.allowed) return rateLimitResponse(res, verdict, 'coaching');
```

Two tiers on purpose. A per-feature limit alone lets a user spend N times over
by rotating between features; `claude-total` is what actually bounds the bill.

**Call it once per request, before the model call — never inside a retry.** The
SDK's three attempts are one unit of user-visible work and must cost one unit of
budget.

Bucket names and numbers stay in your app: they are tuned to that app's cost per
call. Storage is a hook so the package needs no mongoose dependency — and when a
platform package eventually owns the counter, you pass that in and nothing here
changes. The model wants a string `_id`, a numeric `count`, and a TTL index on
`expiresAt`.

## Prompt caching — opt-in, never automatic

```js
const params = withCaching(
  { model, max_tokens, system, tools, messages },
  { system: true, tools: true },
);
```

**A cache write costs more than sending the same tokens normally.** It pays only
when a large prefix is re-sent within the 5-minute TTL — a long system prompt
across a conversation, or tool definitions inside a tool loop where the prefix
goes out on every iteration. For a one-shot call it is a straight loss, which is
why nothing here turns it on for you.

Before reaching for it: the cached prefix must clear the model's minimum (1024
tokens for Sonnet and Opus, 2048 for Haiku) or the breakpoint is ignored, and it
must be byte-identical between calls — interpolating a timestamp or a user name
into a "static" system prompt defeats it entirely.

## Retries are the SDK's job

`@anthropic-ai/sdk` already retries 408, 409, 429 and every 5xx — 529 overloads
included — with exponential backoff, honouring `retry-after`. The default is
`maxRetries: 2`, i.e. three attempts.

**This package adds no retry layer.** Stacking one would multiply out to nine
attempts and turn a real outage into a slow, expensive one. Tune it on the
client instead:

```js
getClient({ maxRetries: 3 });
```

## JSON out of a text response

```js
const rows = extractJson(textOf(response));
if (wasTruncated(response)) console.warn('truncated — recovered what completed');
```

Handles a fenced block, leading prose, and — the part only MoneyHub had — a
response cut off at `max_tokens`, salvaging every array element that finished
before the cut. Everywhere else that response was thrown away whole.

## As built, per app

The **model half** is adopted suite-wide; the tool loop, rate limiter and
caching helpers are a separate decision and remain largely unadopted.

| App | Model config | Admin surface |
|---|---|---|
| CookBook, DoIt, Tutor App, RunCoach, MoneyHub, ChessMaster | `createModelResolver` | `api/admin/ai-models.js` |
| VocabularyBuilder | `createModelResolver`, one task (`general`) | `api/admin/ai-models.js` |
| GolfSoc | `createModelResolver` | `api/admin/super/ai-models.js` — nested, not at the usual path |
| GamePad | `createModelResolver`, one task per game (`quiz`, `travelBingo`, `egyptGuide`) | `api/admin/ai-models.js` |

**ChessMaster and RunCoach kept their legacy `_id: 'ai-models'` config
document, and VocabularyBuilder its `AppSettings.aiModel`**, so adopting the
resolver needed no data migration; the resolver takes the app's own
`loadConfig`/`saveConfig`, which is what makes that possible.

Before this, three apps saved their admin model choice with `fs.writeFileSync`
— impossible on Vercel, so the save silently reverted — and five each carried a
drifting private copy of the valid-model list.

## Tests

```bash
npm test     # node:test, no network
```

The tool-loop tests are the ones that matter: they encode the invariants the
four copies disagreed on. `extractJson` was ported byte-identical from MoneyHub
and diffed against the original rather than retyped — extracting a function is
how you introduce a bug that never existed.
