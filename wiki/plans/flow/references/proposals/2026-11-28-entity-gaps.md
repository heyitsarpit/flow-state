---
proposal entity-gaps
status superseded 2026-11-28 [@proposal.entity-store-redesign]
    proposed 2026-11-28
description Five entity-domain gaps (repair cost, nested responses, dependent creates, large lists, permission leave): what already covers each, and proposed designs; nothing decided.
---
# Entity gaps: five designs for entity domains (proposed)

**Bottom line:** two of the five gaps are covered today by patterns that need only a fixture Story (dependent
creates, "new items above"); three need small new words (`serverMatches` naming its fields, `.staleOnChange()`,
`.carries`, `.gone` on lists and with several tags). Nothing here is decided; every new name is a proposal.

- **1 Repair cost for search**: Partly covered; one correctness hole. New: `serverMatches(input, fields)`,
  `.staleOnChange()`.
- **2 Nested responses**: Not covered for reads and writes. New: `.carries(name, Entity, records, { where? })`.
- **3 Dependent creates**: Covered by machine sequencing. None: a pattern and a Story.
- **4 Large lists**: "New items above" covered by an anchored pair; depth not. None now; windowing deferred to a bench.
- **5 Permissions leave**: Partly covered; lists keep revoked data. New: `.gone(["NotFound", "Forbidden"])`,
  `.gone(tag)` on a list read.

Six drifts between the Plan or Spec and the code turned up while reading; "Drifts found" lists them; they feed gaps
1, 2 and 5.

## Why now

The entity store (@task.V3.T24) shipped. It fits online, server-as-truth apps with shared records (kanban, chat,
ledger, dispatch desk). Checked against other application types, five gaps remain that are not the Plan's non-goals.
C1 (@plan.EntityDomains, "never invent server answers") stays: no offline-first, CRDT or field merge, instant inserts,
undo or client-built queries. A sync engine (Zero, TanStack DB) would plug in as a listen source or a read adapter,
never as a second store (see "Where a sync engine plugs in").

## Ground rules every design here keeps

- C1: every membership change and every removal is a server answer (a response, a failure tag, a frame).
- I5 (per-field version monotonicity) and the tombstone guard; I10 (a repair's response only marks stale).
- One owner per state: the store judge installs, `entity-repairs` repairs or marks, the machine owns workflow.
- The single graph and static analysis: every entity an entry touches is declared on the entry, so `flow check` and
  the domain explain (@plan.CommandLine.O1) can list it without running code.
- Stories and the CLI: each new behaviour has evidence in the trace (`entity` events, `Repaired`, `Stale`).

## Gap 1: repair cost for search and autocomplete

### What exists

- A list with no `.orderBy` is server-ranked and repairs on any field change of a record it holds, except fields in
  `.unaffectedBy` (code:packages/flow-state-v3/src/core/entity-repairs.ts#affects, lines 87-90; EntityStore Q8).
- Kanban's search narrows it already: `.unaffectedBy(["position"])`
  (code:packages/flow-state-v3/fixtures/kanban/domain/cards-domain.ts, lines 136-139).
- `.unordered()` repairs only on enter or leave (EntityStore Q8; transfers' payee and search lists,
  code:packages/flow-state-v3/fixtures/transfers/domain/statement-domain.ts, lines 152-173).
- Cost bounds that already hold: only placed answers repair (`affectedBy`, entity-repairs.ts lines 135-152), so an
  autocomplete's earlier keystrokes ask nothing; each answer has one repair in flight and one trailing refetch
  (test `RepairChainTable (Running, due again)`, tests/entities/filters-and-repair.test.ts line 663);
  `repairSlots = 4` caps concurrency (EntityStore Q6).
- `O.x.refetch` and `O.x.invalidate` exist on read handles (code:packages/flow-state-v3/src/handle-types.ts, lines
  106-107), and a stale-marked entry refetches on its next placement (`freshAt`, src/core/entry-view.ts line 322).

### The gap, as two failing cases

1. **Over-repair.** Kanban's search dialog shows 40 "bug" cards. Other members move cards at 5 moves a second; each
   move changes `column` on a held card, so the search keeps one request running back to back for as long as the
   dialog is open. The trailing-refetch rule bounds a burst, not a steady stream.
2. **Missed entry (a correctness hole).** v3's `serverMatches` takes only the input (src/domain-where.ts line 141) and
   reads no record field (src/core/entity-eval.ts line 189). A card outside the "bug" results renamed to "Fix login
   bug" changes no field the condition reads, so the search never repairs and the card stays missing until a refetch.
   The reference app named the field: `serverMatches(input.search, record.title)`
   (wiki/plans/flow/references/dispatch-desk/features/Tickets/ticket.domain.ts line 63); the build dropped it.

### Options

**A. Existing words (the pattern).** Narrow with `.unaffectedBy`, or say `.unordered()` when rank does not matter.

```ts
// existing: read, list, where, and, eq, serverMatches, unaffectedBy, resource
// user-defined: searchCards, Card, CardsApi
export const searchCards = resource({
  id: "Kanban/searchCards",
  input: { board: Schema.String, text: Schema.String },
  output: Schema.Array(Card.Record),
  key: ["board", "text"],
  services: [CardsApi],
  staleTime: "10 seconds",
  gcTime: 0,
  lookup: (input) => CardsApi.use((api) => api.search(input)),
});

search: read(searchCards)
  .list(Card, ({ output }) => output)
  .where(({ record, input }) => and(eq(record.board, input.board), serverMatches(input.text)))
  .unaffectedBy(["position", "column"]), // existing: a move no longer refetches; a rename still does
```

Fixes case 1 only for fields the author lists; case 2 stays.

**B. `serverMatches` names the record fields it reads (restores the reference form).**

```ts
// Before (today)
search: read(searchCards)
  .list(Card, ({ output }) => output)
  .where(({ record, input }) => and(eq(record.board, input.board), serverMatches(input.text)))
  .unaffectedBy(["position"]),

// After
// CHANGED: serverMatches(input, fields)   // existing: read, list, where, and, eq, unaffectedBy
search: read(searchCards)
  .list(Card, ({ output }) => output)
  .where(({ record, input }) =>
    and(eq(record.board, input.board), serverMatches(input.text, [record.title])),
  )
  .unaffectedBy(["position"]),
```

`fieldsRead` returns the named fields, so a rename of any Board card is a "maybe" whose read path changed: the search
repairs (ThreeValuedWhereAndRepair rule 4). Without the list, `serverMatches(input.text)` keeps today's meaning and
`flow check` warns `ServerMatchesReadsNothing` (proposed): a record outside the answer can never enter it by repair.

**C. `.staleOnChange()`: an answer marks itself stale where its kind would repair.**

```ts
// NEW: staleOnChange   // existing: read, list, where, and, eq, serverMatches, unaffectedBy
search: read(searchCards)
  .list(Card, ({ output }) => output)
  .where(({ record, input }) =>
    and(eq(record.board, input.board), serverMatches(input.text, [record.title])),
  )
  .staleOnChange(),
```

```ts
// existing: definition, machine, Flow, outcomes   // user-defined: SearchDialog, Refresh
export const SearchDialog = definition({
  id: "Kanban/SearchDialog",
  states: ["OPEN"],
  events: { Type: { text: Schema.String }, Refresh: {} },
  memory: {
    board: Flow.input(Schema.String),
    text: Flow.initial(Schema.String, ""),
  },
  operations: () => ({ Cards: KanbanCards }),
});

export const SearchDialogMachine = machine(SearchDialog, ({ S, O }) => ({
  default: S.OPEN,
  states: {
    OPEN: {
      activities: [
        O.Cards.search.subscribe(({ memory }) => ({ board: memory.board, text: memory.text }), {
          when: ({ memory }) => memory.text !== "",
        }),
      ],
    },
  },
  on: {
    Type: { updateMemory: ({ event }) => ({ text: event.text }) },
    // The view shows "results may be out of date" from the answer's stale flag; Refresh asks again.
    Refresh: { actions: [O.Cards.search.refetch] },
  },
}));
```

Rows: where ThreeValuedWhereAndRepair would push `RepairHeap`, the answer is marked stale instead (the existing
"marked stale" effect of ResponseKindTable, entry-writes.ts line 243). The resource's own freshness then decides
(`staleTime`, a new placement, `O.x.refetch`). C1 holds: nothing is predicted, the answer only says it may be old.
Applies to list and derived reads; refused on `.one` (a `.one` repairs only on delete, already cheap).

Two things the code needs first. Today `markStale` skips an entry whose request is running (entry-writes.ts lines
243-249), so a rename while a keystroke's search is in flight would be lost; under `.staleOnChange()` the change must
still move `staleAt`, so the landing reads behind (`Running`, entry-view.ts line 250) and asks nothing. And the
answer view hard-codes `stale: false` (entity-pages.ts line 180), so the view has no stale flag to show yet; it must
read the entry's freshness.

**D. A measured budget: `RuntimeDefaults.repairGap`.** A placed answer's next repair starts no sooner than
`repairGap` after its last one landed; changes meanwhile join the trailing refetch. An `Alarm.RepairDue` (proposed)
carries the wait, as `Alarm.CollectEntity` does. It adds a clock to list repair, which the Plan avoided so far (the
forced repair "runs with no timer"), and every Story that counts refetches would need virtual time.

### Recommendation

B now: it is a correctness fix and restores the reference app's form. C as the author's tool for search dialogs and
feeds (it composes with gap 4). D only if a bench shows a back-to-back loop in a real fixture: a new
`entities/search-storm` bench (kanban search open, board events at 1, 5 and 20 moves a second) counting search
requests per minute with A, B+C and neither. "No arbitrary limits" applies: no default until measured.

### Spec rows and invariants touched

- @spec.EntityStore R7, R8, I19; `ThreeValuedWhereAndRepair` rule 4 gains "or a `serverMatches` field changed";
  `ResponseKindTable` gains a "stale on change" column (repaired becomes marked stale; cascade none).
- I10 unchanged (a repair's response already only marks). One owner: `entity-repairs` still decides; the entry's
  `staleAt` is still written only by `entry-writes`.
- Explain: `search: server-ranked, stale on change, serverMatches(text) reads title, unaffected by position`.
  Trace: a skipped repair is `entity` evidence `RepairSkipped { answer, cause, reason: "StaleOnChange" }` (proposed),
  where O2 already wants "skips for considered answers".

### Proof

Extend kanban: Story `kanban/search-rename-enters` (a card outside the results is renamed into them; the search
repairs once) and its wrong ending `kanban/search-rename-without-fields` (today's one-argument form: the card stays
missing, `flow check` warns). Story `kanban/search-stale-on-change`: 30 board moves while the dialog is open ask zero
search requests; the answer reads stale; Refresh asks one.

### Tested against

- **Autocomplete (Algolia-style)**: `GET /search?q=` → `{ hits: [{ objectID, name }] }`; B + C; each keystroke's answer
  is its own entry, only the placed one is marked.
- **Social feed ranked by the server**: `GET /feed` → `{ posts: [{ id, likes, body }] }`; C: likes change constantly;
  the feed never reshuffles under the finger.
- **Monitoring "top 10 noisy hosts"**: `GET /hosts/top?by=errors`; A (`.unaffectedBy(["lastSeen"])`) or D if errors tick
  every second.
- **Ledger "richest accounts"**: tests/entities/ledger.ts line 67; today's behaviour is right: balance is the rank.

Prior art: TanStack Query `invalidateQueries({ refetchType: "none" })` marks stale without refetching
(<https://tanstack.com/query/latest/docs/reference/QueryClient>); RTK Query refetches only subscribed tagged queries
(<https://redux.js.org/toolkit/rtk-query/usage/automated-refetching>); SWR `mutate(key)` revalidates
(<https://swr.vercel.app/docs/mutation>); Zero advises preloading each sort order rather than refetching ranked results
(<https://zero.rocicorp.dev/docs/reading-data>). None of them knows which fields a server-side match reads; option B is
new, and possible only because Flow's conditions are data.

## Gap 2: normalizing nested responses

### What exists

- A read fills one entity: `.one(Entity)` or `.list(Entity, records)` (src/domain-entries.ts lines 215-227); its
  `DomainRead.entity` is a single `EntityMeta` (src/core/entity-meta.ts line 139).
- A write's success installs only its `.one` / `.list` entity (src/core/entity-store.ts `carriedBy`, lines 167-186);
  `confirms` applies only `Delete` instructions and drops a `Patch` or `Row` (lines 190-203).
- A listen may change several entities: `.as([Account, Tag], map)` with `Entity.row` and `Entity.delta`
  (tests/entities/ledger.ts lines 234-236; EntityStore R10, I13). So one *pushed* frame can fill two types; one
  *read* response cannot.
- `.derivedFrom` covers values the server computes from records (kanban `count`, cards-domain.ts lines 131-135).
- An operation belongs to one entry (@plan.EntityDomains O1), so two reads over one contract are refused.

### The gap, as one failing case

Chat's history page returns its authors beside the messages, as Slack's and JSON:API's do:

```json
{ "messages": [{ "id": "m1", "thread": "general", "authorId": "u1", "text": "hi", "sentAt": 1, "version": 1,
    "clientId": "" }],
  "authors": [{ "id": "u1", "name": "Ana", "avatar": "/a/u1.png", "version": 3 }],
  "before": "c2" }
```

Today the author's name is copied into every message (`ChatMessage.author`, fixtures/chat/domain/messages.ts line
14); a rename leaves each message showing the old name until its own refetch. Splitting `Author` into its own entity
needs a second contract and a second request, though the first response already held it.

### Options

**A. Existing words: one contract per entity.** `historyPage` fills messages; a new `authorsById` read fills authors
(`.list(Author)` with `where(oneOf(record.id, input.ids))`). Two requests per page, or a host-side cache in the
lookups (Effect's `Cache`) so one HTTP call serves both; that cache is user code Flow cannot see or explain.

**B. `.carries(name, Entity, records, options?)` on reads and writes.**

```ts
// Before (today: fixtures/chat/domain/messages-domain.ts lines 112-116)
history: read(historyPage)
  .list(ChatMessage, ({ output }) => output.messages)
  .where(({ record, input }) => eq(record.thread, input.thread))
  .orderBy(messageOrder)
  .pagedBy("before", ({ output }) => output.before),

// After
// NEW: carries   // existing: entity, read, list, where, eq, orderBy, pagedBy
// user-defined: ChatAuthor, historyPage, messageOrder
export const ChatAuthor = entity({
  id: "Chat/Author",
  fields: { id: Schema.String, name: Schema.String, avatar: Schema.String, version: Schema.Number },
  primaryKey: "id",
  version: "version",
});

export const HistoryPage = Schema.Struct({
  messages: Schema.Array(ChatMessage.Record),
  authors: Schema.Array(ChatAuthor.Record),
  before: Schema.NullOr(Schema.String),
});

history: read(historyPage)
  .list(ChatMessage, ({ output }) => output.messages)
  .where(({ record, input }) => eq(record.thread, input.thread))
  .orderBy(messageOrder)
  .pagedBy("before", ({ output }) => output.before)
  .carries("authors", ChatAuthor, ({ output }) => output.authors),
```

An embedded collection whose membership matters (an order's lines, a batch's intents) gives the part a condition:

```ts
// NEW: carries (with where)   // existing: entity, read, one, byKey, gone, eq, write, resource, transaction
// user-defined: Order, OrderLine, orderById, createOrder, OrdersApi
export const Order = entity({
  id: "Shop/Order",
  fields: {
    id: Schema.String,
    customer: Schema.String,
    status: Schema.Literals(["draft", "placed"]),
    version: Schema.Number,
  },
  primaryKey: "id",
  version: "version",
});

export const OrderLine = entity({
  id: "Shop/OrderLine",
  fields: {
    id: Schema.String,
    order: Schema.String,
    sku: Schema.String,
    qty: Schema.Number,
    version: Schema.Number,
  },
  primaryKey: "id",
  version: "version",
});

const OrderWithLines = Schema.Struct({ ...Order.Record.fields, lines: Schema.Array(OrderLine.Record) });

export const orderById = resource({
  id: "Shop/order",
  input: { id: Schema.String },
  output: OrderWithLines,
  key: ["id"],
  services: [OrdersApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => OrdersApi.use((api) => api.order(input)),
});

export const createOrder = transaction({
  id: "Shop/createOrder",
  input: {
    clientId: Schema.String,
    customer: Schema.String,
    lines: Schema.Array(Schema.Struct({ sku: Schema.String, qty: Schema.Number })),
  },
  output: OrderWithLines,
  key: ["clientId"],
  concurrency: "reject",
  idempotency: ["clientId"],
  services: [OrdersApi],
  commit: (input) =>
    OrdersApi.use((api) => api.create(input, { idempotencyKey: input.clientId })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

export const ShopOrders = domain("Shop", {
  order: read(orderById)
    .one(Order)
    .byKey(({ input }) => ({ id: input.id }))
    .gone("NotFound")
    .carries("lines", OrderLine, ({ output }) => output.lines, {
      where: ({ record, input }) => eq(record.order, input.id),
    }),
  createOrder: write(createOrder)
    .one(Order)
    .carries("lines", OrderLine, ({ output }) => output.lines),
});
```

Rows (proposed):

1. Install: carried records are judged like the entry's own records, at the same position and kind (plain read,
   repair, forced ask or write), by `EntityVersionJudge` and `ContestTable`.
2. Holding: the answer holds its carried records for GC (`heldRecords`) and as "holders" for the stale and contest
   rows of ResponseKindTable. Carried keys come from the entry's data through the part's extractor, as members do
   today (`answersHolding`, entity-store-context.ts lines 66-85, which must walk each part too); views read fields
   from the store, never from the entry's data.
3. Repair: a part without `where` is display data: a carried record's change repairs nothing (as "merely displaying a
   field never needs repair"); its delete drops it from the part. A part with `where` repairs the entry like an
   unordered list (rule 2): a line entering or leaving order `o1` refetches `order` (a paged entry rebuilds its
   chain). An `orderBy` option makes it rule 3. `affectsEntry` (entity-repairs.ts lines 119-130) today matches only
   deltas of the read's own entity; it gains each part's entity and condition.
4. Own answer: a response's carried enters and leaves never repair its own entry (ResponseKindTable "own answer").
5. I10: from a repair or forced ask, carried changes only mark stale.
6. The view: `Shop.order.get(snapshot, { id })` returns `{ pages, carried: { lines }, stale }`; `carried.lines` are
   record views in the part's declared order, else response order.
7. Construction: a carried entity must not be the entry's own; one name per part; a write's part may not have
   `where` (a write's success is no answer); `UncoveredReadInput` counts inputs a part's `where` reads.

**C. Automatic normalization (Apollo's style).** Every object whose shape matches an entity's key is installed.
Rejected: it is implicit, so the graph cannot know which entities an entry touches, and a nested object that only
looks like an entity would be installed.

### Recommendation

B. It is the JSON:API `included` shape made explicit, it keeps the single graph (every carried entity is declared on
the entry), and it gives writes the same power, which gap 3 needs. Fix `confirms` in the same Task: either apply
`Row` or refuse non-`Delete` instructions at construction (see "Drifts found").

### Spec rows and invariants touched

R1, I1 (carried keys only), R8 and `ThreeValuedWhereAndRepair` (a part with `where` is a list answer of its entry),
`ResponseKindTable` (carried rows follow the entry's kind), I10, I19; `EntityStepOrder` step 1 installs carried
records with the primary. No `EntityRefRows` row: `SavedEntity` and `SavedClaim` do not change.
Explain: `order: one Order by id, gone NotFound; carries lines: OrderLine where order = input.id (repairs on enter or
leave)`. Trace: carried installs share the read's `entity` evidence; a carried repair is `Repaired` with
`cause: "carried lines"`.

### Proof

Extend chat: authors carried by history pages; Story `chat/author-renamed` (a rename through a new `editProfile`
write shows on every loaded message with no history request) and its wrong ending `chat/author-renamed-old-page`
(a page asked before the rename lands after it and does not bring the old name back, I5). Shop gains the
`ShopOrders` domain (gap 3).

### Tested against

- **Explorer with batches and intents**: `GET /batches/7` → `{ id, status, intents: [{ id, batch, amount }] }`;
  `.one(Batch).carries("intents", Intent, records, { where })`.
- **Social feed**: `GET /feed` → `{ posts: [{ id, author: { id, name } }] }`; `.carries("authors", User, ({ output }) =>
  output.posts.map((p) => p.author))`.
- **Admin order form**: `POST /orders` → order with `lines`; `write(createOrder).one(Order).carries("lines", OrderLine,
  records)`.
- **Multi-tenant SaaS**: `GET /me` → `{ user, memberships: [{ workspace, role }] }`; `.one(User).carries("memberships",
  Membership, records, { where })`.

Prior art: Apollo normalizes by `__typename` and `keyFields`, and `keyFields: false` embeds
(<https://www.apollographql.com/docs/react/caching/cache-configuration>); Relay's store is keyed by record id
(<https://relay.dev/docs/guided-tour/list-data/updating-connections/>); normalizr's nested `schema.Entity`; JSON:API
compound documents (`included`, <https://jsonapi.org/format/#document-compound-documents>); TanStack DB keeps one
collection per source and joins in live queries (<https://tanstack.com/db/latest/docs/overview>); RTK Query and SWR
do not normalize. None of them repairs an embedded collection's membership; part 3's `where` does, from the
condition Flow already evaluates.

## Gap 3: dependent creates

### What exists

- No temporary ids, by design: a pending create is a memory draft the view shows apart, and membership appears when an
  answer's refetch holds the server's key (@plan.EntityDomains O1, "No temporary ids").
- Chat does exactly this: a send keeps the message as `pending` under a client id and retires the draft when a history
  page holds that client id (fixtures/chat/machines/thread.ts lines 153-161 and 293-312; `idempotency: ["clientId"]`,
  fixtures/chat/operations/writes.ts line 17).
- A success handler may commit the next write; it runs after the store's effects and sees the new base
  (EntityStore `EntityStepOrder` step 6).
- Record queues order only predicting writes on records that exist, so a create (no prediction, no record yet) joins
  none: the order between two different operations is the machine's (@plan.EntityDomains O1, "the actor decides
  whether a start runs").

### The gap, as one failing case

An admin creates an order and its two lines. The lines need the order's id, which only the server mints. Nothing in
the fixtures shows the sequence, its unknown ending (the order may exist), or the drafts while it runs.

### Options

**A. Pattern: the machine sequences the two writes (no new word).** `OrderLine` is gap 2's entity plus a
`clientId: Schema.String` field the server keeps, as chat's `ChatMessage.clientId` is.

```ts
// existing: definition, machine, Flow, transaction, resource, read, list, where, eq, unordered, write, domain,
//   outcomes, Outcome, subscribe, commit, retry
// user-defined: OrderForm, createOrderOnly, addLines, orderLines, ShopOrders, DraftLine, OrdersApi, retireLines
const DraftLine = Schema.Struct({ clientId: Schema.String, sku: Schema.String, qty: Schema.Number });

export const createOrderOnly = transaction({
  id: "Shop/createOrderOnly",
  input: { clientId: Schema.String, customer: Schema.String },
  output: Order.Record,
  key: ["clientId"],
  concurrency: "reject",
  idempotency: ["clientId"],
  services: [OrdersApi],
  commit: (input) =>
    OrdersApi.use((api) => api.createOrder(input, { idempotencyKey: input.clientId })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

export const addLines = transaction({
  id: "Shop/addLines",
  input: { order: Schema.String, clientId: Schema.String, lines: Schema.Array(DraftLine) },
  output: Schema.Struct({ lines: Schema.Array(OrderLine.Record) }),
  key: ["order"],
  concurrency: "reject",
  idempotency: ["clientId"],
  services: [OrdersApi],
  commit: (input) =>
    OrdersApi.use((api) => api.addLines(input, { idempotencyKey: input.clientId })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

export const orderLines = resource({
  id: "Shop/orderLines",
  input: { order: Schema.String },
  output: Schema.Array(OrderLine.Record),
  key: ["order"],
  services: [OrdersApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => OrdersApi.use((api) => api.lines(input)),
});

export const ShopOrders = domain("Shop", {
  lines: read(orderLines)
    .list(OrderLine, ({ output }) => output)
    .where(({ record, input }) => eq(record.order, input.order))
    .unordered(),
  createOrderOnly: write(createOrderOnly).one(Order),
  addLines: write(addLines).list(OrderLine, ({ output }) => output.lines),
});

export const OrderForm = definition({
  id: "Shop/OrderForm",
  states: ["EDITING", "CREATING", "ADDING", "DONE"],
  events: {
    Submit: { clientId: Schema.String, customer: Schema.String, lines: Schema.Array(DraftLine) },
    Retry: {},
  },
  internalEvents: {
    Created: { order: Schema.String },
    CreateUnsure: Flow.uncertain({}),
    LinesAdded: {},
    LinesUnsure: Flow.uncertain({}),
    LinesSeen: { clientIds: Schema.Array(Schema.String) },
  },
  memory: {
    clientId: Flow.initial(Schema.String, ""),
    customer: Flow.initial(Schema.String, ""),
    drafts: Flow.initial(Schema.Array(DraftLine), []),
    order: Flow.initial(Schema.String, ""),
    notice: Flow.initial(Schema.String, ""),
  },
  operations: ({ E }) => ({
    Shop: ShopOrders.outcomes({
      lines: { value: E.LinesSeen.from((lines) => ({ clientIds: lines.map((l) => l.clientId) })) },
      createOrderOnly: {
        success: E.Created.from((o) => ({ order: o.id })),
        unknown: E.CreateUnsure,
      },
      addLines: { success: E.LinesAdded, unknown: E.LinesUnsure },
    }),
  }),
});

const byClient = ({ memory }: { readonly memory: typeof OrderForm.Memory.Type }) => ({
  clientId: memory.clientId,
});

const byOrder = ({ memory }: { readonly memory: typeof OrderForm.Memory.Type }) => ({
  order: memory.order,
});

// A lines answer holding a draft's client id has the server's line for it: the draft is retired, so the view never
// shows a line twice or not at all.
const retireLines = ({
  memory,
  event,
}: {
  readonly memory: typeof OrderForm.Memory.Type;
  readonly event: typeof OrderForm.E.LinesSeen.Type;
}) => ({ drafts: memory.drafts.filter((d) => !event.clientIds.includes(d.clientId)) });

export const OrderFormMachine = machine(OrderForm, ({ S, O }) => ({
  default: S.EDITING,
  states: {
    EDITING: {
      on: {
        Submit: {
          target: S.CREATING,
          updateMemory: ({ event }) => ({
            clientId: event.clientId,
            customer: event.customer,
            drafts: event.lines,
          }),
          actions: [
            O.Shop.createOrderOnly.commit(({ event }) => ({
              clientId: event.clientId,
              customer: event.customer,
            })),
          ],
        },
      },
    },
    CREATING: {
      on: {
        // The lines are sent only once the server has minted the order's id.
        Created: {
          target: S.ADDING,
          updateMemory: ({ event }) => ({ order: event.order }),
          actions: [
            O.Shop.addLines.commit(({ event, memory }) => ({
              order: event.order,
              clientId: `${memory.clientId}/lines`,
              lines: memory.drafts,
            })),
          ],
        },
        // The order may exist: a retry re-sends under the same idempotency key, so it is never made twice.
        CreateUnsure: { updateMemory: () => ({ notice: "not sure the order was created" }) },
        Retry: { actions: [O.Shop.createOrderOnly.retry(byClient)] },
      },
    },
    ADDING: {
      activities: [O.Shop.lines.subscribe(byOrder)],
      on: {
        // The success installs the lines and repairs the placed lines answer (a write's success acts as a frame).
        LinesAdded: { target: S.DONE },
        LinesSeen: { updateMemory: retireLines },
        LinesUnsure: { updateMemory: () => ({ notice: "not sure the lines were added" }) },
        Retry: { actions: [O.Shop.addLines.retry(byOrder)] },
      },
    },
    DONE: {
      activities: [O.Shop.lines.subscribe(byOrder)],
      on: { LinesSeen: { updateMemory: retireLines } },
    },
  },
}));
```

The drafts show apart (memory) until a lines answer holds their client ids, exactly as chat retires a pending
message (fixtures/chat/machines/thread.ts lines 153-161); between the success and that answer's repair the view shows
the drafts, never nothing. No line is ever predicted into a list (C1).

**B. One request: the server creates both** (`POST /orders` with lines, as in gap 2's `createOrder` with
`.carries`). Preferred whenever the API offers it: one Attempt, one unknown, no half-made order.

**C. A dependency word (`O.Shop.addLines.commit(select, { after: O.Shop.createOrderOnly })`).** Rejected: it
moves workflow (which
event starts what, what an unknown means for the second write) out of the machine into the domain, against
@plan.EntityDomains O1 ("the operation and the machine own workflow").

### Recommendation

A as the documented pattern, B where the API allows (needs gap 2). No new word. Client-generated ids (a UUID the view
puts in the event, as chat's `clientId`) are allowed when the server accepts them as keys; they are not temporary ids,
since the server keeps them, but the child still waits for the parent's success unless the server defers its foreign
key check.

### Spec rows and invariants touched

None change. The Story exercises `EntityStepOrder` step 6, `RecordQueueTable` (a create joins no queue) and the
unknown rows of `MarkTable` through a create.

### Proof

Extend shop with `ShopOrders` and `OrderForm`. Story `shop/order-with-lines` (order then lines; drafts shown until the
lines land) and its wrong endings `shop/order-create-unsure` (the create's answer is lost: no line is sent; Retry
sends the create once more under the same key and the server answers with the same order) and
`shop/order-lines-refused` (the lines fail: the order stays, the drafts stay, a notice shows).

### Tested against

- **Admin order form**: order, then lines; A, or B with `POST /orders` carrying lines.
- **Explorer: a batch and its intents**: `POST /batches` then `POST /batches/:id/intents`; A; B if the API takes intents
  inline.
- **Social: a post with an uploaded image**: upload, then `POST /posts { mediaId }`; A; the upload is a call, the post a
  write.
- **Multi-tenant: create a workspace, then invite**: `POST /workspaces` then `POST /workspaces/:id/invites`; A.

Prior art: Apollo replaces a temporary id in `optimisticResponse` with the server's
(<https://www.apollographql.com/docs/react/performance/optimistic-ui>); Relay creates `client:` ids
(<https://relay.dev/docs/guided-tour/list-data/updating-connections/>); Replicache and Zero ask for client-generated ids
(<https://doc.replicache.dev/concepts/how-it-works>, <https://zero.rocicorp.dev/docs/mutators>); Hasura takes nested
inserts in one mutation (option B's server side). Flow keeps no temporary ids (C1), so the machine's sequence is the
whole answer.

## Gap 4: large lists

### What exists

- `pagedBy(input, next)`, `O.x.more`, `hasMore` (cards, history and statement reads; cards-domain.ts lines 125-130).
- A paged repair rebuilds pages 1 to P in one slot and publishes the chain at once, serving the old chain stale; it
  settles early on a `null` cursor; a matching change mid-rebuild restarts it (`RepairChainTable`, R8, I11).
- Pages are resource entries with their own `gcTime`; records are held while an answer holds them and collected after
  `entityGcTime` (src/core/entity-collect.ts lines 14-47; EntityStore Q1).
- Conditions with `lte` / `gt` on an input exist (transfers' search, statement-domain.ts lines 160-169).

### The gap, as two failing cases

1. **New items above.** Chat's history is an ordered list of the thread. A pushed new message enters it: today its
   frame is an `Entity.delta` without `thread`, so the record goes from absent (no) to maybe, a membership change
   (entity-repairs.ts lines 59-70), and the whole chain is rebuilt. With 20 pages loaded, each new message costs 20
   sequential requests (the trailing refetch merges a burst, not a steady chat).
2. **Shifting offset pages.** A feed paged by offset (`?page=2`) gets an insert at the top between two `more` calls;
   page 2 now starts with page 1's last post. `answerView` shows both pages as landed and does not de-duplicate keys
   (src/core/entity-pages.ts lines 140-181), so the post shows twice.

### Options

**A. Pattern for "new items above": an anchored pair of reads (no new word).** The history is anchored at `asOf`;
newer messages are a second, small list. Every message is a definite yes in exactly one of the two, so a new message
repairs only `newer`, and the view shows "3 new messages" from `newer`'s length.

```ts
// existing: resource, read, list, where, and, eq, lte, gt, orderBy, pagedBy, listen, as, covers, row
// user-defined: historyPage, newerMessages, asOf, ThreadMessagesApi
export const HistoryAt = Schema.Struct({
  thread: Schema.String,
  asOf: Schema.Number,
  before: Schema.NullOr(Schema.String),
});

export const historyPage = resource({
  id: "Chat/historyPage",
  input: HistoryAt.fields,
  output: HistoryPage,
  key: ["thread", "asOf", "before"],
  services: [ThreadMessagesApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => ThreadMessagesApi.use((api) => api.page(input)),
});

export const newerMessages = resource({
  id: "Chat/newer",
  input: { thread: Schema.String, asOf: Schema.Number },
  output: Schema.Array(ChatMessage.Record),
  key: ["thread", "asOf"],
  services: [ThreadMessagesApi],
  staleTime: "30 seconds",
  gcTime: "1 minute",
  lookup: (input) => ThreadMessagesApi.use((api) => api.since(input)),
});

history: read(historyPage)
  .list(ChatMessage, ({ output }) => output.messages)
  .where(({ record, input }) => and(eq(record.thread, input.thread), lte(record.sentAt, input.asOf)))
  .orderBy(messageOrder)
  .pagedBy("before", ({ output }) => output.before),
newer: read(newerMessages)
  .list(ChatMessage, ({ output }) => output)
  .where(({ record, input }) => and(eq(record.thread, input.thread), gt(record.sentAt, input.asOf)))
  .orderBy(messageOrder),
// The frame carries the condition fields, so a new message is a definite no for `history`.
pushed: listen(chatMessagesStream)
  .as([ChatMessage], (frame) =>
    ChatMessage.row({
      id: frame.id,
      thread: frame.thread,
      author: frame.author,
      text: frame.text,
      sentAt: frame.sentAt,
      version: frame.seq,
      clientId: frame.clientId,
    }),
  )
  .covers(({ record, input }) => eq(record.thread, input.thread)),
```

```ts
// existing: machine, subscribe, more, refetch   // user-defined: Join, ShowNewer, asOf
// Thread's memory gains `asOf: Flow.initial(Schema.Number, 0)` and its events
// `Join: { asOf: Schema.Number }` and `ShowNewer: { asOf: Schema.Number }`.
const anchored = ({ memory }: { readonly memory: typeof Thread.Memory.Type }) => ({
  thread: memory.thread,
  asOf: memory.asOf,
  before: null,
});

const since = ({ memory }: { readonly memory: typeof Thread.Memory.Type }) => ({
  thread: memory.thread,
  asOf: memory.asOf,
});

READY: {
  activities: [
    O.Chat.history.subscribe(anchored),
    O.Chat.newer.subscribe(since),
    O.Chat.pushed.subscribe(byThread),
  ],
  on: {
    Older: { actions: [O.Chat.history.more(since)] },
    // The view sends the newest `sentAt` it shows in `newer`: the history re-anchors there and starts from page 1.
    ShowNewer: { updateMemory: ({ event }) => ({ asOf: event.asOf }) },
  },
},
```

`asOf` comes from outside the core (the view's clock at Join, as `clientId` does), because the core reads no clock.
Clock skew between the view and the server costs at most a repair, never a lost message: `lte` and `gt` split every
`sentAt` into exactly one list, and each list repairs on its own enters. The API must honour `asOf` on both calls; a
server that ignores it returns a message in both lists, which the view shows as the server said (C1), and audit mode
reports it as `HiddenFilter` (@plan.EntityDomains O4).

**B. De-duplicate keys across one chain's pages.** A key on two landed pages of one chain shows once, on the page
that landed last (the newer server word on its place), with `entity` evidence `PageOverlap { answer, key }`
(proposed); no repair is started, so a server whose pages keep shifting cannot loop. C1 holds: both pages are server
answers; the view shows a record once instead of twice. It does not fix the opposite shift: a delete the client never
hears moves a record past a page boundary, and only a refetch from page one (`O.x.refetch`) or keyset cursors show
it again.

**C. Windowing: `.pagedBy(input, next, { keep: n })`.** An answer keeps at most `n` loaded pages; loading past them
drops the pages farthest from the last loaded, and the chain's first page moves with them, so a repair rebuilds only
the window. It needs a movable chain start (today the first page is always the input with a `null` cursor,
entity-pages.ts lines 85-108) and keyset cursors (an offset window shifts). Deferred until measured.

### Recommendation

A now as the documented pattern, with a Story; B as a small rule (it fixes a visible bug for offset APIs). Defer C:
add a bench `entities/deep-history` (100 loaded pages, a new message a second, with and without A) and decide C from
it. Monitoring logs that only append are not entities: a stream into memory (`delivers: "every"`) or a resource fits
them; entities pay off for shared records that change.

### Spec rows and invariants touched

A: none (it uses `ThreeValuedWhereAndRepair` as written; the chat fixture's `pushed` mapping changes from `delta` to
`row`). B: R1 view rule and `RepairChainTable` (an overlap starts nothing); explain unchanged, trace gains
`PageOverlap`. C: R8, I11 and `RepairChainTable` (a window chain), `pagedBy`'s explain line `paged by before, keeps
10 pages`.

### Proof

Extend chat: Story `chat/new-messages-above` (20 pages loaded; 5 pushed messages ask 5 `newer` requests at most and no
history request; ShowNewer re-anchors) and its wrong ending `chat/new-message-without-thread` (a frame without `thread`
is a maybe for both lists and rebuilds the history chain: the evidence names the cause). For B, a search fixture page
overlap Story over an offset API.

### Tested against

- **Social feed ("show 12 new posts")**: `GET /feed?before=` and `GET /feed?since=`; A.
- **Chat history**: `GET /threads/:t/messages?before=`; A (the Story).
- **Monitoring log tail**: `GET /logs?after=seq` plus a socket; not entities: a stream into memory.
- **Admin orders table with offset pages**: `GET /orders?page=3`; B; keyset cursors when the API has them.

Prior art: Relay connections insert with `@prependEdge` / `@appendEdge`
(<https://relay.dev/docs/guided-tour/list-data/updating-connections/>); Apollo's offset `merge` places items by index
(<https://www.apollographql.com/docs/react/pagination/core-api>); TanStack Query's `maxPages` caps stored pages and
refetches them in order (<https://tanstack.com/query/latest/docs/framework/react/guides/infinite-queries>). Relay's
prepend is a client-built insert, which C1 forbids; option A gets the same view from two server answers.

## Gap 5: permissions "leave"

### What exists

- A list refetch that omits a record removes it from that answer: membership is the server's
  (@plan.EntityDomains O1, "A read that omits the record ... removes it from that answer").
- `.gone(tag)` on a `.byKey` read turns that failure into a tombstone at the read's position, version none
  (src/core/entity-judge.ts lines 412-436). A position tombstone leaves every list view at once (the view drops
  tombstoned records, entity-pages.ts lines 155-160), a non-list reference reads `EntityDeleted`, and a read asked
  after it brings the record back (`resurrects`, entity-judge.ts lines 134-143), so a re-grant works.
- A version-less `Entity.delete` in a listen tombstones by position the same way (entity-listen.ts line 185).
- A tenant switch changes the inputs (`eq(record.account, input.account)`, statement-domain.ts line 154; dispatch
  desk's key includes `workspaceId`); old answers are unplaced and their records collected after `entityGcTime`.
  Disposal clears every record (`disposeEntityStore`).

### The gap, as two failing cases

1. **A revoked list keeps showing.** Ana is removed from board b1 while its column is open. The column's refetch
   answers `Forbidden`; a failure other than `.gone` reaches no other answer and keeps the previous chain, stale with
   the failure (`RepairChainTable`, failed row). Ana still sees every card, marked stale.
2. **A versioned delete blocks the re-grant.** Modelling the revoke frame as `Card.delete({ id }, { version })`
   leaves a versioned tombstone that refuses the same card at that version (I5) until `entityGcTime`; re-adding Ana
   to b1 shows an empty column.

A third case is a drift, not a design gap: a role downgrade that hides `salary` sends rows without it, but only
`Entity.row` clears omitted optional fields (entity-listen.ts lines 195-200); a read response never does, though the
Plan says a `.one` answer "is whole in row's sense". The old salary stays visible.

### Options

**A. Existing words (the pattern).** One tag on the record read, version-less deletes for pushed revokes, and the
machine invalidates on a revoke event:

```ts
// existing: read, one, byKey, gone, listen, as, delta, delete, covers, invalidate
card: read(cardById)
  .one(Card)
  .byKey(({ input }) => ({ id: input.id }))
  .gone("Forbidden"),
boardEvents: listen(boardEvents)
  .as([Card], (event) =>
    event.kind === "hidden"
      ? Card.delete({ id: event.cardId }) // version-less: a read asked later brings it back
      : Card.delta({ id: event.cardId }, { column: event.column, revision: event.seq }),
  )
  .covers(({ record, input }) => eq(record.board, input.board)),
```

It loses `NotFound` (one tag only) and leaves case 1 open.

**B. `.gone` takes several tags, and `.gone(tag)` on a list read empties the answer.**

```ts
// Before (today: cards-domain.ts lines 118-130)
card: read(cardById)
  .one(Card)
  .byKey(({ input }) => ({ id: input.id }))
  .gone("NotFound"),
cards: read(columnCards)
  .list(Card, ({ output }) => output.cards)
  .where(({ record, input }) => and(eq(record.board, input.board), eq(record.column, input.column)))
  .orderBy(cardOrder)
  .pagedBy("cursor", ({ output }) => output.nextCursor),

// After
// CHANGED: gone takes one tag or a list   // NEW: gone on a list read
// existing: read, one, list, byKey, where, and, eq, orderBy, pagedBy
card: read(cardById)
  .one(Card)
  .byKey(({ input }) => ({ id: input.id }))
  .gone(["NotFound", "Forbidden"]),
cards: read(columnCards)
  .list(Card, ({ output }) => output.cards)
  .where(({ record, input }) => and(eq(record.board, input.board), eq(record.column, input.column)))
  .orderBy(cardOrder)
  .pagedBy("cursor", ({ output }) => output.nextCursor)
  .gone("Forbidden"),
search: read(searchCards)
  .list(Card, ({ output }) => output)
  .where(({ record, input }) =>
    and(eq(record.board, input.board), serverMatches(input.text, [record.title])),
  )
  .unaffectedBy(["position"])
  .gone("Forbidden"),
```

```ts
// existing: definition, machine, outcomes, invalidate   // user-defined: AccessLost, NoAccess, openedId
// ColumnCards gains the event `AccessLost: {}` (from the board socket's actor stream), the memory
// `openedId: Flow.initial(Schema.String, "")` set on Open, and `failure: { Forbidden: E.NoAccess }` on
// `cards`, `search` and `card` in its outcomes.
on: {
  // The socket says Ana lost the board: ask the server again; each Forbidden empties or tombstones what it answers.
  AccessLost: {
    actions: [
      O.Cards.cards.invalidate(({ memory }) => ({ board: memory.board, column: memory.column })),
      O.Cards.search.invalidate(({ memory }) => ({ board: memory.board })),
      O.Cards.card.invalidate(({ memory }) => ({ id: memory.openedId })),
    ],
  },
  NoAccess: { updateMemory: () => ({ notice: "you no longer have access to this board" }) },
},
```

Rows (proposed): a list read's `.gone` failure is a placing answer with no records: its entry (a paged entry, its
whole chain) holds no keys, at the read's position; the records it held leave it as a leave of the read's kind
(ResponseKindTable); no tombstone is written, because no record was said to be gone, only this answer. The machine
hears the failure unchanged. Records no answer holds any more start their `entityGcTime` clock.

Risk: an answer leaves only by its own server answer. One entry has one request in flight, so its pre-revoke response
can land only before the Forbidden one, and lands behind (the invalidation moved `staleAt`); it shows, marked stale,
until the trailing request empties it. Another answer (search) that was never asked again keeps its old data until it
is: the machine must invalidate every answer the revoke reaches, and a record the `.one` read tombstoned stays hidden
from every answer whose request started before the tombstone (`resurrects`, by position).

**C. A store-wide revoke instruction (`Card.revoke(where)` in a listen).** Drops every matching record without a
tombstone. Rejected for now: "maybe" records (fields not carried) have no definite answer, so it would either invent
a removal or ask everything; option B gets each removal from the server's own answer.

### Recommendation

B, plus fixing the whole-row drift (a read whose records decode with the entity's `Record` is whole: an omitted
optional field becomes absent, as `Entity.row` does; a read over `Entity.pick` stays partial). Document the trap:
never model a revocation as a versioned delete. Sign-out stays a Runtime disposal.

### Spec rows and invariants touched

R8 and `RepairChainTable` (a `.gone` list failure is a placing empty answer, not the failed row); `ResponseKindTable`
(`.gone` on a list is a leave of the read's kind; it tombstones nothing); I5 unchanged (no versioned tombstone);
R1 whole-row rule for reads. `domain()` construction: `.gone` on a list no longer needs `.byKey`
(GoneWithoutKey keeps its meaning for `.one`). Explain: `cards: ordered list, gone on Forbidden (empties)`; trace: the
leave is `entity` evidence `AnswerGone { answer, tag }` (proposed), with no `Repaired`.

### Proof

Extend kanban: Story `kanban/board-access-revoked` (the column's and the search's refetches answer Forbidden: every
card leaves both; the opened card's refetch answers Forbidden and it reads `EntityDeleted`; a notice shows) with wrong
endings `kanban/revoked-page-in-flight` (a page asked before the revoke lands first: it shows stale, never fresh,
and the trailing request empties the column), `kanban/revoke-search-not-asked` (a machine that invalidates only the
column: the search keeps the cards, and the trace says why) and `kanban/access-regranted` (a read asked after the
re-grant shows the cards at the same revision: no versioned tombstone blocks them). A ledger Story for the whole-row
fix: an account read that omits an optional field reads it absent.

### Tested against

- **Multi-tenant SaaS, role removed**: `GET /workspaces/w1/tickets` → 403; socket `{ kind: "membership", removed }`; B.
- **Chat, removed from a channel**: `GET /threads/t1/messages` → 403; B on `history`; the thread machine leaves.
- **Admin with field-level roles**: `GET /employees/e1` without `salary`; whole-row fix.
- **Explorer with private batches**: `GET /batches/7` → 404 for others; `.gone(["NotFound", "Forbidden"])`.

Prior art: Replicache's pull patch removes keys with `del` and `clear` and keeps no tombstone
(<https://doc.replicache.dev/reference/server-pull>, not re-fetched this round); Zero applies read permissions on the
server as query filters (<https://zero.rocicorp.dev/docs/permissions>; how a revoked row leaves the client is not stated
there); Apollo's `cache.evict` plus `cache.gc` removes objects with no refetch of active queries
(<https://www.apollographql.com/docs/react/caching/garbage-collection>); TanStack DB's query collection removes rows a
refetch no longer returns (<https://tanstack.com/db/latest/docs/collections/query-collection>). Option B is the TanStack
DB behaviour, with the empty answer coming from the server's failure tag.

## Drifts found

Each is a defect against the Plan or the reference app, found while reading; none is fixed here.

1. `serverMatches` lost its record-field argument (reference ticket.domain.ts line 63; src/domain-where.ts line 141).
   Gap 1 option B.
2. A read's records never clear an omitted optional field; the Plan says a `.one` answer is whole
   (@plan.EntityDomains O1; entity-listen.ts lines 195-200 are the only clearing). Gap 5.
3. A write's `confirms` applies only `Delete` and silently drops `Patch` and `Row` (entity-store.ts lines 199-203).
   Either apply `Row` or refuse the others at construction. Gap 2.
4. `alsoChanges` (Plan O1) has no builder or core path (no match under src/). Out of these gaps' scope; worth a
   question of its own.
5. I1 says an answer stores only ordered keys, cursor and freshness; the entry keeps the whole output and re-derives
   its records (entity-store-context.ts line 73). Views read fields from the store, so nothing shows twice, but the
   saved entry duplicates record fields. Either the Spec row or the code is wrong.
6. A domain answer's `stale` is always `false` (entity-pages.ts line 180), and `markStale` skips a running entry
   (entry-writes.ts lines 243-249), though the Plan says a request started before an affecting change is stale on
   arrival. Gap 1 option C needs both.

Also by the code, not yet by a Story: chat's `pushed` frame lacks `thread`, so every pushed message rebuilds the
loaded history chain (gap 4, case 1).

## Where a sync engine plugs in

Entities are client coherence, not a sync engine. A sync engine (Zero, TanStack DB with ElectricSQL, Replicache) would
feed the store as a listen source (its change stream mapped to `Entity.row` and version-less `Entity.delete`) or answer
reads as a resource's lookup. It never writes the store directly, so versions, tombstones and repair stay Flow's.

## Sidecar log

- Fixture survey: accepted the gap 1, 4 and 5 citations (re-read each); changed "ledger.ts:220-225 fills several
  types" to a multi-record write of one entity; rejected `ThreadSummary` as nesting evidence (a separate read);
  changed `search/machines/pager.ts:40` to offset-paging UI evidence, not entity paging. It wrote an empty temporary
  file outside the repository against its read-only brief.
- Spec and Plan survey: accepted; corrected that the rows live in `EntityStore.spec` and that `revisit.md` sits in
  `references/proposals/`.
- Prior-art research: accepted with changes: Zero's and Replicache's revocation behaviour marked unverified; added
  TanStack Query `refetchType: "none"`, JSON:API `included` and Hasura nested inserts from the docs named above.
- Adversary (12 findings, each re-read in the code): accepted and folded: gap 3's drafts cleared on success left a
  gap with no lines shown (now retired when the lines answer holds their client ids); `.staleOnChange()` was lost on
  a running entry and the view has no stale flag (drift 6, preconditions in gap 1 C); carried parts need
  `answersHolding` and `affectsEntry` to walk them (rows 2 and 3); the I1 claim about keys only (drift 5); the
  anchored pair needs the API to honour `asOf` (audit names it); de-duplication cannot fix a skipped record (limit
  stated); gap 5's opened card and search were never asked again (now invalidated, search has `.gone`); the citation
  of `unaffectedBy` lines. Changed: "an older page lands after the empty answer" cannot happen for one entry (one
  request in flight); it lands first and behind, now a stated Risk and a Story. Rejected: none.

## Open questions

1. Q1 `serverMatches(input, fields)`: A restore the field list and warn on the one-argument form (recommended);
   B require the field list; C keep today's form and document the missed entry.
2. Q2 Search and feed cost: A `.staleOnChange()` now and a bench before any budget (recommended); B `.staleOnChange()`
   and `RuntimeDefaults.repairGap` together; C neither, document `.unaffectedBy`.
3. Q3 Nested responses: A `.carries(name, Entity, records, { where? })` on reads and writes (recommended); B reads
   only; C keep one contract per entity.
4. Q4 Dependent creates: A pattern plus shop Stories, no new word (recommended); B a dependency word on `commit`.
5. Q5 Large lists: A the anchored pair as a pattern, page de-duplication now, windowing after a bench (recommended);
   B windowing now; C pattern only.
6. Q6 Permission leave: A `.gone` with several tags and on list reads, plus the whole-row fix (recommended); B the
   pattern only; C a store-wide revoke instruction.
7. Q7 `confirms` and `alsoChanges` drifts: A fix `confirms` in the gap 2 Task and open a question for `alsoChanges`
   (recommended); B fix both now.

## Suggested place in the P5 Order

One Task, "Entity domains round 2", after @task.V3.T138 (lazy features and hydrate, which install records) and before
@task.V3.T30 (React bindings), so the bindings read the final answer shape (`carried`, `stale`). Inside it, the
correctness items first (Q1, the whole-row fix, Q7), then `.gone` (Q6), `.carries` (Q3), `.staleOnChange()` (Q2) and
the Stories for the patterns (Q4, Q5), with the two benches before any budget or windowing decision.
