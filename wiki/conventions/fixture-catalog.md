---
convention fixture-catalog
description Lists the fixture apps, their machines and journeys, the migration steps that add features, and scenarios.
---
# Fixture catalog

**What it is:** the fixture apps. For each app it gives the machines, operations and journeys, the features each one
adds and at which migration step, and the scenarios with the real tests they copy. After the apps come what changes
in today's fixtures, the migration plan in Task order, and the Task text that must change. The rules for a fixture
(additive growth, folder layout, manifest, the `S`, `L` and `E` codes) are in @convention.fixtures.

**Decided** [decided: user 2026-11-17]:
- 16 fixtures, each growing by new machines around the old ones: `shop`, `cells`, `lanes`, `sync`,
  `transfers`, `sign-in`, `session`, `command-palette`, `number-input`, `player`, `wizard`, `search`, `home`,
  `kanban`, `chat` and `draft`.
- `pay` became the folder `shop/`, its Story ids `shop/…`; machine and persisted ids stay (the user, 2026-11-17,
  Q16 B; built by @task.V3.T86). `cells` and `lanes` stay their own fixtures.
- The toaster, menu and combobox live in `kanban`, the tree in `draft`, and the token input in `chat`.
- `subroutine` and `whenAbandoned` are built by @task.V3.T57.
- Source review: `fixture-catalog-review`, and the `fixture-catalogue` it replaced (both deleted; full text:
  `git show 3a84b878:wiki/plans/flow/references/proposals/<file>`); check: the fixture catalog check (deleted, its
  findings applied here; `git show 3a84b878:wiki/plans/flow/references/proposals/2026-11-17-fixture-catalog-check.md`).

**This page is a task list.** Each scenario is a checklist item. At its close, the lead of each Task marks every
item in the fixtures its step names, so the next agent starts from what is left:

- built: tick the box and end the item with "built: Story id", once its Story or sample runs and was red before
  the build;
- left: keep the box open and end the item with "left: `@task.V3.Tn`, needs the feature" when it uses a feature a
  later Task builds; anything buildable
  with features that exist is this Task's and is never left;
- an unmarked item in a step's fixtures fails that Task's close, and its review checks every "left" reason.

A lead takes every item marked left for its Task, then the items its step adds, and corrects a row the build
proves wrong.

**Scenarios are best-guess guidance.** The items and their linked tests are a starting point, not a contract. The
lead reads the linked tests, aims for proper coverage of its step's features, and is free to add scenarios, reshape
or split an item, or replace one with a better case: for example giving a load item its numbers and what must hold
under it, or adding a combined-stress case. Each change is written back here as an item, so the list stays the
record of what is covered.

**Sources** are local clones in `codebases/` (`ai`, `tus-js-client`, `hydrogen`, `tldraw`, `ui-sdk`, and `phoenix`,
which is the kamp.us app), linked at the end of this page. Each local test name below was matched at its file and
line on 2026-11-17, and each sentence says only what the test shows. A public URL marks a source with no local copy;
those are **not checked here**. A scenario with no real source says "no source" and follows its Plan rule.

## Coverage matrix

A view of the "Features by step" lists in the App blocks below; regenerate it from them, never edit a cell alone.
A cell is `U` (used today) or the migration step that adds the feature to that app; `.` means the app doesn't use
it. Steps 9 (browser), 10 (CLI) and 17 (Story words) add no feature, so no cell shows them.

`pa` shop · `ce` cells · `la` lanes · `sy` sync · `tr` transfers · `si` sign-in · `se` session · `cp` command-palette ·
`ni` number-input · `pl` player · `wz` wizard · `sr` search · `ho` home · `kb` kanban · `ch` chat · `dr` draft

| Feature (API name)                                                           | pa  | ce  | la  | sy  | tr  | si  | se  | cp  | ni  | pl  | wz  | sr  | ho  | kb  | ch  | dr  |
| ---------------------------------------------------------------------------- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| compound `states`                                                            | 1   | .   | .   | .   | .   | .   | .   | .   | U   | U   | 2   | .   | U   | .   | 4   | .   |
| `S.X.history`, `history.child`, `S.previous.history`                         | 1   | .   | .   | .   | .   | .   | .   | .   | .   | U   | 2   | .   | .   | .   | .   | .   |
| `Flow.input` value-named actors                                              | 1   | .   | .   | 1   | U   | .   | U   | .   | .   | U   | .   | .   | .   | 2   | 4   | 4   |
| `Flow.private`                                                               | .   | .   | .   | 1   | .   | 1   | .   | .   | .   | U   | .   | .   | .   | .   | .   | .   |
| guards, `deny`, `check`                                                      | 1   | .   | .   | U   | .   | U   | .   | U   | U   | .   | 2   | 4   | .   | .   | .   | .   |
| `trait`                                                                      | U   | .   | .   | U   | .   | .   | .   | .   | .   | .   | .   | U   | U   | .   | U   | U   |
| `whenAbandoned`                                                              | U   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | U   | U   |
| `subroutine` with exits                                                      | U   | .   | .   | .   | U   | U   | .   | .   | .   | .   | U   | .   | .   | .   | .   | .   |
| `.each({ of, max, by })`                                                     | U   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | U   | U   | U   | U   |
| `.resumable()`                                                               | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | U   | U   | .   | U   |
| raise into copies                                                            | U   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | U   | U   | .   | .   |
| `schedules` with `armOn`                                                     | U   | .   | .   | U   | U   | U   | .   | .   | U   | U   | U   | .   | U   | .   | .   | .   |
| declared `key`, `pausedBy`, `restartOn`; placed `keys`, `paused`, `disarmOn` | .   | .   | .   | 2   | .   | .   | .   | .   | .   | .   | .   | .   | U   | 8   | 4   | 4   |
| an Effect `Schedule` as `schedule`                                           | .   | .   | .   | 2   | .   | .   | .   | .   | .   | .   | .   | .   | U   | .   | 4   | .   |
| `props`, `onProps`                                                           | .   | .   | .   | .   | .   | .   | .   | 5   | 6   | .   | .   | 5   | .   | 8   | .   | .   |
| `emits`, `onEmit`                                                            | .   | .   | .   | .   | .   | 3   | .   | 3   | 6   | .   | 3   | 5   | .   | 3   | .   | .   |
| `Flow.context`, `onContext`, `C.slot.change`                                 | 1   | .   | .   | .   | 1   | 1   | U   | 1   | .   | .   | .   | .   | 2   | 2   | 4   | 4   |
| `ContextCycle`, `MissingContextProvider`                                     | .   | .   | .   | .   | .   | .   | 1   | .   | .   | .   | .   | .   | 2   | 15  | 4   | .   |
| `ConflictingActorRef`, duplicate `.each` key, missing service                | 1   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | 4   | .   | 2   | .   | .   |
| `createActor`, `disposeActor`                                                | .   | .   | .   | .   | 1   | .   | .   | 5   | 6   | .   | .   | 4   | .   | 2   | 8   | 8   |
| `useActor` with `props`, `useOnEmit`, `useNow` (React)                       | .   | .   | .   | .   | .   | U   | .   | U   | U   | .   | .   | U   | .   | U   | U   | .   |
| `send(ref, event)`                                                           | 1   | .   | .   | 1   | .   | .   | .   | .   | .   | 1   | .   | .   | .   | 8   | .   | .   |
| a deep mailbox, no ending lost                                               | .   | .   | 1   | .   | .   | .   | 1   | .   | .   | .   | .   | .   | .   | .   | 4   | .   |
| `forget`, `unsettledWrites`                                                  | U   | .   | .   | U   | U   | 1   | .   | .   | .   | .   | .   | .   | .   | .   | .   | 4   |
| `CleanupFailed`, `HoldForgotten`, `UnboundLane`                              | U   | .   | .   | U   | U   | U   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   |
| `late` handlers, `LateMayNotLeave`                                           | 4   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | 4   | .   | .   | .   | 4   |
| `resource`, `O.x.lookup`                                                     | U   | .   | .   | U   | 1   | .   | .   | .   | 6   | .   | 4   | 4   | 4   | 4   | 4   | 4   |
| `O.x.subscribe`, `staleTime`, `gcTime`, `O.x.refetch`                        | 4   | .   | .   | .   | 4   | .   | 4   | .   | .   | .   | .   | 4   | 4   | 4   | 4   | .   |
| resource `subscribe.each`                                                    | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | 4   | 4   | 4   | .   | 8   |
| `placeholder({ previous, input })`                                           | .   | .   | .   | .   | 4   | .   | .   | .   | .   | .   | .   | 4   | .   | 4   | .   | .   |
| `O.x.setData`, `O.x.invalidate`, `O.x.clear`                                 | 4   | .   | .   | .   | 4   | .   | 4   | .   | .   | .   | .   | 4   | .   | .   | .   | .   |
| `optimistic` values on a read                                                | 4   | .   | .   | .   | 4   | .   | 4   | .   | .   | .   | .   | .   | .   | .   | 4   | .   |
| `reject`, `NotSent { Rejected }`                                             | U   | U   | .   | U   | U   | U   | .   | U   | .   | .   | 4   | .   | .   | .   | 4   | .   |
| `latest`, `Superseded`                                                       | 1   | .   | U   | .   | .   | .   | .   | .   | 6   | .   | .   | .   | 2   | 2   | .   | 4   |
| `serialize`, a deep queue, no ending lost                                    | .   | .   | 1   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | 4   | 4   | .   |
| `concurrency: "cancel"`                                                      | .   | .   | U   | .   | .   | .   | .   | .   | .   | U   | .   | .   | .   | .   | .   | 4   |
| `O.x.cancel`, `NotSent { Cancelled }`; `CancelMissed` built (`lanes`)        | U   | U   | .   | .   | U   | U   | .   | .   | .   | .   | .   | .   | .   | .   | .   | 4   |
| endings, `Flow.uncertain`, `unknown`                                         | U   | U   | U   | U   | U   | U   | .   | U   | .   | U   | 4   | .   | U   | 2   | 4   | 4   |
| Attempts: `O.x.retry`, `retryable`, `StillUnknown`                           | U   | .   | U   | .   | U   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | 4   |
| `NotSent { Restored }`, `unknown { Restored }`                               | U   | .   | .   | .   | U   | .   | .   | .   | .   | .   | .   | .   | .   | .   | 4   | .   |
| `StorageRefused`, `NoPersistence`                                            | U   | .   | .   | .   | U   | .   | 1   | .   | .   | .   | .   | .   | .   | .   | .   | U   |
| `NotSent { OldVersion }` (cut: @plan.Pending D42)                            | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   |
| `NotSent { Disposed }`, `unknown { Disposed }`                               | .   | 1   | .   | .   | U   | .   | .   | .   | .   | .   | .   | .   | .   | .   | 4   | .   |
| `notSent:`, `otherwise`, `Flow.ignore`, mapper `Defect`                      | 1   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | 4   | .   | 2   | .   | .   |
| canonical keys, `InvalidKey`, `KeyOmitsInput`                                | .   | .   | U   | .   | 1   | .   | .   | .   | .   | .   | .   | 4   | .   | .   | .   | .   |
| `progress`                                                                   | .   | .   | .   | .   | 4   | .   | .   | .   | .   | .   | .   | .   | .   | .   | 4   | 4   |
| `previous` holds, `O.x.previous` (cut: @plan.Pending D42)                    | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   |
| `idempotency`                                                                | 4   | .   | .   | .   | 4   | .   | .   | .   | .   | .   | .   | .   | .   | .   | 4   | .   |
| `guarded`                                                                    | .   | .   | .   | .   | 12  | .   | .   | .   | .   | .   | .   | .   | .   | 12  | 12  | .   |
| owed endings, quarantine                                                     | U   | .   | .   | .   | U   | .   | .   | .   | .   | .   | .   | .   | .   | .   | 4   | 4   |
| `stream` `delivers: "every"`, `position`, `catchUp`                          | .   | .   | .   | .   | 11  | .   | .   | .   | .   | .   | .   | .   | .   | 11  | 11  | 11  |
| `delivers: "latest"`, `Feed.callback`, `dropAt`                              | .   | .   | .   | 11  | .   | .   | .   | .   | .   | 11  | .   | .   | 11  | .   | 11  | .   |
| `reconnect`, `idleTime`, `Flapping`, `ReleaseOverdue`                        | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | 11  | .   | 11  | 11  |
| `Feed.live` proof, `missed` (`Unproven`, `Lost`, `Reset`)                    | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | 11  | .   | 11  | 11  |
| `Feed.multiplex`, `DuplicateSession`, `UnplacedStream`                       | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | .   | 11  | 11  | 11  | .   |
| `entity`, `domain`, `read(...).list`/`.one`/`.byKey`                         | .   | .   | .   | .   | 12  | .   | .   | .   | .   | .   | .   | .   | .   | 12  | 12  | .   |
| `predicts`, repair, `basedOn`                                                | .   | .   | .   | .   | 12  | .   | .   | .   | .   | .   | .   | .   | .   | 12  | 12  | .   |
| `.gone` tombstones                                                           | .   | .   | .   | .   | 12  | .   | .   | .   | .   | .   | .   | .   | .   | 12  | 12  | .   |
| `pagedBy`, `more`                                                            | .   | .   | .   | .   | 12  | .   | .   | .   | .   | .   | .   | .   | .   | 12  | 12  | .   |
| `persist`, restore, reload                                                   | U   | U   | U   | .   | U   | 1   | U   | U   | .   | .   | U   | .   | U   | 2   | 4   | 4   |
| release versions, saved-shape reset, migration                               | .   | .   | .   | 7   | 7   | 7   | .   | .   | .   | .   | 7   | .   | .   | 7   | .   | 7   |
| multi-tab ownership (Web Lock, second tab)                                   | 14  | .   | .   | .   | .   | .   | 14  | .   | .   | .   | .   | .   | .   | .   | .   | 14  |
| storage failures: corrupt, quota, slow read, non-durable                     | U   | .   | .   | .   | .   | .   | 1   | .   | .   | .   | .   | .   | .   | .   | .   | U   |
| Runtime per scope, `dispose`                                                 | U   | .   | .   | U   | U   | .   | 1   | .   | .   | .   | .   | .   | .   | .   | 4   | 4   |
| lazy entries `{ id, load }`, adoption, dormant records                       | .   | .   | .   | .   | .   | .   | U   | .   | .   | .   | U   | .   | .   | U   | .   | .   |
| `EntryMismatch`, a failed load, a send to an unadopted entry                 | .   | .   | .   | .   | .   | .   | U   | .   | .   | .   | U   | .   | .   | U   | .   | .   |
| server rendering, hydration                                                  | 18  | .   | .   | .   | .   | .   | 18  | .   | .   | .   | .   | 18  | .   | 18  | .   | .   |
| `DehydrateCommitInFlight`, `DehydrateUnsettled`, `Hydration*`                | 18  | .   | .   | .   | .   | .   | 18  | .   | .   | .   | .   | 18  | .   | 18  | .   | .   |
| `inspect`, `trace.export`/`trace.import`, sinks, redaction                   | 16  | .   | .   | .   | 16  | 16  | .   | .   | .   | .   | .   | .   | 16  | .   | 16  | .   |

Context forms the rows above stand for (@task.V3.T107 builds them; each has a Story and an edge-value sample):

- **Pass-through:** `Flow.context(Cart.M.items)`; the slot takes the field's Schema and its provider.
- **Derived, several reads:** `Flow.context(Schema.Number, { reads: { lines: Cart.M.items, coupon: Cart.M.coupon },
  select })`; recomputed only when one of its reads changed; a `reads` mixing two providers is refused.
- **State read:** `Flow.context(AuthSession.S.SIGNED_IN)` (boolean) and `Flow.context(Pay.state)` (the state's name).
- **`.change` with `when`:** `C.count.change({ when: (current, previous) => previous === undefined || current >
  previous, event: E.Bumped })`; `previous` is undefined for a first good value after a failed select (Turn R22),
  built: `slots/alert-selected`, `slots/alert-failed` in `tests/actors/context-slots.test.ts`.
- **`.change` with a payload:** `C.count.change({ event: E.Bumped.from((count) => ({ count })) })`.
- **`when` using `{ memory }`:** `when: (current, previous, { memory }) => current > memory.limit`.

## Fixtures

Notation in App blocks:
- **shared** is an app actor (`actorRef`); **local** is a `createActor` actor.
- `◂ X` means a part of `X` (by `.each`, a trait or a `subroutine`).
- `⇢ ctx` provides context; `⇠ ctx` consumes it. Every consumed context has its provider in the same app.
- **R** is a `resource`, **T** a `transaction`, **S** a `stream`.
- "(have)" marks a machine or operation that exists today and stays as it is; `(step n)` marks when a new one comes.

Scenario sources use the reference links at the end of the page, with a line number and the test name as written.

### shop (the app `shop`, once `pay`)

A storefront: product page, cart and checkout, grown around today's checkout. Source: Shopify Hydrogen's cart;
Stripe's 3-D Secure flow (<https://docs.stripe.com/payments/3d-secure>, not checked here).

- **Machines:**
  - `Checkout/Pay` (have), shared per cart. It stays as it is.
  - `Shopper` (step 1), shared, ⇢ `shopper`.
  - `Cart` (step 1), shared, named by shopper, ⇠ `shopper`. From step 2, `CartLine` ◂ `Cart` via `.each`.
  - `Cart` ⇢ its item count and whether it waits on the cart service (`count`, `busy`).
  - `CartBadge` (step 1), shared, ⇠ `cart`: the item count as context, bumping on each change.
  - `CartPulse` (@task.V3.T107), shared, ⇠ `cart`: the mini-cart's lines (pass-through) and the count the shopper
    sees, edits included before the service answers (derived from `lines` and `wanted`); pulses on a larger count
    (`when`) and shows every count (a payload). Beside `CartBadge`, which counts answered items only.
  - `CheckoutFlow` (step 1), shared per cart, ⇠ `shopper`. Its steps are address → shipping → pay under `history`;
    ⇠ `count` and `busy` from `Cart`, and ⇠ `payment`: `Checkout/Pay`'s state, which ends the flow at PAID. Its
    `PayWith` sends `CardChosen` then `PayRequested` to `Checkout/Pay` (one event and one handler added: the product
    pays from its pay step). From step 2,
    `AddressForm` is a trait on its address step and `ThreeDSecure` a `subroutine` in its pay step.
  - `Subscription` (step 1), shared, persisted: a weekly box; each week its schedule's `Due` sends `CardChosen` then
    `PayRequested` to its renewal's `Checkout/Pay`. It reads nothing of that Pay, so the send table's persisted rows
    have a target that can end, be forgotten or be disposed (`CheckoutFlow` binds its Pay as context, a use).
  - `ProductPage` (step 18), local, server rendered.
- **Operations:**
  - R: `intentStatus` (have), `orderForCart` (have), `product` (step 4), `cart` (step 4), `addressLookup` (step 4).
  - T: `pay`, `placeOrder`, `voidAuthorization` (have, `reject`); `addLine` (step 1; `idempotency` by line id from
    step 4); `setQuantity` (step 1, `latest` per line key).
- **Journeys:**
  1. Browse: R `product` → T `addLine` → `CartBadge` shows the line.
  2. Edit: quantity edits on one line, `latest` per line.
  3. Checkout: address (R `addressLookup`) → shipping → Back → `Checkout/Pay` pays → unknown → R `intentStatus` →
     T `placeOrder` → `invalidate` R `orderForCart`.
  4. Challenge: `ThreeDSecure` opened, closed, or reloaded mid-challenge.
  5. Two tabs: a second tab pays the same cart.
- **Features by step:**
  - **used today:** `schedules` with `armOn` (`Checkout/Pay`'s recheck schedule); `resource`, `O.x.lookup` (R
    `intentStatus`, `orderForCart`); `reject`, `NotSent { Rejected }` (T `pay` (`busyRefused`)); `O.x.cancel`, `NotSent
    { Cancelled }`, `CancelMissed` (built in `lanes`; `Checkout/Pay` voids); endings, `Flow.uncertain`, `unknown`
    (`Checkout/Pay`); Attempts: `O.x.retry`, `retryable`, `StillUnknown` (`Checkout/Pay` checks again); `NotSent {
    Restored }`, `unknown { Restored }` (`lostConfirm`, `unreadOwed`); owed endings, quarantine (`Checkout/Pay`);
    `persist`, restore, reload (`Checkout/Pay`); `forget`, `unsettledWrites` (`leaveWhilePaying`, the renewal's Pay
    forgotten); Runtime per scope, `dispose` (sign-out); `CleanupFailed`, `HoldForgotten`, `UnboundLane`
    (`sessionCloseFails`, `forgottenRetiredAuthorization`, `unsurePayRemoved`).
  - **step 1:** compound `states` (`CheckoutFlow`'s address, shipping and pay steps); `S.X.history`, `history.child`,
    `S.previous.history` (Back into `CheckoutFlow`'s shipping step restores its sub-step); `Flow.input` value-named
    actors (`Cart`, named by shopper); guards, `deny`, `check` (`CheckoutFlow` checks the cart isn't empty);
    `Flow.context`, `onContext`, `C.slot.change` (`Cart` and `CheckoutFlow` ⇠ `shopper`); `ConflictingActorRef`,
    duplicate `.each` key, missing service (a second `Cart` ref with another shopper, refused); `send(ref, event)`
    (`CheckoutFlow` and `Subscription` send `CardChosen` and `PayRequested` to `Checkout/Pay`); `latest`, `Superseded`
    (T `setQuantity`, `latest` per line key); `notSent:`, `otherwise`, `Flow.ignore`, mapper `Defect` (T `addLine` maps
    `notSent:` to a line error).
  - **step 2:** `trait` (`AddressForm` on `CheckoutFlow`'s address step); `subroutine` with exits (`ThreeDSecure` in
    `CheckoutFlow`'s pay step); `.each({ of, max, by })` (`CartLine` ◂ `Cart`); raise into copies ("clear cart" raised
    into `CartLine`s).
  - **step 4:** `whenAbandoned` (`AddressForm` ends R `addressLookup` when the step is left); `late` handlers,
    `LateMayNotLeave` (`CheckoutFlow` hears a late `addressLookup` ending); `O.x.subscribe`, `staleTime`, `gcTime`,
    `O.x.refetch` (R `product`, R `cart`); `O.x.setData`, `O.x.invalidate`, `O.x.clear` (`invalidate` R `orderForCart`
    after `placeOrder`); `optimistic` values on a read (T `addLine` and `setQuantity` on R `cart`); `idempotency` (T
    `addLine` keyed by line id).
  - **step 13:** `StorageRefused`, `NoPersistence` (quota refuses a checkout write); storage failures: corrupt, quota,
    slow read, non-durable (quota at checkout; a slow read). built: `shop/quota-at-checkout`, `shop/booting-tab-adds`.
  - **step 14:** multi-tab ownership (Web Lock, second tab) (a second tab pays the same cart).
  - **step 16:** `inspect`, `trace.export`/`trace.import`, sinks, redaction (card details redacted in the checkout
    trace). Red in `fixtures/shop/inspection.ts` (`shop/card-redacted`, `Shop/CardEntry` in its own app
    `shop/cards`, so no checkout Story or sample changes before the build; the build may fold it into the shop app).
  - **step 18:** server rendering, hydration (`ProductPage`); `DehydrateCommitInFlight`, `DehydrateUnsettled`,
    `Hydration*` (a request rendered while `addLine` is in flight (`DehydrateCommitInFlight`)).
  - **Runtime and boot guards (@task.V3.T173, built):** in `fixtures/shop/stories/guards.ts`: a build whose
    `Shop/Shopper` is `persist: false` under the saved cart (`shop/session-shopper`, NonDurableContextProvider); a
    release naming carts by owner and currency (`shop/cart-old-identity`, OldVersionActor); a saved `CartLine` copy
    lacking `variantId` (`shop/line-missing-input`, RestoreMissingInput). Left: samples, a load Story, a second app.
- **Scenarios:**
  - **Server data (@task.V3.T115; built, `tests/hydration`, Stories in
    `fixtures/shop/stories/hydration.ts`):** the header's `MiniCart` (shared) and R `cart` rendered on the
    server (`headerServerSetup`), and the checkout's draft (`storeServerSetup`). `ProductPage` is not built: the
    header carries every cell a product page would. No source.
    - [x] The header opens with the server's line, fresh, no client read. built: `shop/hydrated-header`.
    - [x] A quick add on the wire, a read in flight, a live closed mini cart, equal age: the client's wins. red:
      `shop/header-over-pending-add`, `shop/header-over-read-in-flight`, `shop/header-live-wins`,
      `shop/header-equal-age`.
    - [x] The server's younger cart replaces an older client read. built: `shop/header-younger-server`. A prefetched
      payload older than the client's read keeps the client's cart (`hydrate(label)`). built: `shop/header-older-payload`.
    - [x] A payload applied twice does nothing. built: `shop/header-twice`.
    - [x] An add in flight at capture (`DehydrateCommitInFlight`) and a read past the bound (`DehydrateUnsettled`,
      the kanban row's code, carried here). built: `shop/hydrated-add-in-flight`, `shop/hydrated-unsettled`.
    - [x] A saved draft beats the server's blank checkout at reload. built: `shop/draft-over-server`.
    - [x] Another build's memory is `HydrationIncompatible` (the search row's code, carried here); a build that
      only added a prop and an emit applies. built: `shop/header-incompatible`, `shop/header-titled`.
    - [x] The wallet named by a sensitive member number is omitted whole. built: `capture.test.ts`.
  - **The Hydrate boundary (@task.V3.T116; built, `tests/hydration/boundary/`):** the store header's views
    (`fixtures/shop/header-view.tsx`: `StoreHeader`, `CartButton`, `LaterCart`, `CartPeek`, `PricesAsOf`) over
    `shop/server-closed-header`'s payload. No source.
    - [x] The header hydrates closed with no mismatch though the client's cart is open and full, then shows it open
      (Hydration R16). built: "the header hydrates as closed".
    - [x] A lookup no payload carries, and the prices' time, match on both sides. built: "a lookup no ancestor
      payload carries", "the header's prices show the capture time".
    - [x] A cart button in the header's commit shows the server's closed cart (R15); a discarded render applies
      nothing; outside a provider, `HydrateOutsideProvider`. built: "a cart button in the same commit", "a render
      React discards", "a Hydrate outside any FlowProvider".
    - [x] The cart shown ten seconds later is still closed: after ready, before ready, in Strict Mode; unmounted
      with no consumer it ends (R17). built: the four in `hold.test.ts` on the header.
    - [x] The cut lists the payload, the cart inserted and held, then not held (R18). built: "the header's payload
      lists the mini cart".
    - [x] A server-rendered page with an add in flight (step 18): the client's open cart with its own add on the
      wire wins, gains no use and is not inserted; the server's add is reported, never sent (R17). built: "the
      client's open cart, kept by its own add on the wire".
    - [x] A reload with an add on the wire wakes the saved cart unheld while the payload's checkout is held by a
      hydrate use (R17). built: "the cart woken from its saved record". The mini cart saves nothing, so the saved
      winner under `Hydrate` is session's org (below).
    - [x] The header remounted with its payload after the cart ended shows the server's closed cart (R9 replay).
      built: "the header remounted with its payload". A younger saved org wins on replay. built: "a younger saved
      record still wins on replay".
    - [x] Applied after the cart button subscribed, the payload gives way to the client's open cart (R16). built:
      "applied after the cart button subscribed".
    - [x] No boundary above the prices: a placeholder on both sides, then the client's time (R16). built: "with no
      boundary, prices show their placeholder". Nested boundaries read the nearest payload (R16). built: "the
      layout's org name and the page's own".
    - [x] The live mini cart that won a navigation is not held (R17). built: `shop/header-live-wins` (a guard).
  - **Guard port (@task.V3.T128, routed from @task.V3.T109; red at requirements,
    `tests/pending/shop/courier.test.ts`):** `AddressForm` asks `allowed` (`Flow.optional(Flow.guard({ text }))`)
    before taking a typed line; `CheckoutFlow` fills it with its courier's 35-character limit. No source.
    - [x] The checkout refuses a 36-character line: the whole typing turn is refused and the form keeps its line.
      built: `shop/courier-line`.
    - [ ] The filling reads the checkout's own memory: with express chosen, its courier takes 30 characters. red:
      `shop/courier-express`.
    - [ ] Unfilled, the optional guard allows; the fragment Story's `guards(answers)` stand-in can refuse. red:
      `shop/address-form-alone`.
  - [x] **Fragments (@task.V3.T109, built):** `AddressForm` on ADDRESS hands
    its line back when the step is left, `shop/address-draft`; `ThreeDSecure` is a state beside PAY (`CHALLENGE`, not
    inside PAY: PAY is a leaf older records name), `shop/challenge-passed`, `-declined`, `-timed-out`, `-back` (the
    wrong ending), `-cart-emptied` (S6 with a challenge open), `-reloaded` (E8); `CardForm`, a root trait paying by card, whose
    listed cancel does not fire when the tab closes, `shop/payment-tab-closed`. `CartLine` copies over the cart's lines (a
    record by line id: `.each({ of: "lines", max: 200 })`, one copy per key): `shop/clear-cart` (clear cart, the
    fold), `shop/clear-many-lines` (S2 × 201 with E4 past max, the clear under a held answer), `shop/lines-reloaded`.
    Samples `shop-fragments`; registered in its manifest.
  - **Mini cart (slice T21; registered by @task.V3.T123):** `MiniCart`, R `cart` (the carts server gains a
    `cart` endpoint), T `quickAdd`; tests in
    `tests/shop/mini-cart.test.ts`.
    - [x] `shop/switch-carts` (the left switching-carts item below), `shop/refused-add-removed`,
      `shop/failed-add-during-load` (the failed-change item), `shop/stale-snapshot` (the stale-snapshot finding).
      built: @task.V3.T123.
    - [x] `shop/add-shown-at-once` (the add-at-once item), `shop/stale-overlapping-adds` (stale overlapping add
      answers; adapts [cart-transactions.test.ts:253][hy-tx] to two adds), read on the cart's row (`value` fires
      on confirmed data only), and `shop/closed-add-unsure` (a live optimistic layer holds its entry). built:
      @task.V3.T123. Registered with samples `shop-mini-cart` (@task.V3.T123).
  - **Context forms** (@task.V3.T107; tests in `tests/shop/context.test.ts`):
    - [x] Usual: pass-through, derived, `when`, payload; an equal count silent, a declined change still the
      baseline. `shop/pulse-adds`. Copies [cart-tracker.test.ts:358][hy-track] "publishes product_added_to_cart
      ... when quantity increases".
    - [x] L5: 64 edits while the first answer is held. built: `shop/stress-pulse-burst` (bench, stress).
    - [x] S1 × 3 with S9 at the mini-cart: silent after the reload. built: `shop/pulse-reloaded`. E8: a reload after a
      lost add answer. `shop/pulse-reload-mid-add` (a guard; green on the signature).
    - [x] E3: 1,000 lines, the `largePulse` builder. S7: a slot of two providers, a reaction nothing handles, the
      `mixedProviderPulse` and `unhandledPulse` builders. Samples `shop-pulse`: E1, E6.
  - **Usual:**
    - [x] Checkout with an unsure charge, a recheck, then an order. Source: Stripe's flow, not checked. built:
      `shop/lost-confirm`, `shop/usual`.
    - [x] The checkout steps with Back into shipping's last step, ending when the checkout's Pay is paid. No source.
      built: `shop/checkout-steps`.
    - [ ] An add shows a line at once. Copies [cart.test.ts:4535][hy-cart] "empty cart: optimistic placeholder line
      appears immediately on add". left: @task.V3.T21, needs `optimistic` values on R `cart`.
  - **Load:**
    - [x] L5: three quick clicks on one line with the first on the wire: the middle one Superseded, the first and last
      sent, nothing left pending (`latest` queues, never aborts). Copies [cart.test.ts:1500][hy-cart] "rapid clicks
      abort prior request, only last executes". built: `shop/quantity-clicks`.
    - [x] L1 × 64 carts under L3 (have: `seededStress`, `long`). built: `shop/stress-36`, `shop/long`,
      `shop/stress-many-shoppers`.
  - **Structure:**
    - [x] S1: `Shopper` → `Cart` → `CartBadge`, with S9 at the badge, under L3. built: `shop/chain`.
    - [x] S1 and S9 through `CartLine`. built by @task.V3.T109 (its Story is in this block\'s fragments item), with `.each`.
    - [x] S2: 1,000 `CartLine`s under L5, with "clear cart" raised. built by @task.V3.T109 (its Story is in this block\'s fragments item), with `.each` and raise into
      copies.
    - [x] S3: 64 shoppers under L3. built: `shop/stress-many-shoppers`.
    - [x] S6 × {flow first, shopper forgotten, reloaded}. built: `shop/flow-first`, `shop/shopper-forgotten`,
      `shop/reloaded-mid-add`.
    - [x] S6 cart first, refused `BlockedByDependents` while the badge and flow are bound (Actors R20, Stories R3).
      built: the `cartFirst` builder.
    - [x] Start order (Actors R28; @task.V3.T105): dependents, a wave's consumers, graces judged in one step and
      the Runtime's disposal, each oldest first. No source. built: the `cartFirst` builder,
      `shop/sign-out-mid-checkout`, `shop/flow-alone`.
    - [x] A held order answering in a state whose guard denies it publishes its lane change (@plan.Machines.O3). No
      source. built: `shop/order-denied-late`. A refused ending kept an hour on with no reload
      (@plan.Operations.O3). No source. built: `shop/busy-kept-an-hour`.
    - [x] S6: a checkout flow bound after its cart has a line begins: inverted (Turn R12; its mirror's baseline is
      silent, Turn R22), owner @task.V3.T57. built: `shop/flow-bound-late`.
    - [x] S6 with a challenge open. built by @task.V3.T109 (its Story is in this block\'s fragments item), with `subroutine` (`ThreeDSecure`).
    - [x] S7: a second `Cart` ref with another shopper, refused `ConflictingActorRef` (Actors R5, Stories R3). built:
      the `conflictingCart` builder.
    - [ ] S7: a duplicate `.each` key, repaired with its evidence, never refused (Changes Instances): left: @task.V3.T109, needs `.each` over the cart's lines. A missing service at boot: left:
      @task.V3.T21, needs boot to refuse an operation whose service is missing.
    - [ ] Switching carts cancels the old cart's in-flight refresh. Copies [cart.test.ts:1949][hy-cart] "hydrating a
      different cart cancels in-flight authoritative revalidation". left: @task.V3.T21, needs R `cart` with
      `O.x.subscribe`.
    - [x] The same cart ensured twice is one incarnation with its lines. Copies [cart.test.ts:673][hy-cart] "no-ops when
      same cart ID already hydrated". built: `shop/same-cart-twice`.
  - **Edges:**
    - [x] E1: the empty cart before any add. Copies [cart.test.ts:717][hy-cart] "returns EMPTY_CART_STATE before
      hydration". built: `shop/browse` ("empty").
    - [x] Quantity 0 removes the line. Copies [cart.test.ts:951][hy-cart] "decrease to zero routes to remove (quantity:
      0)". built: `shop/quantity-zero`; 0 and negative quantities in the `shop` samples.
    - [x] E4: 1,000 lines and one past the cart's `max`. built by @task.V3.T109 (its Story is in this block\'s fragments item), with `.each({ max })`.
    - [x] E5: the retry delay at 0, 2^31 − 1 and 2^31 ms. built: `shop/busy-edges`. At −1 (have: `busyRefused`) it is
      refused today; Turn R14 counts it as 0 once @task.V3.T57 moves that check.
    - [x] E7: an owed record of a newer format (have: `unreadOwed`). E8: a reload mid-charge and mid-add. built:
      `shop/unread-owed`, `shop/lost-confirm`, `shop/reloaded-mid-add`.
    - [x] E8: a reload mid-challenge. built by @task.V3.T109 (its Story is in this block\'s fragments item), with `subroutine` (`ThreeDSecure`).
  - **Combinations:**
    - [ ] A change that fails while the first load is in flight restores the loaded cart. Copies
      [cart.test.ts:5971][hy-cart] "restores the loaded cart after a change that fails while the first load is in
      flight". left: @task.V3.T21, needs R `cart`.
    - [x] Context with persistence and lanes. built: `shop/reloaded-mid-add`, `shop/chain`.
    - [x] Quota at checkout (step 13): the full store refuses the payment's attempt, nothing is charged, and the
      card is charged once when paid again. built: `shop/quota-at-checkout` (green at requirements: the feature
      existed). Two tabs (step 14): left:
      @task.V3.T27, needs multi-tab ownership. A server-rendered page with an add in flight (step 18): built by
      @task.V3.T116 (the Hydrate boundary above).
    - [x] A slow read (step 13): a second tab's load waits behind the first tab's held write; an add and the saved
      line's new quantity made there before it boots reach its cart after the restored line, in order (Host R18).
      built: `shop/booting-tab-adds` (`fixtures/shop/stories/boot-queue.ts`). The same tab reloaded while they wait
      boots with the saved line alone, no add made twice (I31). built: `shop/booting-tab-reloaded`.
    - [x] `CheckoutFlow` sends `CardChosen` and `PayRequested` to `Checkout/Pay`. No source. built:
      `shop/checkout-sends` (Actors R16).
    - [x] The send table's persisted rows through `Subscription`'s renewal: kept by work in flight, ended and restored
      (work in flight, then the grace), restored with a held unknown delivered first, never created, forgotten, a
      record that does not decode, ending with an unwritten change the next incarnation holds, being disposed. No
      source. built: `shop/renewal-busy-pay`, `shop/renewal-ended-pay`, `shop/renewal-unsure-pay`,
      `shop/renewal-unopened-pay`, `shop/renewal-forgotten-pay`, `shop/renewal-damaged-pay`,
      `shop/renewal-ending-pay`, `shop/renewal-disposing-pay` (Actors R16, I14).
    - [ ] A send to a persisted actor while the Runtime boots, queued. left: @task.V3.T99, needs a persisted sender
      owed an ending at boot.
    - [ ] A send to a lazy entry not adopted, dropped NotAdopted. left: @task.V3.T48, needs lazy entries.
  - [x] **Variety:** a full checkout (`shop/checkout-steps`) against `cells`' one-click (`cells/usual`); a guest shopper
    (`shop/guest-browse`) against a signed-in one (`shop/browse`). built.
  - **Findings:**
    - [x] A refused add removes only its own line. Copies [cart-transactions.test.ts:210][hy-tx] "removes only a
      rejected unkeyed add transaction" and [cart.test.ts:4583][hy-cart] "empty cart add: optimistic line removed on
      reject". built: `shop/refused-add-alone`.
    - [x] One line's request never aborts another's. Copies [cart-transactions.test.ts:378][hy-tx] "does not let one
      keyed line abort an unrelated line" and [cart.test.ts:1530][hy-cart] "cross-line independence: line A mutation
      does not cancel line B". built: `shop/independent-lines`.
    - [x] A failing line rolls back alone. Copies [cart.test.ts:1579][hy-cart] "concurrent rollback: failing line A does
      not clobber line B". built: `shop/failing-line-alone`.
    - [ ] A stale snapshot never brings back a removed line. Copies [cart.test.ts:1630][hy-cart] "concurrent removes: a
      stale out-of-order snapshot does not resurrect removed lines". left: @task.V3.T21, needs R `cart`: each
      `setQuantity` answer carries only its own line, so step 1 has no whole-cart snapshot to go stale.
    - [ ] Stale overlapping add answers merge only their own lines. Copies [cart-transactions.test.ts:253][hy-tx]
      "merges only add-owned lines from stale overlapping add responses". left: @task.V3.T21, needs R `cart` with
      `optimistic` values.
    - [x] Checkout waits for the cart to settle. Copies [cart-tracker.test.ts:543][hy-track] "ignores pending cart state
      until the cart settles", reshaped: `Begin` is denied `CartBusy` while a line waits. built:
      `shop/waits-while-busy`.
    - [x] A quantity never answered (lost, its write refused) or answered for a line the server no longer holds
      clears its wish, so checkout can begin. No source. built: `shop/quantity-lost`, `shop/quantity-not-saved`,
      `shop/removed-line-answer`.
    - [ ] The checkout's trace waits for the cart to settle. left: @task.V3.T49, needs `inspect` sinks.
    - [x] Records under cart names this release cannot read (an owner that is a number, a name with an extra field)
      are quarantined and reported at the boot, and no cart starts under them (Restore R5). No source. built:
      `shop/unreadable-name`.
    - [x] Owed records under names no ref gives (a local `~` name with its actor record, an empty name, a broken
      escape, spaces that do not name themselves back) wake no cart (Restore R5, WriteAhead I3). No source. built:
      `shop/odd-record-names`; the same shapes are failures in `bank-planned-edges`, so stress runs draw them.
    - [x] Records whose key and content disagree (the main cart's record under a local key and the guest's key,
      an owed record naming it under a local key and a key that does not round-trip, one kind's text under another
      kind's prefix): the main cart restores its own line and hears no ending it never made (Restore R5). No
      source. built: `shop/borrowed-records`; owed records under another identity's key are failures in
      `bank-planned-edges`.
    - [x] A context consumer restored by a reload publishes once (Turn I9). built: `shop/browse` with a reload that
      attaches nothing.
  - **Runtime life** (@task.V3.T99; each test is an `it.fails` until its feature is built):
    - [x] A payment the shop has not taken is listed by `unsettledWrites` for a close warning, and nothing once it
      answers (Actors R26). No source. built: `shop/leave-while-paying`.
    - [x] A payment SDK session that fails to close when the services are released at sign-out: CleanupFailed
      (Actors R23). No source. built: `shop/session-close-fails`, port fake `ShopFakeSessionCloseFails`.
    - [x] Disposal order, S1 × 3 and S2 (shopper, cart, badge, flow and Pay all open at sign-out): each identity's
      terminal evidence comes consumers before providers (Inspection O3); then S9, a reload reopening only the badge,
      restores its cart and shopper and nothing else. No source. built: `shop/sign-out-mid-checkout`.
    - [x] An unsure payment whose checkout was removed is reported UnboundLane at each of two boots, then bound once
      adopted (Actors R20; Runtime O6). No source. built: `shop/unsure-pay-removed`.
    - [x] E7: forgetting the renewal's Pay drops an authorization an earlier release held, with HoldForgotten, and
      the next boot neither reports nor keeps it (Actors R21). No source. built: `shop/forgotten-retired-authorization`.
    - [x] Finding: with a batch out, a disposed Pay whose record did not decode drops a send NoRecord, and an ensure
      starts it fresh unreported (Actors R20). No source. built: `shop/renewal-disposing-damaged-pay`.
    - [ ] A Pay disposed while its intent-status check is out, whose abort hook throws: a read is released when its
      actor ends, so no ref is quarantined; the checkout opens again and the failure is reported once, naming the
      checkout and its read (Actors R23; Operations R8, R9; corrected 2026-11-25: the row said quarantined, which
      @task.V3.T123's release rule replaced). No source. red: `shop/status-check-cleanup-dies`
      (`tests/shop/cleanups.test.ts`), owner @task.V3.T100.
    - [x] `runPromise` from a host (Actors R27). built: `tests/actors/run-promise.test.ts`, over the public route
      (the Runtime API rule, @task.V3.T97 Q2): no Story word calls it.
    - [ ] CleanupFailed under load: L1 × 16 unsure checkouts, each check's abort hook dying or failing, then the
      session's close: one CleanupFailed per cleanup, the services' last. red: `shop/stress-many-checks-cleanups-fail`
      (`tests/shop/cleanups.test.ts`). Step samples offering `disposeRuntime` over the failing port fakes, as a new
      set beside shop's: left for the build, owner @task.V3.T100.
    - [x] HoldForgotten under L4 with retired holds: one per hold, three boots after. built:
      `transfers/forgotten-retired-holds` (in `tests/transfers/releases.test.ts`).

  - **Tabs (@task.V3.T112; Host R5, R6, R17, I11):**
    - [x] Back twice on PAY while the store is slow, then close: `abort` reopens at PAY, `land` at the method, never at
      the slot (Host T7). built: `shop/back-twice-close-abort`, `shop/back-twice-close-land`.
    - [x] A second tab looks again (`inTab`): its own cart, neither loaded nor saved. built:
      `shop/second-tab-looks-again`. Three tabs at checkout, the second owning after its reload. built:
      `shop/three-tabs-checkout`.

### cells

A one-click checkout: a client-side cell over pay's body. Kept as it is. Source: no source.

- **Machines:** the cell (have, id `Checkout/Pay` in its own app).
- **Operations:** pay's `pay` contract (have), with `AbortPay`.
- **Journeys:** 1. One click: pay → abort or succeed.
- **Features by step:**
  - **used today:** `reject`, `NotSent { Rejected }` (the cell's pay body); `O.x.cancel`, `NotSent { Cancelled }`,
    `CancelMissed` (built in `lanes`; `AbortPay`); endings, `Flow.uncertain`, `unknown` (the cell); `persist`,
    restore, reload (the cell).
  - **step 1:** `NotSent { Disposed }`, `unknown { Disposed }` (the cell disposed mid-pay).
- **Scenarios:**
  - [x] Usual, `long` and `seededStress` (have). built: `cells/usual`, `cells/long`, `cells/stress-56`.
  - [x] S6 disposed under L3: a charge on the wire past the disposal's bound ends unknown Disposed, and one never sent
    ends NotSent Disposed. built: `cells/disposed-on-wire`, `cells/never-sent-disposed`. Past the bound the
    disposal's write is not made, so the reload hears the head's unknown Restored once (Actors R23). A never-sent
    charge whose disposal's write lands is heard NotSent Disposed after the reload (Records I12, the user's Q2).
    built: `cells/never-sent-disposed-landed`. With the store held until the tab dies no write carries the NotSent,
    so the reload hears unknown Restored once (`cells/never-sent-disposed`, Actors R23).
  - [x] S6 reloaded under L3: a charge on the wire at a reload ends unknown Restored. built: `cells/reloaded-on-wire`.
  - [x] E1: an empty cart and intent id. built: `cells/empty-ids`.
  - [x] E3: an intent id (the key of `pay`) as a long key round-trips, timed on the bench (no key size bound,
    Pending D24 (merged; text at accf8012d)). built: `cells/long-key` (100,000 characters).

### lanes

A sync client whose three remotes differ only in lane policy. Kept as it is. Source: no source.

- **Machines:** `Lanes/latest`, `Lanes/serialize`, `Lanes/cancel` (have); `Lanes/paged` (step 1), whose lane key
  holds a page number (T `sync-page`, `serialize`).
- **Operations:** T `sync` under each policy (have).
- **Journeys:** 1. Commit: rapid commits under each policy.
- **Features by step:**
  - **used today:** `latest`, `Superseded` (`Lanes/latest` (`stressDisplacedPastItems`)); `concurrency: "cancel"`
    (`Lanes/cancel` (`displacedOnWire`)); endings, `Flow.uncertain`, `unknown` (every `Lanes/*`); Attempts: `O.x.retry`,
    `retryable`, `StillUnknown` (every `Lanes/*` retry); canonical keys, `InvalidKey`, `KeyOmitsInput` (long keys;
    canonical forms added at step 1); `persist`, restore, reload (persisted lanes).
  - **step 1:** a deep mailbox, no ending lost (events well past the old scale to one `Lanes/*` actor); `serialize`, a
    deep queue, no ending lost (`Lanes/serialize` well past the old 64 queued).
  - **step 7:** release 2 changes the `sync` key: the old-key lane is carried and other keys send. `NotSent {
    OldVersion }` and `previous` holds: cut: @plan.Pending D42.
  - **Operations claims (@task.V3.T172):** `Lanes/pushes`, a push queue (`serialize` per repository) that keeps the
    unsure push's Attempt (`push.Attempt`) and gives up from its notice with `O.push.cancel(key, { attempt })`; an
    optimistic remote head (R `Git/remote-head`); `check` of a dismiss names `NotInState`; `remoteHead.get`. Red in
    `fixtures/lanes/pending/pushes.ts`: a stale give-up after promotion, after a reload, with another key, with
    nothing left; a stop on the wire keeps the head; the head read passively. Left: samples and a load Story.
- **Scenarios:**
  - [x] **Usual and load:** `usual`, `seededStress`, `nearBound` (12 queued) (have). built: `lanes/usual`,
    `lanes/stress-36`, `lanes/stress-near-bound`.
  - [x] **Load:** L2: a head and a queue well past the old 64 commits under `serialize`, every one ending, timed on the
    bench.
    built: `lanes/serialize-deep` (1,000 queued). Events to one actor well past the old 1,024, none refused, no
    ending lost, doubled or made up: a runtime test over `lanesSetup`, since a Story's send runs its turn before the
    next. built: `tests/lanes/lanes.test.ts` (20,000 sends).
  - [x] **Structure:** S3: one key under two actors, under L3. built: `lanes/one-key-two-actors`. S6 × {disposed,
    reloaded} with queued, held and running commits of several keys. built: `lanes/disposed-with-work`,
    `lanes/reloaded-with-work`. L3: a head answering inside the disposal's bound promotes nothing
    (@plan.Runtime.O6). No source. built: `lanes/answered-while-disposing`.
  - [x] **Edges:** E3: long keys and strings (`longCommit`, a million characters, timed), in the stress
    samples; `Unencodable` (have).
    built: `lanes/stress-36` and the stress samples.
  - [x] **Keys** (corrected: Operations O1 says "Unicode spelling matters"): one name in NFC and decomposed forms names
    two lanes. built: `lanes/two-spellings`.
  - [x] **Keys:** page `-0` names the lane of page `0`: inverted (Operations O1; today it declines
    `NotSent { Unencodable }`), owner @task.V3.T21. built: `lanes/negative-zero`, on the new `Lanes/paged` client,
    whose key holds a page number.
  - [x] **Combinations:** release 2 keys `serialize` by repository and branch: the lane held under the old key is
    carried, reported at each boot and read again by release 1 (`tests/lanes/releases.test.ts`). built:
    `lanes/release-by-branch`, `lanes/release-branch-out`, `lanes/rolled-back-by-repo`.
    `NotSent { OldVersion }` and `previous`: cut: @plan.Pending D42.
  - [x] **Findings:** `stressDisplacedPastItems` and `displacedOnWire` (have). built:
    `lanes/stress-displaced-past-items`, `lanes/displaced-on-wire`.

### sync

A git client, grown with a repo around today's sync machine. Source: no source; the 4xx rule copies kamp.us's live
retry.

- **Machines:**
  - `Git/Sync` (have), shared.
  - `Repo` (step 1), shared, named by repo, holding a `Flow.private` token and ⇠ `Git/Sync`'s head and backoff as
    context; `Commit` sends `SyncRepo` and `PushSeen` sends `Pushed` to the main client (two events and their
    handlers added: the product tells its client to sync; `PushSeen` stands in for S `headPushes` until step 11).
  - `Git/Mirror` (step 1), shared, named by remote, unpersisted: forwards each push to its upstream mirror until the
    push's hop count reaches its time to live. Two mirrors linked to each other are the loop guard's runaway chain.
  - `Git/MirrorStatus` (step 1), shared, ⇠ a mirror's count, so each hop is also a context update.
  - `Git/Replica` (step 1), shared, ⇠ a mirror's count and last commit; its `onContext` turn pushes each new commit
    to its upstream mirror, so a send made by an `onContext` turn is in a runaway chain.
  - `Git/AutoPull` (@task.V3.T107), shared, ⇠ the client's `head` (pass-through) and `COOLING` (a state token): pulls
    a moved head into the editor while watching, its reaction declared in `WATCHING` (the state-scoped experiment);
    shows each rate limit (`when`).
  - `RateLimit` (step 2), a trait on `Repo`.
- **Operations:** T `sync` (have); R `remoteHead` (have); S `headPushes` (step 11, `latest`, into `Repo`).
- **Journeys:**
  1. Commit: `Repo` sends `SyncRepo`.
  2. Rate limited: `RateLimit` pauses `Repo`'s schedules (`pausedBy`) with an exponential `Schedule`.
  3. Pushed: S `headPushes` → `Repo` sends `Pushed` → R `remoteHead` refetch.
- **Features by step:**
  - **used today:** guards, `deny`, `check` (`O.sync.idle`); `schedules` with `armOn` (the computed backoff);
    `resource`, `O.x.lookup` (R `remoteHead`); `reject`, `NotSent { Rejected }` (T `sync`); endings, `Flow.uncertain`,
    `unknown` (`Git/Sync`); `forget`, `unsettledWrites` (`leaveWhileSyncing`, unpersisted); Runtime per scope,
    `dispose` (sign-out); `CleanupFailed` (`connectionCloseFails`); no `HoldForgotten` or `UnboundLane`: an
    unpersisted app keeps no lane record across a boot.
  - **step 1:** `Flow.input` value-named actors (`Repo`, named by repo); `Flow.private` (`Repo`'s token); `send(ref,
    event)` (`Repo` sends `SyncRepo` and `Pushed` to `Git/Sync`).
  - **step 2:** `trait` (`RateLimit` on `Repo`); a schedule declared with `key`, `pausedBy` and a `restartOn`
    Schema, placed with `keys`, `paused`, `restartOn`, `disarmOn` (`RateLimit`'s
    `pausedBy` while limited); an Effect `Schedule` as `schedule` (`RateLimit`'s exponential `Schedule`).
  - **step 7:** release versions, saved-shape reset, migration (release 2 of `Repo`).
  - **step 11:** `delivers: "latest"`, `Feed.callback`, `dropAt` (S `headPushes` into `Repo`). built:
    `git/head-pushes-live`, `git/head-pushes-vs-poll`.
- **Scenarios:**
  - [x] **RateLimit (@task.V3.T109, built):** a root trait on `Repo` whose
    exponential `Schedule` asks the client to sync again while limited: `sync/limit-backoff`. Samples `sync-limits`.
  - **Context forms** (@task.V3.T107; tests in `tests/sync/context.test.ts`):
    - [x] Usual: pulls while watching, a rate limit shown once. built: `sync/auto-pull-watching`. No source.
    - [x] Pausing, with the state-scoped `onContext` experiment rejected: one top-level head reaction, handled per
      state. Two moves while paused, one pull on resuming. built: `sync/auto-pull-paused`; no move, no pull:
      `sync/auto-pull-unchanged`; a pause with the head already pulled, and a re-read of it:
      `sync/auto-pull-first-pause`; a second pause after a head the watching state pulled: `sync/auto-pull-repaused`.
      S7: a reaction written in a state's body, refused, the `pausedPull` builder. Samples `sync-auto-pull`: E1, E3
      repository names.
  - [x] **Usual:** sync, peek (have); a repository opened with a token reads its client's head and backoff. built:
    `sync/usual`, `sync/open-repo`.
  - [x] **Load:** L1 × 64 repositories on their own clients, every other one rate limited, every fourth answer lost
    (L3) (have in part: `seededStress`). built: `sync/stress-many-repos`, `sync/stress-36`.
  - [x] **Structure:** S3 × 64 repositories, each a tree of its own client. built: `sync/stress-many-repos`. S6 ×
    {repo first, reloaded} during a backoff. built: `sync/repo-first`, `sync/reloaded-in-backoff`. Sync first,
    refused `BlockedByDependents` while a repository is bound (Actors R20). built: the `syncFirst` builder.
  - [x] **Structure:** S6: a repository opened during its client's backoff shows it: inverted (Turn R12), owner
    @task.V3.T57. built: `sync/repo-opened-in-backoff`.
  - [x] **Edges:** E5: a retry-after of 0, 2^31 − 1 and 2^31 ms. built: `sync/retry-edges`; −1 is refused today and
    counts as 0 once @task.V3.T57 moves that check (Turn R14). E1: an empty repository name. built: `sync/empty-name`.
  - [x] **Combinations:** release 2 of `Repo`: cut: sync persists nothing (@spec.Records I12), so no release has a
    record to read; persist turned off lives in wizard and transfers (@task.V3.T56). Pushes: built: `git/head-pushes-live`.
  - [x] **Variety:** pushed against polled. built: `git/head-pushes-vs-poll`.
  - [x] `Repo` sends `SyncRepo` and `Pushed` to `Git/Sync`. No source. built: `sync/repo-commits` (Actors R16).
  - [x] Loop guard: two mirrors forwarding to each other stop at `RuntimeDefaults.loopGuard`; a chain of exactly the
    guard with a context update at each hop is never refused; an import of a branch name where a commit belongs is
    refused on the sender; a replica's `onContext` sends counted, stopping its loop at the guard; one count shared
    by two replicas that one send-less push reaches, alone or each feeding its own mirror pair. No source. built:
    `sync/mirror-loop`, `sync/mirror-chain-with-status`, `sync/mirror-imports-ref`, `sync/replica-loop`,
    `sync/replicas-loop`, `sync/replica-pairs` (Actors R13, I20).
  - [ ] **Findings:** a 4xx that isn't a rate limit is not retried. Copies [liveRetry.unit.test.ts:27][kp-retry] "does
    NOT retry a genuine 4xx app error". left: needs a `BadRequest` failure on `Git/sync`, an edit to an old contract
    this row does not allow; the user's call.
  - [x] Variety, unpersisted: a sync the Git host has not taken is listed by `unsettledWrites` for a close warning,
    and nothing once it answers (Actors R26; @task.V3.T99, an `it.fails` until built). No source. built:
    `sync/leave-while-syncing`.
  - [x] Variety, unpersisted: a Git host connection that fails to close when the services are released at sign-out:
    CleanupFailed (Actors R23; @task.V3.T99). No source. built: `sync/connection-close-fails`, port fake
    `GitFakeConnectionCloseFails`.
  - [x] A Git client's abort hook throws when the disposal's bound interrupts a hung sync: CleanupFailed after
    unknown Disposed (Actors R23; @task.V3.T99). No source. built: `sync/interrupt-cleanup-fails`, port fake
    `GitFakeCleanupThrows`.
  - [x] Disposal order: a sync abandoned at sign-out reads the head (slowly) and then cancels over its connection;
    every call is interrupted and awaited before the services are released, so the cancel goes out and no cleanup
    fails (Actors R22, R23; @task.V3.T99). No source. built: `sync/sign-out-while-syncing`, port fake
    `GitFakeCancelsAbandoned`, endpoint `Git.cancel`.

### transfers

A bank app grown around today's account machine. Source: tus-js-client for a cheque deposit's chunked upload;
kamp.us for rows restored after a failure.

- **Machines:**
  - `Bank/Transfers` (have), shared, named by account.
  - `Customer` (step 1), shared, ⇢ `customer`, holding refs to the accounts.
  - `AccountSwitcher` (@task.V3.T107), shared, persisted, ⇠ `customer` (pass-through): lists the five accounts
    chosen most recently, `when` reading its own memory to skip one already listed.
  - `TransferForm` (step 1), ⇠ `customer`, reading R `balance`; shared until a Story can drive a local actor
    (@task.V3.T76). From step 2, `StepUp` is a `subroutine` in it.
  - `ChequeDeposit` (step 4), shared, named by deposit, ⇠ `customer`.
  - `Statement` (step 12), local, ⇠ `customer`.
  - `StandingOrder` (@task.V3.T81), shared, persisted, named by order, ⇠ `customer`, reading R `balance`; its
    `Plan.first` and `Pause.until` are `DateFromString` fields.
  - `Customer` grows bill reminders (@task.V3.T118): reminds each listed bill at its due date (`remind`, keyed by
    payee, `pausedBy` Snoozed, `restartOn` the due date read from the bank's text); the customer owns their bills.
- **Operations:**
  - T: `transfer` (have, `reject`; from step 4 it declares `idempotency` by transfer id, the one edit to an old
    contract, since a money write must name the server's key); `depositCheque` (step 4, `progress`).
  - R: `balance` (step 1); `transfers` (step 12, a domain with `pagedBy`).
  - S: `notifications` (step 11, `every`, `catchUp`).
- **Journeys:**
  1. Send: `TransferForm` → `Customer` sends `Send` to the source account → an optimistic balance → `invalidate`
     R `balance`.
  2. Lost answer: lost → owed → reload → receipt (have).
  3. Large amount: `StepUp` first.
  4. Deposit: photograph a cheque → T `depositCheque` with `progress`, aborted and resumed.
  5. Catch-up: notifications after the app was closed.
  6. Standing order: plan the rent from a date, pause it until one or with no end, resume.
  7. Bill reminders: bills listed, snoozed, moved and paid; a bill due further out than the longest timer, or a
     due date the app cannot read, is that bill's issue until it is in range or listed again.
- **Features by step:**
  - **used today:** `Flow.input` value-named actors (`Bank/Transfers`, named by account); `schedules` with `armOn` (the
    deadline); `forget`, `unsettledWrites` (`forgotten`); `reject`, `NotSent { Rejected }` (T `transfer`); `O.x.cancel`,
    `NotSent { Cancelled }`, `CancelMissed` (built in `lanes`; abandon); endings, `Flow.uncertain`, `unknown`
    (`Bank/Transfers`); Attempts: `O.x.retry`, `retryable`, `StillUnknown` (resend once); `NotSent { Restored }`,
    `unknown { Restored }` (`lostThenReload`); `StorageRefused`, `NoPersistence` (`refusedWrite`); `NotSent { Disposed
    }`, `unknown { Disposed }` (`heldAtDisposal`); owed endings, quarantine (`quarantined`, receipts); `persist`,
    restore, reload (`Bank/Transfers`); Runtime per scope, `dispose` (sign-out, `interruptCleanupFails`);
    `CleanupFailed`, `HoldForgotten`, `UnboundLane` (`interruptCleanupFails`, `forgottenRetiredWire`,
    `unsureAccountRemoved`).
  - **step 1:** `Flow.context`, `onContext`, `C.slot.change` (`TransferForm` ⇠ `customer`); `createActor`,
    `disposeActor` (`TransferForm`, a local actor); `resource`, `O.x.lookup` (R `balance`); canonical keys,
    `InvalidKey`, `KeyOmitsInput` (account names in NFC and decomposed forms; cents as bigint).
  - **step 2:** `subroutine` with exits (`StepUp` in `TransferForm`).
  - **step 4:** `O.x.subscribe`, `staleTime`, `gcTime`, `O.x.refetch` (R `balance`); `placeholder({ previous, input })`
    (R `balance` on an account switch); `O.x.setData`, `O.x.invalidate`, `O.x.clear` (`invalidate` R `balance` after T
    `transfer`); `optimistic` values on a read (a pending balance on R `balance`); `progress` (T `depositCheque` in
    `ChequeDeposit`); `idempotency` (T `transfer` by transfer id (one-line edit)).
  - **step 7:** release versions, saved-shape reset, migration (release 2 of `Customer`); a held transfer under a
    changed key is carried while other keys send. `previous` holds: cut: @plan.Pending D42.
  - **step 12:** `guarded` (a record version ends an unknown transfer); `entity`, `domain`,
    `read(...).list`/`.one`/`.byKey` (R `transfers` domain); `predicts`, repair, `basedOn` (a pending transfer
    predicted); `.gone` tombstones (a cancelled scheduled transfer); `pagedBy`, `more` (statement pages). Red at
    requirements in `fixtures/transfers/pending/statement-*.ts`; `Statement` is shared, named by account, until a Story
    can drive a local actor (@task.V3.T76); the POST_DELETE_FAILED finding is `transfers/reversal-failed`; a
    payee's transfers are the `.unordered()` set (`transfers/payee-set`). built: `transfers/statement-pages`,
    `transfers/amount-predicted`, `transfers/unknown-ended-by-version`, `transfers/edit-changed`,
    `transfers/cancelled-elsewhere`, `transfers/reversal-failed`, `transfers/payee-set`,
    `transfers/search-conditions`.
  - **step 11:** `stream` `delivers: "every"`, `position`, `catchUp` (S `notifications`). built:
    `bank/notifications-reconnect`, `bank/notifications-rewind`.
  - **step 16:** `inspect`, `trace.export`/`trace.import`, sinks, redaction (account numbers redacted). Red in
    `fixtures/transfers/inspection.ts` (`transfers/payees-redacted`, `Bank/Payees`).
  - **@task.V3.T81:** an event field whose Schema transforms (`StandingOrder`'s `DateFromString` dates); construction
    refusals (builders in `stories/structure.ts`).
  - **Runtime and boot guards (@task.V3.T173, built):** in `fixtures/transfers/stories/guards.ts`: a release whose
    account notice carries a tone, over three transfers out (`transfers/hold-without-record`, HoldWithoutRecord); a
    transfer form resending a declined transfer at once, thirty tries (`transfers/declined-spin`, TurnStorm), and one
    resending from every path (`flow check`, AsksForever). Left: samples, a load Story, a second app.
- **Scenarios:**
  - [x] **StepUp (@task.V3.T109, built):** the bank's extra check
    as a subroutine of `TransferForm`: `transfers/step-up-verified`, `-failed` (its exit), `-abandoned` (a change of
    account mid-check, then a reload: the form is not persisted). Samples `transfers-step-up`.
  - **Balance card and cheque deposit (slice T21; registered by @task.V3.T123):** `BalanceCard` (R `available`,
    T `cardPayment` declaring `idempotency` by payment id, in place of the old contract's edit) and
    `ChequeDeposit` (T `depositCheque`, `progress`, `idempotency` by deposit id); tests in
    `tests/transfers/reads.test.ts`.
    - [x] `transfers/read-after-write` (the read-after-write item; the card refreshes on a schedule, since time
      passing starts no read), `transfers/switch-account` (placeholder), `transfers/no-account-yet` (a select that
      names no key: R11), `transfers/garbled-link` (a select that throws keeps its key: R11). built:
      @task.V3.T123; registered with samples `transfers-balance`. Bigint key "$1n": @task.V3.T122.
    - [x] built (@task.V3.T121, `progress`, `idempotency`): `transfers/deposit-in-parts`,
      `transfers/deposit-closed-midway` (S6), `transfers/deposit-reloaded` (E8), `transfers/deposit-part-lost` (a
      failing part, test-parallel-uploads.js:41, :325), `transfers/deposit-abort-resume`
      (test-parallel-uploads.js:448), in `stories/deposits.ts`, registered with samples `transfers-deposits`
      (@task.V3.T123).
  - **Customer's bill reminders (@task.V3.T118),** no source (Schedules R1, R3, R5, R14; tests in
    `tests/transfers/reminders.test.ts`):
    - [x] Usual: reminded at the due date, held by a snooze, restarted when the date moves, gone when paid. built:
      `transfers/reminders-usual`.
    - [x] Wrong ending: the reminder at the old date (unreadable date, reload, an earlier date). built:
      `transfers/reminders-old-date`.
    - [x] A bill past the longest timer refused with an issue, kept across a reload, started on the next occasion
      once in range; paid, its issue goes. built: `transfers/reminders-far-bill`, `transfers/reminders-far-paid`.
    - [x] S2 × 64 bills under L1 and L4 (two reloads in a snooze). built: `transfers/reminders-many-bills`. Samples
      `bank-reminders`: E5 dates now, −1 ms, 2^31 − 1 ms, 2^31 ms; E1 no bills; an unreadable date.
  - **Context forms** (@task.V3.T107; tests in `tests/transfers/context.test.ts`):
    - [x] Usual: `when(current, previous, { memory })`. built: `transfers/switcher-recent`. No source.
    - [x] E1, E3, E4 (five, then seven accounts): built: `transfers/switcher-edges`. Reload: `transfers/switcher-reloaded`.
      Samples `transfers-switcher`: E1, E3.
  - [x] **Usual:** send, decline, lose the answer, resend once, abandon (have); the form reads its customer's account
    and checks the balance before a send. built: `transfers/usual`, `transfers/declined`,
    `transfers/lost-then-reload`, `transfers/long`, `transfers/check-and-send`.
  - [x] **Usual:** a deposit sent in chunks, each reported. Copies [test-common.js:401][tus-common] "should upload a
    file in chunks". built: `transfers/deposit-in-parts`.
  - [x] **Load:** L1 × 64 accounts with owed endings at boot under L4. built: `transfers/stress-owed-at-boot`.
    Inverted (WriteLanes R10, WriteAhead R14): the second reload delivers each Held head's unknown Restored again,
    fixed by @task.V3.T92 (Restore R3's re-heard head). `largeReceipts` (have); `stressManyReceipts` (have), run by
    `tests/transfers/durability.stress.test.ts` and kept out of `stories`: a reload at each of its 1,300 steps is too
    long for the sweep. built: `transfers/stress-large-receipts`, `transfers/stress-many-receipts`.
  - **Structure:**
    - [x] S1: `Customer` → `TransferForm`, with S9 at the form. built: `transfers/chain`.
    - [x] S1 and S9 inside `StepUp`. built by @task.V3.T109 (its Story is in this block\'s fragments item), with `subroutine`.
    - [x] S3 × 64 accounts, one forgotten while the rest reload (L4). built: `transfers/stress-many-accounts`; one
      quarantined (have): `transfers/quarantined`.
    - [x] S6 × {form first, customer forgotten, reloaded}. built: `transfers/form-first`,
      `transfers/customer-forgotten`, `transfers/lost-then-reload`. Customer first, refused `BlockedByDependents`
      while the form is bound (Actors R20). built: the `customerFirst` builder.
    - [x] S6: a form bound after the account was chosen checks its balance: inverted (Turn R12), owner @task.V3.T57.
      built: `transfers/form-bound-late`.
    - [ ] S6 during a deposit. left: @task.V3.T21, needs `progress` (T `depositCheque`).
    - [ ] A large deposit split into parts, one failing. Copies [test-parallel-uploads.js:41][tus-parallel] "should
      split a file into multiple parts and create an upload for each" and [test-parallel-uploads.js:325][tus-parallel]
      "should emit error from a partial upload". left: @task.V3.T21, needs `progress`.
  - [x] **Edges:** E6: cents 0, negative and 2^53 (2^53 past the bank's limit, declined). built:
    `transfers/cents-edges`. E3: a long transfer id round-trips, timed. built: `transfers/long-id` (100,000
    characters). E2: `null` and
    `undefined` payloads, refused `InvalidEvent`. built: `tests/transfers/bank-app.test.ts`. Account names in NFC and
    decomposed forms are two accounts (Machines O2: no Unicode normalization). built: `transfers/two-spellings`.
  - [ ] **Edges:** bigint cents as a key, named "$1n". left: @task.V3.T21, needs bigint key naming (Operations O1). E8:
    a reload mid-deposit. left: @task.V3.T21, needs `progress`.
  - [ ] **Combinations:** a read after a write (an older `balance` answer loses): left: @task.V3.T21, needs read
    freshness. Notifications (step 11): built:
    `bank/notifications-reconnect`, `bank/notifications-rewind`.
  - [x] **Releases (step 7; `tests/transfers/releases.test.ts`):** `AutopayCustomer` renames, adds and
    reorders memory with reminders running; a newer build's group kept whole, across a dispose and a forget; retired
    holds forgotten, then three boots (L4); `OnDeviceSwitcher` stops saving the history (persist off);
    `NumberedTransfers` changes the key: transfer 7 is sent, and reloaded while out, while t1's old lane stays carried
    (`previous`: cut: @plan.Pending D42). built: `transfers/release-autopay`, `transfers/newer-record`,
    `transfers/newer-record-disposed`, `transfers/newer-record-forgotten`, `transfers/forgotten-retired-holds`,
    `transfers/release-on-device`, `transfers/release-numbered`, `transfers/release-numbered-send`,
    `transfers/release-numbered-out`.
  - [x] **Variety:** a shared account against a form of its own. built: `transfers/check-and-send`.
  - [ ] **Variety:** a local form. left: @task.V3.T76, needs a Story word that drives a `createActor` actor
    (`Story.machine`); the form is shared until then.
  - [x] `Customer` sends `Send` to the source account: cut (the orchestrator, 2026-11-19). `TransfersMachine` takes
    no input, so it is named by a literal (Actors R5) and a send to an account held in memory does not type-check;
    naming it by value changes its identity, which additive growth forbids.
  - **Standing orders (@task.V3.T81):**
    - [x] Usual: the rent planned from a date, paused until one, reloaded and resumed; a plan over the balance
      returns to the draft. Shaped on [ban.unit.test.ts:36][kp-ban] "permanent ban (no expiry) → banned, carries
      the reason" and [ban.unit.test.ts:43][kp-ban] "ban with a future expiry → banned until then" (an end date or
      none, kept as given); no closer source. built: `transfers/standing-order`.
    - [x] Load: S2 × 32 orders under one customer, under L4. built: `transfers/stress-many-orders`. L3: the balance
      check lost to a dropped network. built: `transfers/order-offline`. No source.
    - [x] Structure: S1 with S9, customer → rent, reloaded with only the rent ensured. built:
      `transfers/order-chain`. S6 × {order first, customer forgotten, reloaded}. built: `transfers/order-first`,
      `transfers/order-customer-forgotten`, `transfers/standing-order`. Customer first, refused
      `BlockedByDependents` while the rent is bound (Actors R20). built: the `customerFirstUnderOrder` builder. No
      source.
    - [x] Edges: E1, E2, E3: first dates at the epoch and ±8.64e15 ms, a memo absent, `undefined` or empty, a pause
      with no end, each read back equal after a reload. built: `transfers/order-date-edges`. E2, E7: a first date
      that is `null`, `undefined` or its ISO text, refused `InvalidEvent`. built:
      `tests/transfers/standing-order.test.ts`. E6: a plan of 2^53 cents, in `bank-orders`. E5: not this feature's,
      the order has no schedule. No source.
    - [x] S7: ten construction mistakes as builders in `stories/structure.ts` (an unset config, a bare context
      slot, operations with no `return`, a text amount, a first date as ISO text, the form's same-named lookup and
      event, a null handler, a half-built read, a hand-written ending), each refused (Compile R2, R3, R4, R5). A
      Story step sending null fails InvalidEvent. Refused payloads stay out of the samples: a refused send fails the
      Story by design, so a generated run cannot carry one without a Story word for an expected refusal. No source.
    - [x] Samples and combinations: `bank-orders` (edge dates, 2^53 cents, a dropped network) in the generator and
      the pair sweep. The app mix takes `bank-planned` (two accounts' transfers beside the rent; newer-format and
      unreadable records) and `bank-planned-edges` (the rest of the old set's steps, receipt edges, edge dates) in
      place of `transfers`, carrying all of its steps, failures and controls between them; the usual set is kept to
      six steps, since the mix's one-network check needs one of five seeds to call every server. built:
      `bank-planned`, `bank-planned-edges`.
    - [x] Variety: a third unrelated app with a transforming event field, unpersisted, a `Duration` driving a
      computed delay. built: `player/sleep-timer`.
  - **Findings:**
    - [ ] A deposit aborted, then resumed from its parts. Copies [test-parallel-uploads.js:448][tus-parallel] "should
      abort all partial uploads and resume from them". left: @task.V3.T21, needs `progress`.
    - [ ] A failed reversal restores the row and carries its code. Copies [optimisticPostDelete.test.ts:21][kp-pdel]
      "POST_DELETE_FAILED restores the post and carries the code for the inline error (#1639)". left: @task.V3.T24,
      needs the statement's domain rows.
    - [x] A disk that takes a write and then refuses it: a transfer's acknowledging write ends it NotSent
      StorageRefused; a lost answer whose Held save and re-send capture are both refused is saved Held once the
      disk has room (WriteAhead R5, R13). No source. built: `transfers/refused-held-write`,
      `transfers/refused-resend-capture`.
  - **Runtime life** (@task.V3.T99; each test is an `it.fails` until its feature is built):
    - [x] Usual: a transfer the bank has not taken is listed by `unsettledWrites` for a close warning, and nothing
      once it answers (Actors R26). No source. built: `transfers/leave-while-sending`.
    - [x] A held transfer stays listed after its account is removed (`disposeActor`), unbound, and is reported
      UnboundLane at each of two boots, then bound once adopted (Actors R20, R26; Runtime O6). No source. built:
      `transfers/unsure-account-removed`.
    - [x] L1 × 64 and L4: every held account listed at each boot (Actors R26). built: `transfers/stress-owed-at-boot`.
    - [x] A bank client's interrupt cleanup throws when the disposal's bound interrupts a hung transfer: inside the
      commit's 30-second deadline race, so Effect drops its Cause and only unknown Disposed is seen; an `it.fails`
      owned by @task.V3.T100 (the reported case is `sync/interrupt-cleanup-fails`). No source. built:
      `transfers/interrupt-cleanup-fails`, port fake `BankFakeCleanupThrows`.
    - [x] E7: forget drops a held wire whose operation and contract an earlier release had, with HoldForgotten, and
      the next boot neither reports nor keeps it (Actors R21). No source. built: `transfers/forgotten-retired-wire`.
    - [x] L5, S6 child-first and forget-with-hold: a burst of five lost transfers, the form then the customer
      disposed, the account forgotten with its holds and two boots. built: `transfers/forget-with-holds`
      (`tests/actors/runtime-life.test.ts`). Step samples offering hold, drop and release words for
      `unsettledWrites`: built: the sequence sweep's hold, release and lose words (`tests/generated/sequences.ts`,
      the transfers probes 'forget with a hold out' and 'sends while held'), @task.V3.T146.
    - [ ] CleanupFailed under load: the rule is shown on shop's L1 Story; transfers' own case waits on the deadline
      race fix (`transfers/interrupt-cleanup-fails`), then joins at L1. left: owner @task.V3.T100. HoldForgotten
      under load: built: the transfers shard's 'forget with a hold out' probe (`tests/generated/sequences.ts`).

  - **Tabs, the lock and the store (@task.V3.T112, @task.V3.T156; Host R5, R7, R16, R17, I11, I12, I27):**
    - [x] A frozen tab that lost its lock resumes and sends: refused fenced (D50). built: `transfers/zombie-tab`.
    - [x] No `navigator.locks`: the last opener owns (Q7). built: `transfers/last-opener-owns`.
    - [x] S8 churn under L4: eight tabs in turn. built: `transfers/tab-churn`. L2: fifty held batches, a death under
      `land`. built: `transfers/deep-held-queue`.
    - [x] Three and four tabs under Persistence O7: built: `transfers/three-tabs-owner-closes`,
      `transfers/chain-of-fences`, `transfers/four-tabs-mixed`, `transfers/death-among-three`.
    - [x] The saved stress Story draws page words, a second tab and crash reloads. built: `transfers/stress-45`.

### sign-in

Email-code sign-in, grown with a persisted session around today's unpersisted screen. Source: kamp.us's auth page
and draft round-trip; Supabase auth-js (<https://github.com/supabase/auth-js/blob/master/test/GoTrueClient.test.ts>,
not checked here).

- **Machines:**
  - `Auth/SignIn` (have), shared, unpersisted. It stays as it is.
  - `AuthSession` (step 1), shared, persisted, ⇢ `session`, holding a ref to `Auth/SignIn`. From step 2, `Reauth`
    is a `subroutine` in it; from step 3 it hears `SignedIn`.
  - `ReturnTo` (step 1), shared, persisted, ⇠ `session`, holding the route and draft to resume.
  - `SessionBanner` (@task.V3.T107), shared, ⇠ `session`'s `SIGNED_IN` (a state token) and its state (`X.state`):
    shows each step (a payload) and welcomes once on signing in (`when`).
  - `PasswordSignIn` (step 7), shared, release 2.
  - `TrustedDevice` (@task.V3.T81), shared, persisted, named by device, ⇠ `session`; its `Trust.until` and
    `Seen.at` are `DateFromString` fields, the second nullable.
  - `AuthSession` grows the idle sign-out (@task.V3.T118): signed in, a session is signed out once idle for the
    organisation's policy (`idle` in SIGNED_IN, unkeyed, armed on entry, `restartOn` the tabs' activity count,
    `disarmOn` VideoStarted); the session owns its own sign-out.
- **Operations:** T `begin`, `verify` (have, `reject`); T `setUsername` (step 1); R `me` (step 1).
- **Journeys:**
  1. Sign in: email → T `begin` → code → T `verify` → `SignedIn` → R `me`.
  2. Resend: under cooldown and lockout (have).
  3. Return: a draft goes through the auth redirect and back with `ReturnTo`.
  4. Handle: T `setUsername`, the redirect held until it succeeds.
  5. Sign out: `forget` `AuthSession`.
  6. Trust a device: trust the laptop until a date while signed in, confirm it again after a week, revoke it.
  7. Idle sign-out: activity restarts the wait, a video stops it, idle time signs out; a policy past the longest
     timer or an unreadable activity report is the session's issue until the next one.
- **Features by step:**
  - **used today:** guards, `deny`, `check` (`Auth/SignIn`); `schedules` with `armOn` (cooldown and lockout); `reject`,
    `NotSent { Rejected }` (T `begin`, `verify`); `O.x.cancel`, `NotSent { Cancelled }`, `CancelMissed` (built in
    `lanes`; `Auth/SignIn`); endings, `Flow.uncertain`, `unknown` (`Auth/SignIn`); `HoldForgotten`
    (`signOutRetiredLink`), `UnboundLane` (`unsureSaveRemoved`); no `CleanupFailed` yet: no sign-in port fake fails a
    cleanup.
  - **step 1:** `Flow.private` (`AuthSession`'s refresh
    token); `Flow.context`, `onContext`, `C.slot.change` (`ReturnTo` ⇠ `session`); `forget`, `unsettledWrites` (sign-out
    forgets `AuthSession`); `persist`, restore, reload (`AuthSession`, `ReturnTo`).
  - **step 2:** `subroutine` with exits (`Reauth` in `AuthSession`).
  - **step 3:** `emits`, `onEmit`: `Auth/SignIn`'s `SignedIn { email }`, heard by the page, which opens and tells
    `AuthSession`; `AuthSession`'s `SignedOut { why }` (idle or the user's); `Reauth`'s `AskAgain` and `Passed`, a
    subroutine's emits under its slot. Corrected from "heard by `AuthSession`": a machine hears no emit; the page
    does (@plan.Machines.O2).
  - **step 7:** release versions, saved-shape reset, migration (release 2 adds `PasswordSignIn`).
  - **step 16:** `inspect`, `trace.export`/`trace.import`, sinks, redaction (schedule and emit events). Red over
    `sign-in/idle-usual` and `sign-in/idle-never-returns` (`tests/inspection/events.test.ts`).
  - **step 18:** `useActor` (React) (Strict Mode): `SignInScreen` (`fixtures/sign-in/sign-in-view.tsx`)
    hears `SignedIn` by `useOnEmit` and counts the resend cooldown down by `useNow` (@task.V3.T30). In Story
    renders (@task.V3.T177; red at requirements, `fixtures/sign-in/pending/countdown-view.tsx`,
    `tests/pending/react-rules/apps.test.ts`), `screen` countdown verifies `useNow` on virtual time and `ReauthBanner`
    verifies subroutine `Heard` under `runRules`.
  - **@task.V3.T81:** an event field whose Schema transforms (`TrustedDevice`'s `DateFromString` dates);
    construction refusals (builders in `stories/structure.ts`).
- **Scenarios:**
  - **Emits (@task.V3.T127, @task.V3.T128; red at requirements, `tests/pending/sign-in/told.test.ts`):** no source
    (no upstream auth test has a one-shot signal to its page).
    - [x] Usual: a verified code tells once; the session's sign-out tells why. built: `sign-in/told-signed-in`.
    - [x] Wrong ending: wrong codes, a refused resend, the lockout and a throttled request tell nothing; a code
      submitted twice tells once. built: `sign-in/told-only-once`, `sign-in/told-throttled`,
      `sign-in/told-submit-twice`.
    - [x] Idle sign-out says idle; reloads say nothing (I14). built: `sign-in/told-idle`.
    - [x] Fragment emits: `Reauth` asks again under `REAUTH` and says `Passed` in the turn it exits; its timer's
      sign-out says idle; a reload at the retry screen says nothing. built: `sign-in/told-reauth`,
      `sign-in/told-reauth-reloaded`.
    - [x] Structure: S2 × 128 devices under one sign-out, the wave spanning more steps than one drain serves; a
      listener reads every device signed out (Host I4). built: `sign-in/load-told-many-devices` and its host test.
    - [x] A Runtime disposed while the sign-out's slice owes mail never delivers its emit (Host Emits). built: the host
      test in `told.test.ts`.
    - [ ] Registration with every runner: owed by this slice's build, which moves `fixtures/sign-in/pending/` over
      `machines/` (no runner loads a pending fixture).
  - [x] **Reauth (@task.V3.T109, built):** signing in again as a
    subroutine of `AuthSession`: `sign-in/reauth-confirmed`, `-signed-out` (S6: abandoned by signing out),
    `-reloaded` (S9 at its retry screen, then its own timer's exit). Samples `sign-in-reauth`.
  - **AuthSession's idle sign-out (@task.V3.T118),** no source (Schedules R1, R3, R5, R11, R14; tests in
    `tests/sign-in/idle.test.ts`):
    - [x] Usual: activity restarts the wait, idle time signs out, signing in again starts a new wait. built:
      `sign-in/idle-usual`.
    - [x] Wrong ending: the sign-out that never comes back (video, unreadable report, reload, activity). built:
      `sign-in/idle-never-returns`.
    - [x] A policy past the longest timer refuses the next wait with an issue, kept across a reload, started by the
      next policy; signing out takes the issue. built: `sign-in/idle-policy-refused`, `sign-in/idle-refused-sign-out`.
    - [x] S3 × 16 sessions under L1 and L4 (two reloads). built: `sign-in/idle-many-sessions`. Samples `auth-idle`:
      E5 policies −1, 0, 2^31 − 1, 2^31; unreadable and empty reports.
    - [x] Telling `AuthSession` to sign out: built by the fold, the timer is the session's own (the same Stories).
  - **Context forms** (@task.V3.T107; tests in `tests/sign-in/context.test.ts`):
    - [x] Usual: state token and `X.state` reads. built: `sign-in/banner-signs-in`, `sign-in/banner-new-account`, a lost
      read `sign-in/banner-load-fails`; silent after a reload `sign-in/banner-reloaded` (a guard). No source.
      Samples `sign-in-banner`: E1, E3 handles, an empty email.
  - [x] **Usual:** sign in with a code (have). A retried handle save releases the held redirect. Copies
    [AuthPage.test.tsx:89][kp-auth] "retry on the stuck surface re-attempts and, on success, RELEASES the redirect".
    built: `sign-in/usual`, `sign-in/handle-retry`.
  - [x] **Load:** L1 × 16 screens for different accounts, one in lockout while another verifies; L4 during a lockout.
    built: `sign-in/stress-many-screens`, `sign-in/reload-in-lockout`.
  - [x] **Structure:** S3 × 16 accounts under L4. built: `sign-in/stress-many-sessions`. S6 × {screen first,
    forgotten, reloaded}. built: `sign-in/screen-first`, `sign-in/sign-out-forgets`, `sign-in/reloaded-mid-handle`.
    Session first, refused `BlockedByDependents` while its return is bound (Actors R20). built: the `sessionFirst`
    builder. A new account reloaded while choosing, its handle derived, never stored (Compile R5; @task.V3.T105).
    No source. built: `sign-in/reloaded-choosing`. S3 × 16 new accounts choosing under L4. built:
    `sign-in/stress-many-new-sessions`. Samples `auth-session-email-edges`: E1 and E3 emails choose a handle.
  - [x] **Structure:** S6: a return saved after its session signed in returns at once: inverted (Turn R12), owner
    @task.V3.T57. built: `sign-in/return-saved-late`.
  - [x] **Structure:** S6 while `Reauth` runs, and S9 inside `Reauth`. built by @task.V3.T109 (its Story is in this block\'s fragments item), with `subroutine`.
  - **Edges:**
    - [x] A blank handle never calls the server. Copies [AuthPage.test.tsx:164][kp-auth] "a blank username field never
      touches setUsername and never holds the gate". built: `sign-in/blank-handle`.
    - [x] E1: an empty email and a code of 0 characters. built: `sign-in/empty-email`, `sign-in/empty-code`. E3: an
      a long email round-trips as the begin key, timed. built: `sign-in/long-email` (100,000 characters).
    - [x] E5 corrected: the lockout delay is 60 seconds per wrong try, computed from the tries, so −1, 0 and 2^31 ms
      are unreachable here; computed-delay edges are built in `shop/busy-edges` and `sync/retry-edges`.
    - [x] E7: signing out forgets a value-named session holding a device link an earlier release had; the link is
      dropped with HoldForgotten and the next boot neither reports nor keeps it (Actors R21; @task.V3.T99). No
      source. built: `sign-in/sign-out-retired-link`.
    - [x] An unsure handle save whose session was removed is reported UnboundLane at each of two boots, then bound
      once adopted (Actors R20; @task.V3.T99). No source. built: `sign-in/unsure-save-removed`.
  - [x] **Combinations:** release 2 adds `PasswordSignIn` and greets the handle on the return page: an added slot
    silent at restore; a rollback keeps the password record (Kept(Orphan)), a Runtime forget removes it, and the
    release back reads it (`tests/sign-in/releases.test.ts`). built: `sign-in/release-greeting`,
    `sign-in/rolled-back`, `sign-in/rolled-back-forgotten`, `sign-in/rolled-forward`. Strict Mode (step 18): the
    React item below.
  - **React (@task.V3.T30; built, `tests/react/views.test.ts`):** no source.
    - [x] The resend countdown reads the Runtime Clock: 30 on a clock at epoch 0, 20 once it moves 10 seconds,
      never `Date.now` (React O4). built: "the resend countdown starts at 30".
    - [x] Strict Mode: a verified code tells the page once who signed in (React O3). built: "a verified code tells
      the page once"; the countdown mounts only while the resend cools down, so this fails on its own rule.
    - [x] A subroutine's emits under its slot: `ReauthBanner` (`fixtures/sign-in/reauth-view.tsx`) hears
      `REAUTH`'s two asks, then passed with the email. built: `emits.test.ts`, "the session's sign-in-again step".
  - [x] **Variety:** an unedited prefilled handle needs confirming. Copies [UsernameBootstrap.test.tsx:32][kp-boot]
    "does NOT commit the unedited email prefill on the first submit — it asks to confirm". built:
    `sign-in/unconfirmed-prefill`.
  - **Findings:**
    - [x] A failed handle save holds the redirect and keeps the handle. Copies [AuthPage.test.tsx:72][kp-auth] "parks on
      a retryable surface and HOLDS the redirect when setUsername fails — the handle is not dropped". built:
      `sign-in/handle-retry` ("stuck").
    - [x] Submitting twice holds the gate once and releases it once. Copies [signupUsernameGate.test.tsx:34][kp-gate]
      "is idempotent: a second begin/end is a no-op, not a toggle". built: `sign-in/submit-twice`.
    - [x] A draft survives the redirect, then clears on submit. Copies [draftStorage.unit.test.ts:45][kp-draft]
      "survives the signed-out → auth-redirect → return round-trip, then clears on submit (AC1+AC2)". built:
      `sign-in/handle-retry` ("released", "submitted").
  - **Trusted devices (@task.V3.T81):**
    - [x] Usual: signed out, a device is denied trust; signed in, the laptop is trusted until a date and seen; a
      millisecond short of a week it is fresh, at a week due; it survives a reload and is revoked. Shaped on
      [ban.unit.test.ts:43][kp-ban] "ban with a future expiry → banned until then"; no closer source. built:
      `sign-in/trust-device`.
    - [x] Load: S2 × 16 devices under one session, under L4. built: `sign-in/stress-many-devices`. No source.
    - [x] Structure: S1 with S9, session → laptop, reloaded with only the laptop ensured. built:
      `sign-in/device-chain`. S6 × {device first, session forgotten, reloaded}. built: `sign-in/device-first`,
      `sign-in/device-session-forgotten`, `sign-in/trust-device`. Session first, refused `BlockedByDependents` while
      the laptop is bound (Actors R20). built: the `sessionFirstUnderDevice` builder. No source.
    - [x] Edges: E1, E2, E3: trust until the epoch and ±8.64e15 ms, a label absent, `undefined` or empty, a device
      seen at no time (`null`), each read back equal after a reload. built: `sign-in/device-date-edges`. E2, E7: a
      trust date `null`, `undefined` or its ISO text, and a seen time `undefined` or missing, refused
      `InvalidEvent`. built: `tests/sign-in/trusted-device.test.ts`. E5: the week's reminder a millisecond short and
      at a week. built: `sign-in/trust-device`. No source.
    - [x] S7: seven construction mistakes as builders in `stories/structure.ts` (the session's definition as a
      slot, a text field, the bare `me` contract, a `{ day: 7 }` delay, NaN and infinite reminder days, a null
      handler), each refused (Compile R2, R4; Turn R14). No source.
    - [x] Samples: `auth-devices` (edge dates, an unreadable laptop record) in the generator, the stress generator
      and the pair sweep. built: `auth-devices`.
  - [ ] Sign-in's samples in the app mix: left for the mix's own seed count: a sixth part fails the mix's one-network
    check at five seeds, as a lean devices set did again (@task.V3.T81). The pair sweep runs them (`auth-session`,
    `auth-devices`).

### session

A workspace shell. Today's four machines stay; billing and reads are added. Source: kamp.us's app shell and snapshot.

- **Machines:**
  - `Workspace/Org` (have), ⇢ `org`; `Workspace/Session` (have), ⇠ `org` ⇢ `user`; `Workspace/Team` (have),
    ⇠ `user` ⇢ `team`; `Workspace/Badge` (have), ⇠ `team`.
  - `Workspace/Avatar` (step 1), persisted, ⇠ `user` from the session, undefined when signed out.
  - `Workspace/Status` (step 1), ⇠ `team` with no default provider, so its ref must name one.
  - `Workspace/Byline` (step 1), persisted, ⇠ `user` from the session (undefined when signed out) and `team` from
    the core team; counts each change of either it hears.
  - `Workspace/Inbox` (T9), persisted, ⇢ its messages; `Workspace/Digest` (T9), persisted, ⇠ a Date or undefined, NaN,
    -0, a Map, a Set, a class instance, an Option and a nested mix, and a reaction whose `when` reads `{ memory }`;
    `Workspace/ThreadView` (T9), persisted, ⇠ a tree whose replies point back (cycles).
  - `Workspace/Presence` (T9), never saved, ⇠ `user`; `Workspace/Dot` (T9), persisted, ⇠ a presence its ref names.
  - `Billing` (step 15), a lazy entry, ⇠ `org`.
- **Operations:** T `signIn` (have); R `profile`, `teams` (step 4); T `renameTeam` (step 4); T `updatePlan`
  (step 15).
- **Journeys:**
  1. Boot: org → session → teams → badges.
  2. Rename a team: `optimistic` on R `teams`.
  3. Billing: lazy adoption → T `updatePlan`.
  4. Sign out: `clear` → a new Runtime for the next account.
  5. Another tab signs out.
- **Features by step:**
  - **used today:** `Flow.input` value-named actors (`Workspace/Session` refs); `Flow.context`, `onContext`,
    `C.slot.change` (`Org` → `Session` → `Team` → `Badge`); `persist`, restore, reload (the workspace).
  - **step 1:** `ContextCycle`, `MissingContextProvider` (a cycle and a missing provider as Stories); a deep mailbox,
    no ending lost (sends well past the old scale to one `Badge`); `StorageRefused`, `NoPersistence` (a failed
    storage read:
    `NoPersistence`); storage failures: corrupt, quota, slow read, non-durable (a corrupt record; a non-durable
    provider); Runtime per scope, `dispose` (a new Runtime per account).
  - **step 4:** `O.x.subscribe`, `staleTime`, `gcTime`, `O.x.refetch` (R `profile`); `O.x.setData`, `O.x.invalidate`,
    `O.x.clear` (`clear` on sign-out); `optimistic` values on a read (T `renameTeam` on R `teams`).
  - **step 14:** multi-tab ownership (Web Lock, second tab) (another tab signs out).
  - **step 15:** lazy entries `{ id, load }`, adoption, dormant records (`Billing`); `EntryMismatch`, a failed load, a
    send to an unadopted entry (`Billing`'s failed load and `EntryMismatch`).
  - **step 18:** server rendering, hydration (the shell); `DehydrateCommitInFlight`, `DehydrateUnsettled`, `Hydration*`
    (a shell rendered for one user hydrated under another). Hooks over lazy billing (@task.V3.T30): the header's
    `PlanBadge` looks billing up and the `BillingPage` ensures it (`fixtures/session/billing-view.tsx`).
  - **React over lazy billing and records (@task.V3.T30; built, `tests/react/lazy.test.ts`,
    `reads.test.ts`):** no source (LazyFeatures O1, O2, O4; Host R15).
    - [x] The badge's lookup, its view and render leave billing Inactive and load nothing. built: "the plan badge's
      lookup".
    - [x] The page's ensure adopts billing at its commit with the machine its ref carries, no load. built: "the
      billing page's ensure". Wrong ending: a first render suspended with its sibling adopts nothing until it
      commits. built: "first render is suspended".
    - [x] A second copy of billing's module bound first: the page's boundary gets `EntryMismatch`. built:
      "adoption fails".
    - [x] After hydration the badge shows the server's billing while billing stays Inactive. built: "after hydration".
    - [x] An org renamed and saved in an earlier session, not held now, looks up to its record, never none (Host
      R15). built: "globex, renamed and saved". Disposed in this session, it looks up disposed with its last name;
      unreadable at boot, quarantined (Host I24). built: "renamed then disposed", "unreadable at boot".
- **Scenarios:**
  - **Server data (@task.V3.T115; built, `tests/hydration`, Stories in
    `fixtures/session/stories/hydration.ts`):** the shell and billing rendered on the server
    (`shellServerSetup`, scope `workspace`), and another account's (`otherShellServerSetup`). No source.
    - [x] Billing prepared with its ref is in the payload; on the client it stays unopened, a send drops
      `NotAdopted`, and opening it adopts the server's billing. built: `session/hydrated-billing`.
    - [x] A saved plan beats the server's when billing is opened after a reload. built: `session/saved-billing-wins`.
    - [x] An org renamed on the client: billing hears it once when opened. built: `session/client-rename-then-hydrate`.
    - [x] Another account's header throws `HydrationScopeMismatch`; two requests before ready throw
      `HydrationCrossRequest` (both in `gate.test.ts`); a navigation after ready applies. built:
      `session/navigation-after-ready`.
    - [x] Billing's plan change on the server is declined there (`NoPersistence`, a persisted machine on a server
      that saves nothing) and never sent from the client. built: `session/billing-change-in-flight`.
    - [x] A layout and a page of one request apply together before ready. built: `session/two-segments-before-ready`.
    - [x] Loads after ready, a failed load and a forged lazy id (host tests with `applyHydration`). built:
      `lazy.test.ts`.
    - [x] The guest's session, taken over by the first show, is still shown ten seconds later with the server's org
      name (Hydration R12, R17). built: `session/guest-kept` (a guard, green at requirements).
  - **The Hydrate boundary (@task.V3.T116; built, `tests/hydration/boundary/`):** the workspace page's views
    (`fixtures/session/workspace-page.tsx`: `WorkspaceShell`, `OrgName`, `GuestBanner`) and `PlanBadge`. No source.
    - [x] The shell renders on a server with no window: the layout's org name and the page's plan and notice,
      each from its own payload (the no-host boot below). built: "the workspace shell renders where there is no
      window".
    - [x] The billing page's boundary, committed after ready, loads billing once and adopts nothing; the server
      render of the badge reads the payload's billing without adopting (R11, R16). built: "the billing page's
      boundary", "the server-rendered plan badge".
    - [x] The guest's banner keeps its session, wired as its ref says, after the boundary unmounts (R17). built:
      "the guest's banner".
    - [x] Billing staged until a holding call is listed in the cut (R18). built: "billing's piece".
    - [x] The org a second page loads from its saved record is not held under `Hydrate` and opens as saved (R17).
      built: "under Hydrate, the org a second page loads".
  - **The UI bridge and playback (@task.V3.T108; built, `tests/presentation/`):** the mail screen, new machines
    beside the inbox: `Workspace/MailSearch` (a refused blank query, `EmptyQuery`) and `Workspace/RowMenu` (one
    row's menu open, `OtherRow`), app `fixtures/session/mail-app.ts`, Stories `session/mail-archive`, `mail-empty`,
    `mail-escape`, `mail-archive-closed` and `session/header-presented`. Views: the React inbox with Base UI's menu
    (`fixtures/session/mail-view.tsx`), the raw DOM inbox (`mail-dom.ts`), the header (`header-view.tsx`), shop's
    `quantity-box.tsx` and number-input's `presented-stepper.tsx`. Presentations in session's manifest:
    `presentations/mail.ts` (`inboxTour`, `inboxQuickTour`, `menuTour`, `emptySearchTour`, `escapeTour`,
    `closedArchiveTour`, `closedArchiveQuickTour`) and `presentations/header.ts` (`headerTour`). Machine
    `Workspace/DoorLock` holds a private event field. Source: the Plan's inbox (@plan.Presentation.O3); Base UI's
    `onOpenChange` reasons.
    - [x] Each declaration registers once and an archived row's leaves, React and raw DOM (V1); Strict Mode and
      100 renders keep five entries (V2); no observer, no entries (V10). built: `registry.test.ts`.
    - [x] Ada's trigger and not Bob's; a gap for Archive with the menu closed; a mismatch both ways with
      `EmptyQuery`; a wrong-row trigger is ambiguous and pauses; both renderers agree; a library callback on a
      frame change is ignored; Escape's step is `SentByCallback` (V3-V6, V13, V16). built: `lookup.test.ts`.
    - [x] One send per menu change with reasons in origin; skip, submit and merged refs; untrusted origin; null
      maps and unlisted callback events (V7, V8, V9, V15). built: `sends.test.ts`; trusted origin in Chrome:
      `tests/browser/presentation-origin.browser.test.ts`.
    - [x] Private event fields digested in exported evidence, a DOM node refused, a throwing builder, the same
      evidence as `Actor.send` (R1, R5, I7). built: `payloads.test.ts`.
    - [x] One recording, no evidence growth, unknown scenes refused, autoplay runs no builder, typing advances to
      the Story's frame, a backward move remounts, Pause and a wrong press during autoplay, pacing, stop,
      StoryPlayer (Testing V9, V11, V12, Q10). built: `playback.test.ts`.
    - [x] The three fixture views' sends (@plan.Presentation.O8 cases 1-6) on `session/header-presented`,
      `shop/checkout-steps` and `number-input/order-usual`. built: `fixture-views.test.ts`; the real views
      (`workspace-view.tsx`, `checkout-view.tsx`, `order-view.tsx`) are not converted yet.
    - [ ] Load and structure: 5,000 observed rows (V14), left to the bench (@task.V3.T14).
    - [x] Another build's payload hydrates as the server rendered, then shows the client's own org; one that does
      not decode carries nothing and throws nothing (R15, version skew). built: `version-skew.test.ts`.
  - **Lazy billing (@task.V3.T48; `tests/lazy/billing.test.ts`, `check.test.ts`):** `Workspace/Billing` (new, lazy,
    persisted, ⇠ `org`), T `updatePlan` over `BillingApi` (production `adapters/billing.ts`, fake
    `server/billing.ts`); the lazy app is `fixtures/session/stories/billing.ts`.
    - [x] A held plan change kept byte for byte while billing is unopened, a send dropped `NotAdopted`, then adopted
      with its unknown told once (Records T10). built: `session/billing-dormant`.
    - [x] Another org restored and not started keeps its saved name when billing is adopted. built:
      `session/billing-beside-restored`.
    - [x] The org renamed while billing is unopened: heard once at adoption. built:
      `session/billing-renamed-while-dormant`.
    - [x] Disposed actors leave billing adopted; a send then drops `NoRecord`, never `NotAdopted`. built:
      `session/billing-closed-stays-adopted`.
    - [x] A booting tab's send then open of billing: delivered. built: `session/billing-booting-tab`.
    - [x] An unreadable dormant record opens fresh at adoption. built: `session/billing-unreadable`.
    - [x] Billing's failed load and `EntryMismatch`: built: `flow check` projects `lazy-load-fails`,
      `lazy-wrong-machine`.
  - **Shell reads (slice T21):** `Workspace/Shell`, R `profile`, `teams`, T `renameTeam` (`optimistic`,
    `writes`); tests in `tests/session/shell-reads.test.ts`; registered with samples `session-shell`.
    - [x] `session/shell-reads` (refetch), `session/invalid-write`, `session/sign-out-clears`,
      `session/rename-shown-at-once` (read on the teams row). built: @task.V3.T123.
  - [x] **Usual:** two four-layer trees, a reload, a middle-layer rename (have). The shell paints before the session
    settles. Copies [App.test.tsx:217][kp-app] "invariant 1: the shell chrome paints while the session is isPending —
    with NO FateClient mounted". built: `session/usual`, `session/shell-before-session`.
  - [x] **Load:** L5: context waves under a held store (have, in `seededStress`). built: `session/stress-36`. L2: sends
    to one badge well past the old 1,024, none refused, no ending lost, doubled or made up, timed on the bench: a
    runtime test over `workspaceSetup`. built: `tests/session/workspace.test.ts` (20,000 pings).
  - **Structure:**
    - [x] S1 × 4 under L5 (have), with S9 at the badges: only badges are touched after the reload. built:
      `session/usual`, `session/fan-out`.
    - [x] S1 × {8, 32} corrected: a definition cannot read its own kind as context, so a chain needs one definition per
      layer; the workspace's four layers are its deepest chain.
    - [x] S2 × {24 (have), 64, 5,000} under L5. built: `session/fan-out`, `session/wall`, and
      `session/stress-wall` (5,000 saved badges), built on call and run by `tests/session/workspace.stress.test.ts`.
    - [x] S3: two roots (have). S4: the team (have). S5: `guestTeam` (have). built: `session/usual`.
    - [x] S6 × {parent first, child first, forgotten, signed out, reloaded}. built: the `parentUnderChildren` builder
      (refused `BlockedByDependents`, Actors R20), `session/child-first`, `session/team-forgotten`,
      `session/signed-out-undefined`, `session/usual`.
    - [x] S6 returned and reloaded with S4: the new `Workspace/Byline` reads the session's user and the team's name
      (a diamond with a direct edge); it comes back after both changed, hearing each once, then a reload owes only its
      unknown user (Actors R9, R18). built: `session/byline-returns`.
    - [x] S7: a missing provider, the new `Workspace/Status` with no team: refused `MissingContextProvider` by
      `ensureActor` and by a Story's ensure (Actors R18). built: the `missingTeam` builder.
    - [x] S7: the live badge's ref naming another team, refused `ConflictingActorRef` (Actors R5). built: the
      `conflictingBadge` builder.
    - [x] S5: the guests' badge opened before the guests' team, which binds the session its own ref names, so
      opening the team later is the same identity (Actors R5, R18). built: `session/guest-badge-first`.
    - [x] L4 over every context Story, builders' runnable steps included: a second reload at every position hears
      nothing the first did not, and an end reload of 0, 1 or 3 hears the same (Actors R9, R19). built:
      `tests/rules/reloads.test.ts`.
    - [x] S5 never saved: the guest's dot starts the guest's presence by its own ref, and a return by a send and a
      reload with nothing open keep that binding (Actors R18). built: `session/guest-dot-returns`.
    - [x] S7 nested: a badge whose ref names the live guests' team bound to another session, refused
      `ConflictingActorRef` (Actors R5). built: the `nestedConflictingTeam` builder.
    - [x] S7: a cycle, corrected: a cycle needs two definitions that read each other as context, which module order
      cannot build without a stand-in definition of the same id (`tests/actors/context.test.ts` uses one), so no app
      reaches `ContextCycle`; whether that refusal should stay is the user's call.
  - **Edges:**
    - [x] E2: an undefined user, read by the new `Workspace/Avatar` after a sign-out, saved and restored. E1: an empty
      user. built: `session/signed-out-reloaded` (the undefined user is saved, so the reload hears nothing),
      `session/signed-out-undefined`.
    - [x] Consumers well past the old scale, each heard: a context update never counts toward the loop guard
      (Pending D13 (merged; text at accf8012d)). built: `session/wall`, `session/avatar-wall`, `session/stress-wall`.
    - [x] E7: a corrupt saved record, quarantined. Copies [snapshot.test.ts:108][kp-snap] "returns null on a corrupt
      (non-JSON) payload, no throw". built: `session/corrupt-record`.
    - [x] E2, E5: every value kind a slot's select returns (a Date or undefined, NaN, -0, Map, Set, class instance,
      Option,
      nested mix, cycles) heard once per change and never at a reload; a `when` reading `{ memory }` hears one change
      per slot change
      and keeps the slot's baseline across a reload (Actors R18, R19; Turn R22). built: `session/digest-heard`,
      `session/thread-heard`,
      `session/digest-quiet`; the inbox samples set in the generator.
    - [x] E3 corrected (Pending D23 (merged; text at accf8012d), no codec bounds): 5,000 calendar days selected by a saved and an unsaved
      consumer, saved and restored with nothing made up or lost; a 3,001-row log under three reactions whose `when`
      reads memory;
      a step the store refuses restores a consistent world. built: `session/stress-agenda-long`,
      `session/archive-large`, `session/digest-refused`, `session/unread-recovers`.
    - [x] E7: a record naming a last-seen form no release wrote, quarantined, never thrown; a format-1 record steps to
      format 2 with nothing made up (Restore R5). built: `session/corrupt-seen`, `session/format-one-avatar`.
    - [x] Context edge values (@plan.Pending.D22): each value kind (undefined, Option, Date, NaN, -0, Map, Set, class
      instance) across repeated reloads, hearing nothing made up (Actors R9, R19). built: `session/digest-heard`,
      `session/digest-quiet`. A cyclic selection never crashes the run. built: `session/thread-heard`. A value at and
      past the measured depth limit (Pending D26 (merged; text at accf8012d)). built: `session/lists-at-depth`, `session/folders-at-depth`,
      `session/maps-at-depth`. A source that fails then recovers (Turn R25). built: `session/unread-recovers`.
    - [ ] Stress and mix reach of the inbox: 64 and more digests on one inbox under L5, and the inbox samples in the
      mix and the pair sweep. left: no owner Task (routed to the orchestrator); the mix and the pair sweep take one
      samples set per fixture.
    - [x] E3: an oversized record, quarantined unread. Copies [snapshot.test.ts:123][kp-snap] "returns null on an
      oversized payload without parsing it". built: `session/stress-oversized-record`.
  - **Combinations:**
    - [x] An identity switch drops the old identity's saved data. Copies [App.test.tsx:692][kp-app] "AC3: an identity
      switch A→B tears down the PREVIOUS identity's snapshot" and [App.test.tsx:711][kp-app] "AC3: sign-out / account
      deletion (A→signed-out) tears down A's snapshot". built: `session/new-account-runtime`.
    - [x] A record written under one user never restores under another. Copies [snapshot.test.ts:364][kp-snap] "a
      snapshot written under user A does NOT hydrate under user B". built: `session/new-account-runtime` ("bob").
    - [x] A failed storage read starts with no persistence and never overwrites saved data; a refused write keeps the
      live state and saves the newest later (Restore R9). built: `session/refused-load-keeps-data`,
      `session/refused-write-retries`.
    - [x] A failed storage read with a sign-in queued: StorageFailure first, then the sign-in, ending `NotSent {
      NoPersistence }` (Pending D17 (merged; text at accf8012d)). built: the React case in
      `tests/pending/adapters/boot-queue.test.ts` (green at requirements: React's pre-attach handles queue).
    - [ ] Words made before ready keep their order across handles (Host R18): the settings bar's and the header's
      renames, made while Inert and while booting; a closed bar's rename; a refused attach. red:
      `tests/pending/adapters/boot-queue.test.ts` over `fixtures/session/settings-view.tsx`.
    - [x] A non-durable store: a second `layerMemory()` boots empty, builds of one Layer share. built:
      `tests/restore/memory-store.test.ts` (green at requirements).
  - [x] **Variety:** singleton providers here, a keyed provider in `pay` (`Cart`, named by its owner). built:
    `session/usual`, `shop/browse`.
  - [x] **Variety:** eager and lazy entries. built: `session/billing-dormant` (`org` eager, `billing` lazy).
  - **Findings:**
    - [x] A signed-out boot restores nothing signed-in. Copies [App.test.tsx:725][kp-app] "identity-scoped: a signed-out
      settle hydrates NO authed snapshot (anon owns none)". built: `session/new-account-runtime` ("next").
    - [x] A boot with no host page degrades without throwing. Copies [boot.test.ts:24][kp-flags] "returns undefined when
      there is no window (outage fallback / flag off) — no throw". built: "the workspace shell renders where there is
      no window" (@task.V3.T116).
    - [x] A context update never counts toward the loop guard, so it never waits (Pending D13 (merged; text at accf8012d)). built:
      `session/avatar-wall`.

  - **Tabs (@task.V3.T112; Persistence O7, Host R16):**
    - [x] A second tab boots without persistence: its rename is never saved. built: `session/second-tab`.
    - [x] No `navigator.locks` with three openers, the owner closing. built: `session/three-openers-no-locks`.
    - [ ] Server words (`late`, `never`, `duplicate`, `refuse`, `close`, `{ times }`) in chat and wizard, for variety.
      left: @task.V3.T29, the Story words across fixtures.

### command-palette

An editor's command palette, grown with a workbench around it. Source: ui-sdk's command tests.

- **Machines:**
  - `Palette/Palette` (have), shared. From step 3 it emits `CommandRan` when a run starts. It takes no `props`: it
    is shared and persisted, and a machine with props has no shared actors (@plan.Runtime.O3); corrected at
    @task.V3.T76's requirements.
  - `Palette/Menu` (step 5), local, made by a view beside its editor: commands, auto-highlight, the typed text's
    wait and visibility are `props`; emits `Chose { command, label }`; `onProps` repairs the highlight and clears
    on hide. Replaces the `Configure`-event mirror for a view-owned list.
  - `Workbench` (step 1), shared, holding the open documents, which the palette reads as context; from step 3 it
    hears `CommandRan` and opens that document. It does not send: it mirrors data, which context and `onContext`
    already do (the orchestrator, 2026-11-19).
- **Operations:** T `runCommand` (have).
- **Journeys:**
  1. Run: open → type → highlight → T `runCommand` → `Workbench` opens the document.
  2. Pages: frames with Back.
  3. Live list: the palette reads a new list from `Workbench` mid-search.
- **Features by step:**
  - **used today:** guards, `deny`, `check` (`Palette/Palette`'s `deny`); `reject`, `NotSent { Rejected }` (T
    `runCommand`); endings, `Flow.uncertain`, `unknown` (`Palette/Palette`); `persist`, restore, reload
    (`Palette/Palette`).
  - **step 1:** `Flow.context`, `onContext`, `C.slot.change` (the palette reads the `Workbench`'s documents).
  - **step 3:** `emits`, `onEmit` (`CommandRan`, heard by `Workbench`).
  - **step 5:** `props`, `onProps` (`Palette/Menu`'s commands and settings, with defaults); `createActor`,
    `disposeActor` (a local menu per view).
  - **step 18:** `useActor` (React) (Strict Mode): `CommandMenu` (`fixtures/command-palette/menu-view.tsx`)
    passes the editor's commands as props and hears `Chose` by `useOnEmit` (@task.V3.T30). In Story renders
    (@task.V3.T177; red at requirements, `fixtures/command-palette/pending/menu-harness.tsx`,
    `tests/pending/react-rules/apps.test.ts`), Strict Mode frame highlights, closed `Focus`, turn-ordered emits,
    handler name changes, and throwing handler fault isolation run under `runRules`.
- **Scenarios:**
  - **Emits and props (@task.V3.T127, @task.V3.T76; red at requirements, `tests/pending/command-palette/`):**
    - [x] Usual: a run tells once at its start, in turn order; a page, a disabled run and a running one tell
      nothing. Shaped on [command.test.ts:242][ui-command] "Enter runs the highlighted command, and a Promise marks
      it pending". built: `palette/told-ran`.
    - [ ] A failed run, a lost answer and a retry tell nothing more; a reload tells nothing. red:
      `palette/told-failed`, `palette/told-reloaded`.
    - [x] Listeners (Host R3, I4): getSnapshot at the emit shows its turn; a throwing listener is reported and the
      next runs; listener and turn order; a stopped one hears no more; one added mid-delivery waits for the next
      publication; a menu disposed in its last turn's slice still tells; a payload failing its Schema refuses the
      turn. built: the host tests in `told.test.ts`.
    - [x] Props: defaults before use, create overlays, `setProps` merges (undefined restores the default), an equal
      patch is silent, a patch keeps its mailbox place, a bad patch is `PropsRefused`, a patch to a menu disposed in
      the same slice is dropped. Shaped on [create-listbox.test.ts:249][ui-listbox] "typing filters the bound
      options, and the highlight leaves with its option". built: `palette/menu-usual`, `palette/menu-shrunk`,
      `palette/menu-defaults` and the host tests in `menu.test.ts`.
    - [x] Every reader of props: guard, `updateMemory`, an emit mapper, a delay, `restartOn`, `paused` and `keys`.
      built: `palette/menu-waits`, `palette/menu-flash`, `palette/menu-guard` (`menu-check.ts`),
      `tests/turn/placements-and-check.test.ts`.
    - [x] Load: L5, 64 runs in a row under held answers, each told once in order. built: `palette/load-told-burst`. L5,
      200 props patches in a row while the palette's run is held, served in order. built: the host test in
      `menu.test.ts`.
    - [x] Samples with E codes for props patches: built: `samplesOf` over a machine Story
      (`tests/generated/samples-edges.test.ts`, Palette/Menu), @task.V3.T97.
  - [x] **Usual:** open, search, run (have). Pages are the items of their command. Copies
    [command.test.ts:193][ui-command] "pages are the items of the command with that value". built: `palette/usual`,
    `tests/command-palette/palette.test.ts` (PALETTE-PAGE-1).
  - [x] **Load:** entries at real scale, timed on the bench (have 1,000 and 10,000; 300,000 in a record past 16 MiB).
    Typing bursts under a held store, no source. built: `palette/large-list`, `palette/stress-huge-list`,
    `palette/typing-under-held-store`.
  - [x] **Load** corrected: one keystroke over 10,000 entries. Copies [command.test.ts:155][ui-command] "10,000 items: a
    fuzzy keystroke stays well under a frame". Ranking speed is the fixture's own code, and no test times it; with no
    codec bounds (Pending D23 (merged; text at accf8012d)) a 10,000-entry list is a bench case for a later Task.
  - [x] **Structure:** S1: frames 1, 8 and 64 deep with Back and Escape, S9 at the deepest: 1 (PALETTE-9, PALETTE-10
    with Escape), 8 with a reload at the deepest, 64 saved and restored whole. built: `palette/frames-8`, the
    `framesSixtyFour` builder. S3: two palettes. built: `palette/two-palettes`.
  - [ ] **Structure:** each palette with its own workbench, read as context. left: needs the palette to declare a
    context slot, an edit to an old machine for a later Task; no send (the orchestrator, 2026-11-19).
  - [x] **Edges:** an empty query keeps the source order. Copies [command.test.ts:120][ui-command] "an empty query keeps
    the source order". built: `palette/empty-query-order`. E3: entries at real scale, timed (`largeList`). built:
    `palette/large-list`.
  - [x] **Combinations:** the pair sweep (have). built: the `palette` pair sweep.
  - [x] **Combinations:** Strict Mode (step 18): the editor's menu highlights the first command of the list it
    passes from its first frame, and one menu is made (React O2). built: `tests/react/props.test.ts`, "the
    editor's menu highlights". Shaped on [create-listbox.test.ts:249][ui-listbox].
  - [x] **Variety:** a shared palette and a local menu. built: the `palette/menu-*` Stories (@task.V3.T76).

### number-input

An order form of steppers, grown around today's stepper. Source: ui-sdk's number-input tests.

- **Machines:**
  - `Number/Stepper` (have), shared. From step 6 it is local and declares `props` (`value`, `min`, `max`, `step`,
    `percent`, `fractionDigits`, `wheel`, `disabled`) with defaults and emits `Change { by }`, as @task.V3.T78 scopes
    [proposed] (the value as a prop against W8b's value in memory is the user's question on @task.V3.T78).
  - `Number/OrderForm` (step 6), shared, persisted; the view makes a stepper per line and relays its `Change` as
    `Quantity`, since a machine does not hear another's emits.
- **Operations:** R `stock` (step 6, feeds `max`); T `saveOrder` (step 6, `latest`).
- **Journeys:** 1. Order: R `stock` → steppers get `max` → hold to repeat → each step emits `Change { by }`, which
  the view relays as `Quantity` → T `saveOrder`.
- **Features by step:**
  - **used today:** compound `states` (`Number/Stepper`); guards, `deny`,
    `check` (`Number/Stepper`); `schedules` with `armOn` (hold to repeat).
  - **step 6:** `props`, `onProps` (`min`, `max`, `step`, with defaults); `emits`, `onEmit` (`Committed`, heard by
    `OrderForm`); `createActor`, `disposeActor` (steppers local to `OrderForm`); `resource`, `O.x.lookup` (R `stock`);
    `latest`, `Superseded` (T `saveOrder`).
  - **step 18:** `useActor` (React) (Strict Mode): `QuantityPicker` and `OrderLines`
    (`fixtures/number-input/line-stepper.tsx`), the controlled stepper with `props` and `useOnEmit`
    (@task.V3.T30).
- **Scenarios:**
  - **React (@task.V3.T30; built, `tests/react/props.test.ts`):** no source (React O2,
    Changes R20).
    - [x] Before attach the picker shows the stock as max and the quantity as value. built: "before attach".
    - [x] Stock 3, 5, an equal 5: one props update. built: "stock 3 then 5". A prop left out returns to its default.
      built: "a prop left out".
    - [x] Wrong ending: a child's effect pressing + in the commit that lowered max to the value is refused
      `AtBound`. built: "a child's effect".
    - [x] Strict Mode: one stepper made with the render's props, no props update at mount. built: "one stepper".
    - [x] Wrong ending: a render lowering the stock, discarded while its sibling suspends in a transition, queues no
      props update; its commit queues one. built: "a render that lowers the stock".
    - [ ] **Story `render` props (@task.V3.T177; red at requirements, `tests/pending/react-rules/apps.test.ts`,
      `fixtures/number-input/pending/picker-views.tsx`):** props-from-render (`QuantityPicker`, layout props before
      child effect, discarded `{ transition: true }` vs urgent `render`) run as Story steps under `runRules`.
  - [x] **Props and emits (@task.V3.T78; `tests/number-input/stepper.test.ts`):** built: NUMBER-1 to NUMBER-12 on
    the new face and `number-input/edges`, `-max-lowered`; the order form in `tests/number-input/orders.test.ts`:
    `number-input/order-usual`, `-order-restocked`, `-load-order-many` (S2 × 64), `-order-unstocked`; samples
    `number-input` (the order form) with its saved stress `number-input/stress-36`.
  - [x] **Usual:** step, hold, type, blur. Stepping stops on the grid. built: `number-input/usual`, `NUMBER-2`. Copies
    [number-input.test.ts:53][ui-number] "End and the increment button stop at the highest value on the step grid".
  - [ ] **Load:** 150 gestures with reloads, built: `number-input/stress`. Thousands of turns: left, the count is the
    recorded one (counts change only by a recorded re-measurement).
  - [ ] **Structure:** S2: 64 lines in one form, built: `number-input/load-order-many`. S6 × {form first, stepper
    first} during a hold (@task.V3.T30; built, `tests/react/lifecycle.test.ts`): form first, the page
    re-ensures a fresh form and the line goes, "form first"; stepper first, the disposed stepper shows its last
    props, disposed, never its initial snapshot, and asks nothing more, "stepper first".
  - [x] **Edges:** typed junk; E6: 2^53; a step of 0 or less; min above max. built: `number-input/edges`,
    `NUMBER-6`. A step from an empty field starts at 0,
    clamped into the bounds. Copies [number-input.test.ts:176][ui-number] "steps from empty start at 0, within the
    bounds".
  - [ ] **Combinations:** props and emits (step 6), built: `number-input/usual`; the view relaying `Change` as
    `Quantity` (step 18): built, `tests/react/props.test.ts`, "each line's stepper"; Strict Mode: the React
    item above.
  - [x] **Findings:** a user's change back to an earlier value after one set from outside. built: `NUMBER-7`. Copies
    [number-input.test.ts:185][ui-number] "a commit after a value set from outside reports the user's change back to an
    earlier value".

### player

Multi-room audio, grown with a household around today's player. Source: no source.

- **Machines:**
  - `Music/Player` (have), shared per room.
  - `Household` (step 1), shared, holding refs to rooms and sending `Play` to a group.
  - `Speaker` (step 11), shared per room, reading S `speakerState`.
  - `SleepTimer` (@task.V3.T81), shared per room, unpersisted; its `Set.after` is a `DurationFromMillis` field and
    drives a computed delay.
- **Operations:** T `play` (have, `cancel`); S `speakerState` (step 11, `latest`, `Feed.callback`).
- **Journeys:** 1. Play: play → history back to the last sub-state (have). 2. Group: `Household` plays a group.
  3. Buffering: `Speaker` shows the speaker's reports. 4. Sleep: set a room's sleep timer, cancel it.
- **Features by step:**
  - **used today:** compound `states` (`Music/Player`); `S.X.history`, `history.child`, `S.previous.history`
    (`Music/Player`); `Flow.input` value-named actors (`Music/Player`, named by room); `Flow.private` (`Music/Player`);
    `schedules` with `armOn` (the position tick); `concurrency: "cancel"` (T `play`); endings, `Flow.uncertain`,
    `unknown` (`Music/Player`).
  - **step 1:** `send(ref, event)` (`Household` sends `Play` to grouped rooms).
  - **step 11:** `delivers: "latest"`, `Feed.callback`, `dropAt` (S `speakerState` into `Speaker`). built:
    `player/speaker-shared-delivery`, `player/speaker-release-overdue`, `player/speaker-ignore-abort`.
  - **@task.V3.T81:** an event field whose Schema transforms (`SleepTimer`'s `DurationFromMillis`), the third app.
- **Scenarios:**
  - [x] Usual and stress (have). built: `player/usual`, `player/stress`, `player/stress-36`.
  - [x] L1 × 16 rooms playing at once under L5 (bursts of seeks). built: `player/sixteen-rooms`.
  - [x] `Household` plays a group of rooms together, one room at a time by a send to itself. No source. built:
    `player/group-play`; S2 × 64: `player/group-of-64`; forty plays past the guard in total: `player/group-replays`;
    one play whose sends pass the guard though its chain does not: `player/group-past-guard`;
    a room in its grace, an ended unpersisted room, a disposed and an unopened room, a room name with no encoded
    form: `player/group-in-grace`, `player/group-room-ended`, `player/group-rooms-absent`, `player/group-bad-room`
    (Actors R13, R16, I25).
  - [x] S6 × {room disposed, room reloaded} while its tick is armed. built: `player/room-disposed`,
    `player/room-reloaded`.
  - [x] E1: an empty room. built: `player/empty-room`. E3 corrected: a room is its player's name, not a key; a long
    room name round-trips, timed. built: `player/long-room` (a million characters). Samples `player-room-edges`:
    both rooms play, pause, resume and stop; the label is derived where it is shown (Compile R5).
  - [x] A seek far past any track and a negative seek, taken as given (the player keeps no track length). built:
    `player/seek-edges`.
  - [x] Sleep timer (@task.V3.T81): set for half an hour, a millisecond short and at it; cancelled. built:
    `player/sleep-timer`. L1 × 16 timers. built: `player/sixteen-timers`. E5: 0 ms and 2^31 − 1 ms, a millisecond
    short and at it; −1 ms inverted (Turn R14: counts as zero; the runtime refuses the turn), owner to be routed;
    2^31 ms refuses the Set's turn. built: `player/sleep-timer-edges`. E2, E7: a duration `null`, `undefined` or its
    milliseconds, refused `InvalidEvent`. built: `tests/player/sleep-timer.test.ts`. Samples: `sleep-timer`. No source.

### wizard

An insurance quote with an inspection booking. Its booking half (a slot held, then taken meanwhile) is what no other
app carries. Source: Cal.com's booker
(<https://github.com/calcom/cal.com/blob/main/packages/features/bookings/Booker/store.ts>, a flow, not checked
here) for the booking; no source for the quote.

- **Machines:**
  - `Quote` (step 2), shared, with its steps as compound states.
  - `Vehicle` and `Driver` (step 2), `subroutine`s; `Driver` is reused for each extra driver.
  - `Explainer` (step 15), a lazy entry.
- **Operations:** R `postcode`, `slots` (step 4); T `holdSlot` (step 4, `reject`), `submitQuote` (step 4).
- **Journeys:**
  1. Quote: forward → Back by history → R `postcode` → T `submitQuote` once.
  2. Book: T `holdSlot` → the slot is taken meanwhile → pick again.
  3. Explain: open the explainer (lazy).
- **Features by step:**
  - **used today:** `schedules` with `armOn`, `disarmOn` by token and computed delays (`Booking`'s hold expiry and
    warning); `persist`, restore, reload (`Booking`).
  - **step 2:** compound `states` (`Quote`'s steps); `S.X.history`, `history.child`, `S.previous.history` (Back through
    `Quote`); guards, `deny`, `check` (`Quote` checks each step);
    `subroutine` with exits (`Vehicle`, `Driver` (reused)) (@task.V3.T110); `persist`, restore, reload (`Quote`).
  - **step 4:** `resource`, `O.x.lookup` (R `postcode`, `slots`); `reject`, `NotSent { Rejected }` (T `holdSlot`);
    endings, `Flow.uncertain`, `unknown` (T `submitQuote`).
  - **step 7:** release versions, saved-shape reset, migration (release 2 adds a step).
  - **step 15:** lazy entries `{ id, load }`, adoption, dormant records (`Explainer`); `EntryMismatch`, a failed load, a
    send to an unadopted entry (`Explainer`'s failed load).
- **Scenarios:**
  - **Lazy explainer (@task.V3.T48; `tests/lazy/features.test.ts`):** `Explainer` (new, lazy, persisted, named by
    topic); the lazy app is `fixtures/wizard/stories/explainer.ts`.
    - [x] A page turn before opening drops `NotAdopted`; reopened after a reload on the page left. built:
      `wizard/explainer-opened`.
    - [x] The explainer's failed load: built: `flow check` project `lazy-load-fails` (a Story never loads).
  - **Fragment emits after a reorder (@task.V3.T128; red at requirements, `tests/pending/wizard/priced.test.ts`):**
    `Quote` gains `PreviewCover`, which reprices every `Addon` copy; each emits `Repriced`. One declaration each:
    the product cannot flash the repriced rows without it. No source.
    - [ ] Emits in the picked list's order, again after `ReverseAddons`, and after a removal. red:
      `wizard/priced-reordered`.
    - [x] No copies: nothing; a reload: nothing; the next preview: once. built: `wizard/priced-none`.
  - [x] **Quote (@task.V3.T109, built):** `Driver` at two depths and
    `Vehicle`: `wizard/quote-usual`, `-back-mid-driver` (the wrong ending), `-second-skipped`, `-reloaded-deep` (S9),
    `wizard/quotes-many` (S3 × 16). Samples `wizard-quotes`.
  - **Slot picker (slice T21; written red at requirements, checked at the build's close):** `SlotPicker`
    (grown, `machines/slot-picker.ts`), R `area` (fresh an hour), R `slots` (gcTime 0), T `holdSlot` (`reject`).
    - [x] Usual and freshness: `wizard/slots-usual` (@task.V3.T122). Mapper input: `wizard/slot-taken`,
      `wizard/double-pick` (@task.V3.T121).
    - [x] Input refused at run time: `wizard/blank-postcode` (E1, E7). gcTime 0: `wizard/day-changed`. No retry
      loop: `wizard/uncovered-not-retried`. Samples `wizard-slots`. No source (Cal.com not checked). built:
      @task.V3.T122.
  - [ ] **Usual:** forward through every step, Back by history, submit once.
  - [ ] **Load:** L2: 64 queued Next and Back events; a double submit; L1 × 16 wizards; L4.
  - [ ] **Structure:** S1: a subroutine in a compound in a compound, four deep, with history through each and S9 at the
    deepest; a step left while its lookup is in flight; S3 × 16.
  - [ ] **Edges:** a history never entered; E2; E5 at −1, 0, 2^31 − 1 and 2^31 ms; empty answers.
  - [ ] **Combinations:** release 2 adds a step to `Quote`: left: @task.V3.T110, needs `Quote`. Release 2 adds a
    terms step to `Booking` and saves `SlotPicker`; a rollback resets the booking and keeps the picker's records
    unread (persist off), forget removes them, the release back reads them (`tests/wizard/releases.test.ts`). built:
    `wizard/release-upgraded`, `wizard/release-restamped`, `wizard/release-past-due`, `wizard/rolled-back`,
    `wizard/rolled-back-unread`, `wizard/rolled-back-forgot`, `wizard/rolled-forward`. The lazy explainer (step 15).
  - [ ] **Variety:** the same subroutine at two depths.
  - [ ] **Findings:** a month change clears the held slot (Cal.com's `setMonth`, not checked here).

### search

Product search with a results pager. Source: ui-sdk's async loads; kamp.us's search and feed.

- **Machines:**
  - `SearchPage` (step 4), shared, with `Filters` as a trait; server rendered from step 18.
  - `ResultList` (step 4), local.
  - `Pager` (step 5), local, ◂ `ResultList`'s view, with `props` and the `PageChanged` emit.
  - `Saved` (step 4), shared.
- **Operations:** R `suggestions`, `results`, `saved` (step 4); T `saveSearch` (step 4).
- **Journeys:**
  1. Type: R `suggestions`; the latest wins.
  2. Search: R `results` → page with `Pager`.
  3. Filter: the previous results stay shown.
  4. Save: T `saveSearch` → `invalidate` R `saved`.
- **Features by step:**
  - **step 4:** guards, `deny`, `check` (`SearchPage`); `trait` (`Filters` on `SearchPage`); `ConflictingActorRef`,
    duplicate `.each` key, missing service (a missing service refused at boot); `createActor`, `disposeActor`
    (`ResultList`); `late` handlers, `LateMayNotLeave` (a late `results` ending after the page left); `resource`,
    `O.x.lookup` (R `suggestions`); `O.x.subscribe`, `staleTime`, `gcTime`, `O.x.refetch` (R `results`); resource
    `subscribe.each` (R `results` per facet); `placeholder({ previous, input })` (R `results` on a filter change);
    `O.x.setData`, `O.x.invalidate`, `O.x.clear` (`invalidate` R `saved` after T `saveSearch`); `notSent:`, `otherwise`,
    `Flow.ignore`, mapper `Defect` (R `results` maps `otherwise`); canonical keys, `InvalidKey`, `KeyOmitsInput` (bigint
    and `KeyOmitsInput` cases on R `results`).
  - **step 5:** `props`, `onProps` (`Pager`); `emits`, `onEmit` (`Pager`'s `PageChanged`).
  - **step 18:** `useActor` (React) (`Pager` in a view: `ResultsPager`, `fixtures/search/pager-view.tsx`,
    @task.V3.T30); server rendering, hydration (`SearchPage`: `SearchPageView`, `fixtures/search/search-page-view.tsx`,
    built by @task.V3.T116, `tests/hydration/boundary/catalog.test.ts`);
    `DehydrateCommitInFlight`, `DehydrateUnsettled`, `Hydration*` (a saved shape that doesn't match
    (`HydrationIncompatible`); carried by shop's header, @task.V3.T115).
- **Scenarios:**
  - **Pager (@task.V3.T76; red at requirements, `tests/pending/search/pager.test.ts`):** in the app `searchPaged`
    beside the result lists.
    - [ ] Usual: moves tell the page and offset; past the end, no such page and the same page are refused. red:
      `search/pager-usual`.
    - [x] Wrong ending: results shrinking below the page move it by a reaction after a props-only publication; an
      equal total is silent; growth moves nothing; emptying goes to the one page. Shaped on
      [pagination.test.ts:328][ui-pagination] "a controlled page past a shrinking count shows the last page" (that
      test clamps a controlled page; here the pager owns its page). built: `search/pager-shrunk`.
    - [x] E1 defaults and E6 totals at 2^53; E7 refused patches. built: `search/pager-defaults`, `search/pager-edges`.
    - [x] Load: L5, 96 totals in a row, the page moving only when one drops it. built: `search/pager-burst`. Reload at
      every step: the pager comes back from the Story's props as last set.
    - [ ] Variety: props in a third unrelated app. built: number-input's `Stepper` (@task.V3.T78); left: @task.V3.T73
      (kanban's `AssigneePicker`), which needs its own step. The React `props` option is in four apps
      (@task.V3.T30): number-input, command-palette, search and kanban's card menu.
  - **Pager in a view (@task.V3.T30; built, `tests/react/props.test.ts`, `emits.test.ts`,
    `views.test.ts`):** no source.
    - [x] Results shrinking below the page move the pager to the last page; the list hears it once. built: "results
      shrinking". Shaped on [pagination.test.ts:328][ui-pagination].
    - [x] A page size of 0 throws `SchemaValidation` (`PropsRefused`) to the boundary; no pager. built: "a page size".
    - [x] Read the page again tells the list its page with no snapshot change (Host R3). built: "Read the page
      again".
    - [x] A label selector that throws runs once per page it cannot name; a reset over the same page rethrows the
      same error unrun; the next move retries (React O5). built: "the label's selector".
    - [x] Refused shapes: a prop colliding with a memory field, state, trait, operation or emit; a prop with no
      default; a ref on a machine with props. built: the builders in `pager.test.ts`.
    - [ ] **Story `render` selector cache (@task.V3.T177; red at requirements, `tests/pending/react-rules/apps.test.ts`,
      `fixtures/search/pending/page-boundary.tsx`):** shared `page` boundary selector throws once per snapshot and
      rethrows cached across resets and `otherPage` moves under `runRules`.
  - [x] **Filters (@task.V3.T109, built):** a root trait on `SearchPage`
    reset by the query: `search/filters-usual`. Samples `search-filters`.
  - **Slice T21 (written red at requirements, checked at the build's close):** `Typeahead` (registered);
    `SearchPage` and `Saved`, registered by @task.V3.T123, with the grown app in `results-app.ts`.
    - [x] Box: `search/latest-wins` (guard), `search/repeat-query` (fresh, Collect), `search/two-boxes`,
      `search/blank-query`, `search/stress-typing-burst` (L5, 14), `search-box/stress-36`; S7 builder
      `missingSearch`. built: @task.V3.T122 (S7: @task.V3.T121).
    - [x] Results (placements, `refetch`, `invalidate`, `clear`, a save's `writes`): `search/results-usual`,
      `shared-results`, `refresh-joins`, `clear-results`, `closed-mid-read`, `turned-mid-read`, `saved-write-wins`,
      `saved-unsure`. built: @task.V3.T123, registered with samples `search-results`.
  - [ ] **Usual:** type, results, a cached repeat, a refetch after the stale time. The field follows the URL's query
    with no stale second source. Copies [App.test.tsx:642][kp-app] "reads q live — a different query renders a different
    echoed value (no stale/double source)".
  - [ ] **Load:** L5: keystroke bursts; L3; L1: a thousand distinct keys collected by `gcTime`.
  - **Structure:**
    - [ ] S2: one read shared by 64 `ResultList`s under L5.
    - [ ] S8: `subscribe.each` as facets change under L5. left: no S row in `search` yet; `subscribe.each` itself is
      built (@task.V3.T25, `home`).
    - [x] S2: `search/stress-many-lists` (64 `ResultList`s, local, under one read). built: @task.V3.T122.
    - [ ] S3: two search pages sharing no entries.
    - [ ] S6 × {page first, list first} under live reads; late answers dropped. Copies
      [restore-late-items.test.ts:123][ui-late] "stops waiting for the items once destroyed".
    - [ ] S7: a missing service refused at boot by name.
  - [ ] **Edges:** E1: no rows and an empty query; a stale time of 0; E3 and E6: long keys and a bigint
    key; total 0 and a page past the last.
  - [ ] **Combinations:** the pager's props and emits (step 5); hydration then a client edit (step 18).
  - **Findings:**
    - [ ] A stale load never lands and its request aborts. Copies [trigger-menu.test.ts:183][ui-trigger] "a stale load
      never lands, and its signal aborts".
    - [ ] A newer write of the same value survives late items. Copies [restore-late-items.test.ts:102][ui-late] "keeps a
      newer write of the same value once the items arrive".
    - [ ] Results landed under another identity are never shown. Copies [panoFeedOverlay.test.ts:32][kp-overlay]
      "rejects an overlay landed under a DIFFERENT identity (never foreign state)".
    - [ ] A bare shortcut key typed in a field is not a command. Copies [searchShortcut.test.ts:17][kp-shortcut] "does
      not match a bare K (so typing 'k' in a field is untouched)".

### home

A smart-home dashboard. Source: ui-sdk's toast pause reasons for `pausedBy`; Supabase realtime-js
(<https://github.com/supabase/realtime-js/blob/master/test/RealtimeClient.resilience.test.ts>, not checked here).

- **Machines:**
  - `House` (step 2), shared, ⇢ `mode`.
  - `Zone` (step 2), shared, named by zone, ⇠ `mode` ⇢ `zoneMode`.
  - `Room` (step 2), shared, named by room, ⇠ `zoneMode`, with `Panel` as a trait and `Sensor` ◂ `Room` via `.each`;
    sensors are `.resumable()` while offscreen.
  - `Room` grows its hub's device pings (@task.V3.T118): online, pings each paired device on the interval the device
    reports (`ping`, keyed by device, `pausedBy` Away, `restartOn` the firmware's major version, `disarmOn` Quiet);
    the room owns its devices as it owns its sensors.
  - `Trip` (@task.V3.T119), shared, persisted, named by trip: booking it sends the house `StartVacation` until the
    trip's return, an actor's send its sender cannot send again (Schedules R11). New, since no machine of the app
    plans a trip; the send is a genuine command of the house's existing event.
- **Operations:** T `setTarget` (step 2, `latest` per room); R `readings` (step 4); S `liveReadings` (step 11).
- **Journeys:**
  1. Set target: T `setTarget` → S `liveReadings` confirms the temperature.
  2. Vacation: `Room` raises `Pause` into its sensors; `pausedBy` vacation.
  3. Scroll: offscreen sensors freeze and resume.
  4. Reconnect: the connection drops → stale readings refetch.
  5. Pings: devices pair, report a new interval or firmware, and unpair; an interval past the longest timer or
     firmware the hub cannot read is that device's issue until it reports again.
  6. Trips: a booked trip puts the house on vacation until it returns.
- **Features by step:**
  - **used today:** compound `states` (`Room`'s heater cycle); `schedules` with `armOn`; `keys`, `paused`,
    `pausedBy`, `restartOn`, `disarmOn` (per-sensor polls, vacation and saving reasons, the boost); an Effect
    `Schedule` as `schedule` (heating checks, reconnect reminders); `latest`, endings, `Flow.uncertain`, `unknown`
    (T `setTarget`); `persist`, restore, reload (`House`, `Room`); `Flow.context` (`Room` ⇠ `House` state).
  - **step 2:** `trait` (`Panel` on `Room`); `.each({ of, max, by })` (`Sensor` ◂ `Room`); `.resumable()`
    (`Sensor`s offscreen); raise into copies (`Room` raises `Pause` into its sensors) (@task.V3.T109); `onContext`,
    `C.slot.change`, `Zone` (`House` ⇢ `mode`, `Zone` ⇢ `zoneMode`, `Room` ⇠); `ContextCycle`,
    `MissingContextProvider` (a zone mode feeding the house; a room with no zone) (step 2's context rows, no owner
    since the split); `Superseded` (T `setTarget`); `persist` of `Zone`.
  - **step 4:** `resource`, `O.x.lookup` (R `readings`); `O.x.subscribe`, `staleTime`, `gcTime`, `O.x.refetch` (R
    `readings`, refetched on focus); resource `subscribe.each` (R `readings` per sensor).
  - **step 11:** `delivers: "latest"`, `Feed.callback`, `dropAt` (S `liveReadings`); `reconnect`, `idleTime`,
    `Flapping`, `ReleaseOverdue` (S `liveReadings`); `Feed.live` proof, `missed` (`Unproven`, `Lost`, `Reset`) (S
    `liveReadings`); `Feed.multiplex`, `DuplicateSession`, `UnplacedStream` (one connection for every room). built:
    `home/live-readings-duplicate-session`, `home/live-readings-silent`, `home/live-readings-release-overdue`, and
    the 256-room and `missed` Stories in `tests/streams/step11-fixtures.test.ts`.
  - **Operations claims (@task.V3.T172):** `Home/RoomPicker`, a wall panel whose `liveReadings` select names no room
    until one is picked: `SelectedNoKey` while it names none. Red in `fixtures/home/pending/room-picker.ts`
    (`home/room-picker-pick-and-clear`). Left: samples, and a second app.
  - **step 16:** `inspect`, `trace.export`/`trace.import`, sinks, redaction (schedule events). Red over
    `instanceRecheckedStory` (a fragment's schedule records carry its instance address).
- **Scenarios:**
  - **Server data (@task.V3.T115; built, `tests/hydration/activation.test.ts`, Stories in
    `fixtures/home/stories/hydration.ts`; a new row, home had no step 18):** the hall on vacation with a boost
    (`homeServerSetup`) and the kitchen's latest readings (`readingsServerSetup`). No source.
    - [x] A paused check keeps its time left, a running boost its due time, no entry action runs again (the hall
      online and heating on the server). built: `home/hydrated-hall`.
    - [x] The kitchen opens with the server's last reading; the cut's stream row lists its new members. built:
      `home/server-kitchen-readings`, `home/hydrated-readings`.
    - [x] An overdue boost fires once at activation (`hydrate(label)` 31 minutes after capture). built:
      `home/overdue-boost`.
    - [x] The nursery's sensitive readings: the row transfers no last value. built: `home/server-nursery`.
  - [x] **Fragments (@task.V3.T109, @task.V3.T110, built):** `Sensor`
    copies `.each(...).resumable()` on ONLINE (frozen while the room is offline, not offscreen): `home/probes-usual`,
    `-offline` (a frozen lookup's Interrupted row), `-removed-offline`, `-failed` (X3), `-failed-together` (the fold),
    `-reloaded`, `-past-max` (E4), `-duplicate` (a repaired key, not refused), `-none`, `-many`, `-returned` (R17,
    life-held), `-burst` (L5 under a held answer), `-room-disposed`, `-child-first`, `-room-forgotten` (S6
    orders), `-placement-freeze`. `Panel` cut: chat's `Composer` and shop's `AddressForm` cover a root and a node
    trait, and a panel adds no rule. Samples `home-probes`.
  - [x] **Thermometer card (slice T21):** `home/card-usual` (a refetch run by a schedule, Operations Q2),
    `home/release-meets-schedule` (Changes Q9), `home/disposed-mid-read` (the placements' build-time choice). R
    `readings`. built: @task.V3.T123, registered with samples `home-readings`.
  - [ ] **Usual:** set a target, readings on schedule, the heater cycles, a vacation pause and resume.
  - [ ] **Load:** L1 × 256 rooms; L5: readings faster than turns, well past the old 1,024 mailbox (step 11);
    L4 mid-pause.
  - [ ] **Structure:** S1: house → zone → room → sensor, with S9 at a sensor; S4: zone; S5: a mode override at a zone;
    S8: rooms added mid-tick; S6 × {house first, room first, reloaded} with live timers; S3: two houses; S7: a zone mode
    feeding the house (a cycle) and a room with no zone.
  - [ ] **Edges:** E1: no rooms; E5: −1, 0, 2^31 − 1, and 2^31 refused; pause reasons stacked and removed in turn; a key
    leaving and returning.
  - [ ] **Combinations:** `left` against `dueAt` across a reload (see Pending D18 (merged; text at accf8012d)); the stream (step 11).
  - **Room's device pings (@task.V3.T118),** no source (Schedules R1, R3, R5, R11, R14 are the rules):
    - [x] Usual: pings on each interval, held while away, restarted by a new major version, ended by unpairing.
      built: `home/hub-usual`.
    - [x] Wrong ending: the ping that never comes back (Quiet, unreadable firmware, reload, update). built:
      `home/hub-firmware-reload`.
    - [x] A refused interval kept across a reload and armed once valid; its issue gone with its device and by
      Quiet. built: `home/hub-interval-refused`, `home/hub-refused-gone`.
    - [x] E5: intervals 2^31 − 1 (armed) and 2^31 (refused); −1 and 0 are left out, since a spaced zero delay is an
      endless series whose bound is an open item of the turn walk, and `home/vacation-edges` has them on a computed
      delay. built: `home/hub-interval-edges`.
    - [x] S2 × 64 devices under L1 and L4 (two reloads in a hold). built: `home/hub-many-devices`, benched as
      `turn.home.hub-many-devices`.
    - [x] The step from format 5: the lounge's format-5 record restores, frees a hold and saves as the current
      format. built: `home/lounge-format-five`.
    - [x] Variety: the same feature in `sign-in` (`AuthSession`, unkeyed, a disarm, the Spec's sign-out Story) and
      `transfers` (`Customer`, keyed with a computed delay, a snooze reason). built (rows above in each app).
  - **The turn's parts (@task.V3.T119),** no source (Changes R21, I5, I9, I12, I13, I15 to I17; Schedules R11):
    - [x] Usual: a trip booked arms the homecoming at its return. built: `home/trip-booked`.
    - [x] E5: a trip returning at 2^31 ms commits with its homecoming refused and shown; the same vacation sent by hand
      is refused whole. built: `home/trip-past-longest`. −1, 0, 2^31 − 1 and 2^31 are in the `home-trips` samples.
      E7 and E8 do not apply: `returns` is decoded at the door, and a booking starts no call.
    - [x] A room left unused while it saves: its timers sleep and its overdue timers fire once on its return. built:
      `home/unused-while-saving` (red for I12 until the build, green on it).
    - [x] Front mail (R21, I7): 65 avatars' context updates in one drain, each served with its reaction's turn in the
      same call; they stay under the 100-item yield, so the yield boundary itself is pinned by hand. built:
      `session/avatar-wall`; the yield in `src/core/turn-parts.test.ts`.
    - [x] The wave skip's cost (Changes Q9): 50 accepted turns that change nothing on a provider 65 consumers read.
      built: `session/wave-noop` (the bench's `turn.session.wave-noop`).
    - [x] Alarms judged at every cut of every Story (I12): the harness derives each owed alarm from the world, and
      the host's one wake at the earliest. built: `src/host/testing/run.ts`, every checkpoint.
    - [x] Steps with no delay after a firing: a chime's three rings at once, each from the wake the ring before set.
      built: `home/chime-rings-thrice`.
    - [x] A local actor's schedules: a chime the host makes with `create` holds its battery alarm. built:
      `home/chime-local`.
    - [x] R10's bench cases: a mailbox of 1,000 (`session/newsletter-run`, one turn's thousand sends) and a wave to
      100 (`session/wall-100`), each a `bench` entry measured with `--dev`.
    - [ ] X3, an ended copy's schedule callbacks not run in the turn that ended it. left: @task.V3.T109, needs
      instances.
    - [x] I9's life-held and subject-held halves, R15 and R17. built by @task.V3.T109 (`home/probe-returned`, `chat/composer-photo-reattached`).
    - [x] `Collect` and `Release` alarms, set and taken: judged at every cut by the harness (a Release alarm
      while held). built: `search/repeat-query` (@task.V3.T122), `home/release-meets-schedule` (@task.V3.T123).
    - [x] I12's `Silent` row: the Silent alarm per awaited batch, judged at every cut. built: `mirror/silent` in
      `tests/host/mirror.test.ts` (@task.V3.T156).
    - [x] Every two-step sequence of 17 atoms (sends, a refused vacation, sensors, a failed save, detach, ensure,
      time, dispose, reload, the Runtime's disposal), judged after every step for I5, I9, I12, I13 and I15 to I17.
      built: `tests/turn/sequence.test.ts` (three-step under the stress flag).
    - Load and structure: none new for trips; one house takes few trips, so a burst of trips is no product shape.
  - [ ] **Variety:** a multi-step `Schedule` against one delay; keyed against unkeyed.
  - **Findings:**
    - [x] Pause reasons hold separately (`home/pause-reasons`). Copies [toast.test.ts:247][ui-toast] "pause reasons hold separately: one
      clearing never resumes while another holds".
    - [ ] A network failure schedules a reconnect, and a missed heartbeat falls back to one (realtime-js, not checked
      here).

### kanban

A project tracker with checklists, a card menu, an assignee picker and toasts. Source: tldraw's sync client,
kamp.us's optimistic lists, ui-sdk's menu, combobox and toast tests.

- **Machines:**
  - `Workspace` (step 2), shared, ⇢ `member`.
  - `Board` (step 2), shared, named by board, ⇠ `member` ⇢ `board`, with `Column` ◂ `Board`, `Card` ◂ `Column` and
    `ChecklistItem` ◂ `Card`, each via `.each`; collapsed columns are `.resumable()`.
  - `CardDetail` (step 2), local, ⇠ `board`; a lazy entry from step 15.
  - `CardMenu` and `Toaster` (step 8, @task.V3.T72), local and shared, with `Toast` ◂ `Toaster` via `.each`.
    `Toaster` ⇠ `Preferences` (new, shared, persisted: how long a toast shows and how many show); `CardMenu` places
    the `MenuNav` trait on OPEN and the `MenuAction` (a running archive) and `MoveTo` (boards) subroutines; app
    `kanbanUi` (`fixtures/kanban/ui-app.ts`).
  - `AssigneePicker` (step 8, @task.V3.T73), local, with `props` and the `Picked` emit.
- **Operations:**
  - R: `cards`, `comments` (step 4); `boards`, `users` (step 8); `cards` becomes a domain at step 12.
  - T: `moveCard` (step 2, `latest` per card; `guarded` from step 12); `addComment` (step 4, `serialize` per card);
    `deleteComment` (step 4); `archiveCard` (step 8, `latest` per card); `restoreCard` (step 8, `serialize` per
    card); `assign` (step 8). `boards`, `archiveCard` and `restoreCard` call the workspace service.
  - S: `boardEvents` (step 11).
- **Journeys:**
  1. Move: drag a card; the server confirms, rejects or modifies it.
  2. Discuss: open `CardDetail` → add a comment → delete one.
  3. Checklist: "check all" raised into the items.
  4. Archive: T `archiveCard` → a toast.
  5. Move to board: `CardMenu` loads R `boards` → tells the view `Moving { board }`, which moves the card.
  6. Assign: `AssigneePicker` → R `users` → T `assign`.
  7. Together: another user's change arrives on S `boardEvents` while my move is pending.
  8. Filter: R `cards` keeps the previous cards shown.
- **Features by step:**
  - **step 2:** `Flow.input` value-named actors (`Board`, named by board); `.each({ of, max, by })` (`Column`, `Card`,
    `ChecklistItem`); `.resumable()` (collapsed `Column`s); raise into copies ("check all" into `ChecklistItem`s);
    `Flow.context`, `onContext`, `C.slot.change` (`Workspace` ⇢ `member`; `Board` ⇠ `member` ⇢ `board`; `CardDetail` ⇠
    `board`); `ConflictingActorRef`, duplicate `.each` key, missing service (a duplicate card key); `createActor`,
    `disposeActor` (`CardDetail`); `latest`, `Superseded` (T `moveCard` per card); endings, `Flow.uncertain`, `unknown`
    (T `moveCard`); `notSent:`, `otherwise`, `Flow.ignore`, mapper `Defect` (a mapper that throws: `Defect`); `persist`,
    restore, reload (`Board`).
  - **step 4:** `resource`, `O.x.lookup` (R `cards`, `comments`); `O.x.subscribe`, `staleTime`, `gcTime`, `O.x.refetch`
    (R `cards`); resource `subscribe.each` (R `cards` per column); `placeholder({ previous, input })` (R `cards` on a
    filter change); `serialize`, a deep queue, no ending lost (T `addComment` per card).
  - **step 7:** release versions, saved-shape reset, migration (release 2 of `Board`). `NotSent { OldVersion }`:
    cut: @plan.Pending D42.
  - **step 8:** `keys`, `paused`, `pausedBy`, `restartOn`, `disarmOn` (`Toast`'s pause reasons); `props`, `onProps`
    (`AssigneePicker`; `CardMenu`'s buttons, read-only, disabled and priority); `emits`, `onEmit`
    (`AssigneePicker`'s `Picked`; `Toaster`'s `Shown`, `Dismissed`, `Focus`; `CardMenu`'s `Chose`, `Moving`,
    `Prioritized`, `Focus`); `send(ref, event)`: none (see the card menu's move below).
  - **step 12:** `guarded` (T `moveCard`); `entity`, `domain`, `read(...).list`/`.one`/`.byKey` (the `cards` domain);
    `predicts`, repair, `basedOn` (T `moveCard` predicts); `.gone` tombstones (a card deleted by another user);
    `pagedBy`, `more` (`cards` pages). Red at requirements in `fixtures/kanban/pending/cards-*.ts`: `Board`'s
    `operations` and move call are the one edit; S3 reshaped to 8 boards over the cards domain and its ranked
    search, sharing `Kanban/Card` (`kanban/cards-eight-boards`); the ranked search is the server-ranked list.
    `Board` and `moveCard` are the cards domain's (one machine each); the cards server holds the roadmap's own
    cards. built: `kanban/card-move-confirmed`, `kanban/card-move-conflict`, `kanban/card-move-unknown`,
    `kanban/card-deleted-by-other`, `kanban/remote-change-while-moving`, `kanban/card-pages-repaired`,
    `kanban/cards-one-column`, `kanban/cards-eight-boards`, `kanban/cards-empty-column`.
  - **step 11:** `stream` `delivers: "every"`, `position`, `catchUp` (S `boardEvents`); `Feed.multiplex`,
    `DuplicateSession`, `UnplacedStream` (one connection for every board). built: `kanban/board-events-multiplex`,
    `kanban/board-unplaced-table`, `kanban/board-duplicate-session`.
  - **step 15:** `ContextCycle`, `MissingContextProvider` (a lazy entry that brings a context cycle); lazy entries `{
    id, load }`, adoption, dormant records (`CardDetail`); `EntryMismatch`, a failed load, a send to an unadopted entry
    (`CardDetail` adopted with the wrong id).
  - **step 18:** `useActor` (React) (the board's views: `CardMenuButton`, `fixtures/kanban/card-menu-view.tsx`,
    and `ChecklistBar`, `board-view.tsx`, @task.V3.T30); server rendering, hydration (the roadmap's columns under
    `Hydrate`, built by @task.V3.T116, `tests/hydration/boundary/catalog.test.ts`);
    `DehydrateCommitInFlight`, `DehydrateUnsettled`, `Hydration*` (a render with a move unsettled
    (`DehydrateUnsettled`); carried by shop's header, @task.V3.T115).
- **Scenarios:**
  - **Board views (@task.V3.T30; built, `tests/react/emits.test.ts`, `props.test.ts`,
    `server.test.ts`):** shaped on the Plan's menu button (React O3); no source.
    - [x] Escape's `Focus` runs after the commit showing the menu closed: items gone, the button focused. built.
    - [x] A `Chose` handler that throws is reported, and the turn's `Focus` still runs (Changes R19). built.
    - [x] Rename's `Chose` and `Focus`, one turn, run in order by the latest render's handlers. built.
    - [x] The priority is the view's: High asks once, a second High is refused `AlreadySet`. built.
    - [x] Checking all on two cards tells each item's text with its column, card and item keys; nothing after
      unmount. built.
    - [x] Wrong ending: a check while the bar's first render is suspended is never heard; after commit, once. built.
      Strict Mode hears each check once. built.
    - [x] Wrong ending: a server render of the bar hears nothing; the mounted bar hears its check. built.
    - [ ] **Story `render` & `Heard` (@task.V3.T177; red at requirements, `tests/pending/react-rules/apps.test.ts`,
      `fixtures/kanban/pending/bar-harness.tsx`):** `ChecklistBar` suspended and committed in `Story.app(...).render`,
      recording `Heard` with `turn` and `commit`, verified by the emits-after-commit run rule and `flow trace` commit
      lines; happy-dom suite stays behind `FLOW_REACT_DOM_TESTS`.
  - **Submit and close (@task.V3.T153; red at requirements, `tests/pending/kanban/comment.test.ts`):** `CardDetail`
    gains a `CommentBox` trait placed while the panel comments (one placement, its events and `commenting`: the
    panel cannot comment without them); the box posts with the existing `addComment` and lists its cancel. No source.
    - [ ] Save and close in one turn: the comment goes out; the reopened box hears it. red:
      `kanban/comment-save-close`.
    - [ ] Discard with comments out: the one on the wire ends unknown, the one queued never lands. built (passes
      today, kept): `kanban/comment-stale`.
    - [x] One lane: an earlier comment on the wire and a new one saved and closed in one turn; the earlier one is
      released, the new one goes out. built: `kanban/comment-stale-then-close`.
  - **Fragment emits (@task.V3.T128; red at requirements, `tests/pending/kanban/told.test.ts`):** `ChecklistItem`
    emits `Checked { text }` on each check. No source.
    - [x] Check all tells once per item, in list order, under `lanes[c]/stack[k]/checklist[i]`; the listener hears
      `key` and `keys`, outermost first, so two items of one id differ. built: `kanban/told-checked` and its host
      test.
    - [ ] A sign-off item refuses the whole check all: no emit and no item done; another card still tells. red:
      `kanban/told-refused`.
    - [x] Frozen columns hear nothing and tell nothing; thaw and reload tell nothing. built: `kanban/told-frozen`.
  - [x] **Board (@task.V3.T109, @task.V3.T110, built):**
    `Column` copies `.resumable()` on the board view (the table view freezes them; a freeze is per placement node, so
    not per collapsed column), `Card` and `ChecklistItem` copies inside: `kanban/board-usual`, `-table`, `-check-sign-off`
    (a denying item refuses check-all), `-check-none`, `-reloaded` (S9 at an item), `-card-removed`, `-many-cards`,
    `-checklist-full` (E4); release 2 renames, reorders, removes and adds slots (`kanban/release-edited`). Left for the
    build: registration (`fixtures/kanban/index.ts`; its saved stress Story is still `boardUsual`).
    Built red: T `moveCard` (`latest` per card, a locked column refused) in `kanban/board-moves`, `CardDetail` (a
    local actor ⇠ the roadmap's columns) in `kanban/card-detail`, T `addComment` (`serialize` per card, owned by
    `Card`, no cancel listed, so a disposal keeps it on the wire) in `kanban/board-disposed-mid-comment`; samples `kanban-board` (a repeated card key among
    them, repaired).
  - **Toaster (@task.V3.T129; `tests/kanban/toaster.test.ts`):** toasts newest first, one keyed
    `expire` timer per toast held by `Hovered`, `Hidden` (context `visible`), `Pressing` and `Undoing`, restarted by
    title or kind; the archive and its undo owned by the toaster, which outlives its toasts. Sources:
    [toast.test.ts][ui-toast], [toast-swipe.test.ts][ui-swipe] (mapping on @task.V3.T129).
    - [x] Usual and queue: built: `kanban/toaster-usual`, `-queue`, `-preferences`, `-focus`, `-swiped`.
    - [x] Timers: built: `kanban/toaster-paused` (several reasons at once), `-hidden`, `-arrives-hidden`, `-updated`,
      `-same-deadline`, `-reshown` (wrong ending), `-press-gone` (wrong ending).
    - [x] Archive and undo: built: `kanban/toaster-archive` (lost answer, closed while out), `-undo` (late refusal on a
      reused id, wrong ending), `-undo-late` (an undo refused or lost after the toast's time; wrong ending),
      `-archive-out` and `-undo-out` (when an undo is offered).
    - [x] Reasons and preferences: built: `kanban/toaster-kind-changed`, `-hidden-hovered`, `-preferences-live`.
    - [x] Load, structure, edges: built: `kanban/load-toaster-burst` (L5, S8), `-full` (E4, S2), `-edges` (E1, E5),
      `-far-length` (a refused start's issue raised once); samples `kanban-toaster`.
  - **Card menu (@task.V3.T130; `tests/kanban/menu.test.ts`):** local, by `Story.machine`; its props samples are
    built by `samplesOf` over a machine Story (`tests/generated/samples-edges.test.ts`, Kanban/CardMenu); the bench
    entry is left: machine Stories join no manifest.
    Sources: the `menu-*.test.ts` files of [ui-menu-pending][ui-menu-pending] and [ui-menu-unmount][ui-menu-unmount]
    and their siblings (mapping on @task.V3.T130).
    - [x] Usual: built: `kanban/menu-usual`, `-read-only`, `-priority`.
    - [x] Archive: built: `kanban/menu-archive`, `-archive-refused`, `-archive-reopened` (wrong ending), `-shortcut`.
    - [x] Gestures and buttons: built: `kanban/menu-long-press`, `-trigger-gone`.
    - [x] Submenu abandoned mid-load: built: `kanban/menu-move-abandoned` (wrong ending).
    - [x] Load and lost answers: built: `kanban/load-menu-busy` (L5), `-archive-lost`, `-boards-failed` (L3),
      `-reload-mid-archive` (E8); the archive as a toast in `tests/kanban/menu-toast.test.ts`.
    - **The move goes through the view** [decided: agent requirements 2026-11-24] Why: a local menu tells its view
      `Moving`, as every other choice of the menu does, and a menu Story (`Story.machine`) has no board to send to.
      Reverse: a `send(board(to), …)` action on Pick.
  - **Usual:**
    - [ ] Step 4 rows (`cards`, `comments`, `addComment`, `deleteComment`): left: @task.V3.T109 and
      @task.V3.T110, needs `.each` (kanban's `Board` holds its columns and cards by it); `subscribe.each` rows left:
      @task.V3.T109 and @task.V3.T110, needs `.each` cards (the board holds one `boardEvents` session).
    - [ ] A move confirmed. Copies [TLSyncClient.test.ts:1497][tl-client] "[CR3] a commit push_result confirms the
      pending push without changing the store".
    - [ ] A comment's temporary id becomes the server's. Copies
      [optimisticCommentAdd.realstore.test.ts:121][kp-cadd-real] "reconciles the temp id to the server id on the HTTP
      result (no orphan temp)".
    - [x] The menu stays open while its items load. Copies [menu-pending.test.ts:17][ui-menu-pending] "stays pending,
      and the menu open, until it resolves". built: `kanban/menu-archive`.
    - [x] A toast for an async archive shows its result with a fresh duration. Copies [toast.test.ts:135][ui-toast] "a
      promise toast loads, then shows the result with a fresh duration". built: `kanban/toaster-archive`.
  - [ ] **Load:** L1 × 1,024 cards; L5: bursts of moves; L3; E8 with a move pending. A toast pushed out of view keeps
    its time. Copies [toast.test.ts:261][ui-toast] "a toast pushed out of view waits with its time, and one never shown
    never starts".
  - **Structure:**
    - [ ] S1: workspace → board → column → card → item, with S9 at an item; S4: `Board`.
    - [ ] S2: 1,024 cards in one column under L5. S3: 8 boards with distinct domains.
    - [ ] S6 × {board first, column first, card detail first, reloaded} with cards loading.
    - [ ] S7: a duplicate card key. A lazy `CardDetail` that brings a context cycle, corrected as session's S7: a
      cycle needs two definitions that read each other, which module order cannot build, lazy or not; adoption's
      check runs the ensure's own `ContextCycle` (Host R20).
    - [x] Lazy detail (@task.V3.T48; `tests/lazy/features.test.ts`): a menu asked before any panel opened drops
      `NotAdopted`; opened, the panel lists the roadmap's two columns. built: `kanban/lazy-detail-opened`. Adopted
      with the wrong id: `flow check` project `lazy-wrong-machine`.
    - [ ] Nested menus close together. Copies [details.test.ts:90][ui-details] "closing a menu with a key closes its
      open submenu with the same source".
    - [ ] Stacked dialogs. Copies [alert-dialog.test.ts:17][ui-alert] "a question asked while another is open waits for
      it, and gets its own answer" and [focus-return-everywhere.test.ts:341][ui-focus] "the middle of three dialogs
      reopened from the last still closes".
  - **Edges:**
    - [ ] E1: an empty domain; E2: an undefined field, a missing version, a null sort key.
    - [ ] A count never below zero. Copies [optimisticCommentDelete.test.ts:194][kp-cdel] "never drives commentCount
      below zero".
    - [ ] The picker at its maximum. Copies [combobox-highlight.test.ts:111][ui-combo-hl] "arrows still reach unchosen
      items once a multiple combobox is at maxSelected".
  - **Combinations:**
    - [ ] A remote change leaves my pending move alone. Copies [TLSyncClient.test.ts:1441][tl-client] "[CR2] preserves
      local speculative changes when the server patches other records".
    - [ ] Staggered acks make no net change. Copies [TLSyncClientRebase.test.ts:168][tl-rebase] "invariant 1: a
      staggered commit ack for an in-flight push emits no net document change".
    - [ ] Appends converge across staggered acks. Copies [TLSyncClientRebase.test.ts:253][tl-rebase] "invariant 2:
      base-relative array appends converge across staggered commit acks".
    - [ ] Release 2 (step 7): left: @task.V3.T109, needs `Board` (`.each`). Lazy detail (step 15); a hydrated board
      (step 18).
  - [ ] **Variety:** ordered, unordered and server-ranked lists; versioned and unversioned entities.
  - **Findings:**
    - [ ] A rejected move is reverted. Copies [TLSyncClient.test.ts:1528][tl-client] "[CR3] a discard push_result drops
      the pending push and reverts the local change".
    - [ ] A modified move takes the server's version. Copies [TLSyncClient.test.ts:1548][tl-client] "[CR3] a
      rebaseWithDiff push_result applies the server's modified diff instead".
    - [ ] Changes applied during a rebase send nothing. Copies [TLSyncClient.test.ts:1477][tl-client] "[CR2] does not
      generate new push requests for changes applied during a rebase".
    - [ ] A bare temporary id must not reconcile. Copies [optimisticCommentAdd.realstore.test.ts:187][kp-cadd-real]
      "BARE temp id fails to reconcile — the #1714 defect, now guarded against".
    - [ ] Rejected adds and deletes restore the list and counts. Copies [optimisticCommentAdd.test.ts:162][kp-cadd]
      "rollback restores the prior list on reject (no phantom row)", [optimisticCommentDelete.test.ts:130][kp-cdel]
      "rollback restores the edge and commentCount (no phantom drop)" and
      [definitionAddOptimistic.unit.test.ts:150][kp-defadd] "rollback restores the bumped aggregates on a rejected add
      (no phantom count)".
    - [ ] A stale report for a removed id is ignored. Copies [savedReconcile.test.ts:44][kp-saved] "ignores a stale
      report for an id no longer in the connection".
    - [ ] A repair read stops after its probe budget. Copies [readback.test.ts:32][kp-readback] "refetches
      deterministically once the probe budget is spent".
    - [x] The menu: [trigger-menu.test.ts:183][ui-trigger] "a stale load never lands, and its signal aborts",
      [menu-pending.test.ts:58][ui-menu-pending] "resolving after the menu closed and reopened leaves it open" and
      [menu-trigger-unmount.test.ts:29][ui-menu-unmount] "closes when the trigger that opened it leaves". built:
      `kanban/menu-move-abandoned`, `-archive-reopened`, `-trigger-gone`.
    - [ ] The picker: [combobox.test.ts:126][ui-combo] "a value set before its items load shows their label once they
      arrive", [combobox.test.ts:155][ui-combo] "resolving after the list closed and reopened leaves it open" and
      [combobox.test.ts:169][ui-combo] "with multiple, text typed while it was pending stays".
    - [x] Toasts: [toast.test.ts:175][ui-toast] "a promise toast dismissed while loading stays closed",
      [toast.test.ts:232][ui-toast] "pausing keeps the time left, and resuming continues from it" and
      [toast-swipe.test.ts:65][ui-swipe] "a swipe cut short by its region going away lets go of the toast". built:
      `kanban/toaster-archive`, `-paused`, `-press-gone`.

### chat

Team chat with an AI assistant, attachments and a recipients field. Source: the Vercel AI SDK, tus-js-client,
kamp.us's live connection; y-websocket (<https://github.com/yjs/y-websocket/blob/master/test/reconnect.test.js>, not
checked here).

- **Machines:**
  - `Account` (step 4), shared, ⇢ `session`.
  - `Hub` (step 4), shared, ⇠ `session` ⇢ `hub`, with `ThreadList` ◂ `Hub` via `.each`; `Presence` ◂ `Hub` from
    step 11.
  - `Thread` (step 4), shared, named by thread, ⇠ `hub`, with `Composer` as a trait (and `Attachment` ◂ `Composer`
    via `.each`) and `AssistantReply` ◂ `Thread`.
  - `Recipients` (step 8, @task.V3.T73), local (the token input).
- **Operations:**
  - R: `history` (step 4; a `messages` domain with `pagedBy` from step 12); `contacts` (step 8).
  - T: `send` (step 4; `serialize` per thread, `idempotency` by client id); `upload` (step 4, `progress`); `ask`
    (step 4, `reject`); `deleteMessage` (step 4).
  - S: `messages`, `presence`, `reply` (step 11).
- **Journeys:**
  1. Join: R `history`, then S `messages`.
  2. Send: an echo, then reconciled by id.
  3. Attach: T `upload` with `progress`, cancelled or resumed.
  4. Ask: T `ask` → S `reply` → reload → the reply resumes → stop.
  5. Delete: T `deleteMessage` → a tombstone.
  6. Train ride: the connection drops → rejoin with no duplicate → catch-up.
  7. DM: `Recipients` → R `contacts`.
- **Features by step:**
  - **step 4:** compound `states` (`Thread`'s composing and sending); `Flow.input` value-named actors (`Thread`, named
    by thread); `trait` (`Composer` in `Thread`); `whenAbandoned` (`Composer` keeps unsent text when abandoned);
    `.each({ of, max, by })` (`ThreadList`, `Attachment`); `keys`, `paused`, `pausedBy`, `restartOn`, `disarmOn` (typing
    timers per user); an Effect `Schedule` as `schedule` (the resend backoff); `Flow.context`, `onContext`,
    `C.slot.change` (`Account` ⇢ `session`; `Hub` ⇠ `session` ⇢ `hub`; `Thread` ⇠ `hub`); `ContextCycle`,
    `MissingContextProvider` (a `Hub` with no `Account`, refused at boot); a deep mailbox, no ending lost (typing events
    well past the old 1,024); `resource`, `O.x.lookup` (R `history`); `O.x.subscribe`, `staleTime`, `gcTime`,
    `O.x.refetch` (R `history`); `optimistic` values on a read (T `send`'s echo on R `history`); `reject`, `NotSent {
    Rejected }` (T `ask`, one question at a time); `serialize`, a deep queue, no ending lost (T `send` per thread);
    endings, `Flow.uncertain`, `unknown` (T `send`, `ask`); `NotSent { Restored }`, `unknown { Restored }` (owed sends
    after a reload); `NotSent { Disposed }`, `unknown { Disposed }` (a thread disposed mid-send); `progress` (T
    `upload`); `idempotency` (T `send` by client message id); owed endings, quarantine (T `send`); `persist`, restore,
    reload (`Thread`, `Hub`); Runtime per scope, `dispose` (a new Runtime per workspace).
  - **step 8:** `createActor`, `disposeActor` (`Recipients`).
  - **step 12:** `guarded` (an edit proved by the message version); `entity`, `domain`, `read(...).list`/`.one`/`.byKey`
    (the `messages` domain); `predicts`, repair, `basedOn` (T `send` predicts); `.gone` tombstones (a deleted message);
    `pagedBy`, `more` (history pages). The messages domain is `Thread`'s only history (`historyPage`, `message`,
    `inbox`, `send`, `deleteMessage`, `editMessage`, `markRead`); `Thread` keeps its unanswered sends as a memory
    draft shown apart, `send` returns its record and repairs the newest page, and the `Hub` preview reads the domain
    (@plan.EntityDomains, no optimistic inserts; @task.V3.T24). built: `chat/history-pages`, `chat/edit-confirmed`, `chat/edit-stale`,
    `chat/edit-proved-by-version`, `chat/quoted-deleted`, `chat/read-mark-predicted`.
  - **step 11:** `stream` `delivers: "every"`, `position`, `catchUp` (S `messages`); `delivers: "latest"`,
    `Feed.callback`, `dropAt` (S `presence`); `reconnect`, `idleTime`, `Flapping`, `ReleaseOverdue` (S `messages`);
    `Feed.live` proof, `missed` (`Unproven`, `Lost`, `Reset`) (S `messages`); `Feed.multiplex`, `DuplicateSession`,
    `UnplacedStream` (one connection for every thread). built: `chat/messages-flapping-restore`,
    `chat/messages-catchup-missed-overdue`, `chat/messages-poison-pill-refused`, `chat/presence-and-reply`.
  - **step 16:** `inspect`, `trace.export`/`trace.import`, sinks, redaction (a sink). Red in
    `fixtures/chat/inspection.ts`: one Story per stream flag (`chat/flag-*`), read through the run's own
    sink; `chat/presence-and-reply` flags `FillsUntouched` (its reply handler never writes `chunks`). Left: a
    buffer on a chat Runtime outside a Story, which needs the chat's live adapters.
  - **step 18:** `useActor` (React) (Strict Mode). Chat has no local machine until `Recipients` (@task.V3.T73), so
    its `useActor` cell is @task.V3.T73's. Strict Mode (@task.V3.T30): `TypingLine` (`fixtures/chat/typing-line.tsx`)
    watches a thread from an effect that Strict Mode runs twice; one live presence session. built (passes today,
    kept): `tests/react/typing-line.test.ts`.
- **Scenarios:**
  - [x] **Composer (@task.V3.T109, @task.V3.T110, built):** a root trait
    reset by `replyTo`, with `Upload` copies (the catalog's `Attachment ◂ Composer`; `Chat/Attachment` names the older
    machine): `chat/composer-usual`, `-replied` (Reset hands the draft back), `-stop-all`, `-discarded`, `-disposed`,
    `-reloaded`, `-full`, `chat/photo-reattached` (R17, subject-held), `chat/composer-dropped` (a release with no
    composer: Dropped, lanes carried), and `chat/composer-reset-at-boot` (a reset value changed by a release).
    Samples `chat-composer`.
  - **Slice T21 (written red at requirements, checked at the build's close):** `Account`, `Hub`, `Thread`
    (registered; `Thread` ⇠ the account's `who`, not `hub`); R `history`; T `send` (`serialize`),
    `deleteMessage`, `ask` (`reject`).
    - [x] built (@task.V3.T122 reads, @task.V3.T121 endings): `chat/usual`, `two-threads`, `one-reader-left`,
      `no-reader-left` (S6), `delete-bad-undo`, `resend-limit`, `new-delete-after-reload`, `ask-twice`,
      `stress-send-burst` (L5, 100), `stress-many-threads` (L1, S2 × 64), `stress-36`; S7 builder `missingHistory`;
      samples `chat`. `chat/release-overdue`: built, @task.V3.T123 (ReleaseOverdue).
    - [x] Pair sweep: passes since the read members joined the samples; chat is in the manifest's `pairs`
      (@task.V3.T122).
    - [x] `chat/echo-in-preview`: a held send is a pending draft shown apart; the sidebar previews the server's
      last message (step 12, @task.V3.T24). `optimistic` lives in `shop` (`tests/shop/mini-cart.test.ts`).
    - [x] built (@task.V3.T122): `history.invalidate`, `refetch`, `clear` on the domain's history
      (`chat/posted-mid-read`, Spec T4.4; `unsure-then-posted`; `refresh-and-leave`); a send's success repairs the
      history (`chat/sent-writes-history`); `writes` and InvalidUpdate live in `session`
      (`tests/session/shell-reads.test.ts`); a cancelled send leaves nothing pending (`unsent-echo`); a read's
      Defect issue (`history-down`); samples drive `tests/generated/entries.test.ts`.
    - [x] built (@task.V3.T121): T `send` declares `idempotency` by client id (`tests/chat/endings.test.ts`);
      `Attachment`, T `upload` with `progress`: `chat/upload-progress`, `chat/upload-stopped`
      (`tests/chat/attachments.test.ts`), registered with samples `chat-attachments` (@task.V3.T123); mapper
      context `chat/usual`, `stress-send-burst`, `delete-gone`;
      kept row and issue `delete-bad-undo`; `resend-limit`, `new-delete-after-reload`, `ask-twice`; S7
      `missingHistory`.
  - **Usual:**
    - [ ] Send with an instant echo. Copies [use-chat.ui.test.tsx:628][ai-react] "should show user message immediately".
    - [ ] One id serves sending and resuming. Copies [chat.test.ts:140][ai-chat] "uses the same lazily generated id for
      sending and resuming".
    - [ ] An attachment resumed. Copies [test-common.js:623][tus-common] "should resume a previously started upload".
  - **Load:**
    - [ ] Sends during a reply queue and go in order. Copies [chat.test.ts:5930][ai-chat] "should queue messages sent
      during a response and send them one at a time in order".
    - [ ] Throttled updates. Copies [use-chat.ui.test.tsx:3338][ai-react] "should throttle UI updates when throttle is
      set".
    - [ ] Same-tick subscriptions coalesce into one request. Copies [liveSubscribeBatch.test.ts:117][kp-live-batch]
      "coalesces same-tick subscribeById calls into ONE /fate/live control POST".
    - [ ] The retry budget counts connects, not errors. Copies [liveRetry.unit.test.ts:99][kp-retry] "charges the budget
      per connect, not per error — N views do not drain it faster".
    - [ ] L2: queued sends and typing events well past the old 64 and 1,024, none refused, no ending lost, timed;
      flapping connections ending `Flapping` (see Pending D14 (merged; text at accf8012d)).
  - **Structure:**
    - [ ] S1: account → hub → thread → composer → attachment, with S9 at an attachment; S4: `Hub`.
    - [ ] S2: one connection fanned out to 100 threads under L5. Many views reconnect once. Copies
      [use-chat.ui.test.tsx:2540][ai-react] "should only reconnect once for multiple useChat consumers".
    - [ ] Owner churn never closes the shared connection. Copies [globalLivePin.test.ts:103][kp-pin] "WITH the pin: the
      same churn never closes the EventSource — refcount stays >= 1".
    - [ ] S6 × {hub first, thread first, reloaded} with live sessions. A late update from the old chat is dropped.
      Copies [use-chat.ui.test.tsx:3495][ai-react] "should ignore a delayed publication after changing chats".
    - [ ] S8: a thread switched mid-reply aborts the old stream. Copies [use-chat.ui.test.tsx:3694][ai-react] "should
      abort the previous stream when the id changes".
    - [ ] S3: two hubs; S7: a hub with no account, refused at boot.
  - **Edges:**
    - [ ] E8: a reload mid-reply; the resumed stream replaces the partial text. Copies
      [use-chat.ui.test.tsx:133][ai-react] "replaces a partial response when a resumed transport replays the full
      stream".
    - [ ] A token removed while it loads. Copies [token-input.test.ts:14][ui-token] "a token removed while it loads
      comes back settled on undo".
    - [ ] A token that fails to load. Copies [token-input.test.ts:48][ui-token] "a token that fails to load leaves a
      supplied token with the id it would have generated".
    - [ ] Closed at once; a reconnect with no bookmark; a long bookmark, timed, with no size bound (Pending D24 (merged; text at accf8012d));
      E7: a position
      that fails to decode; `missed` as `Unproven`, `Lost` and `Reset`.
  - **Combinations:**
    - [ ] Stop while a reconnect is pending. Copies [chat.test.ts:1763][ai-chat] "should stop a resumed stream while
      reconnection is pending".
    - [ ] Stop pauses the send queue. Copies [chat.test.ts:6046][ai-chat] "should pause the queue on stop and resume it
      in order with the next message".
    - [ ] An edit stops the reply and clears the queue. Copies [chat.test.ts:6429][ai-chat] "should stop the response
      and clear the queue when a message is edited".
    - [ ] A tool result queued while stopping. Copies [chat.test.ts:1594][ai-chat] "should not restart the chat from a
      tool output queued while stopping" and [chat.test.ts:1512][ai-chat] "should wait for a pending tool callback and
      its message update before stop resolves".
    - [ ] An identity reset cancels a pending retry. Copies [liveRetry.unit.test.ts:140][kp-retry] "reset() cancels a
      pending retry so it never fires onto a re-keyed client".
    - [ ] Backoff grows, resets after a synced session, and stops after a terminal close: y-websocket
      `testShouldReconnectTrueGrowsTheBackoff`, `testSyncedSessionResetsTheBackoff`,
      `testTerminalCloseStopsReconnecting` (not checked here).
  - [ ] **Variety:** `every` against `latest`; with and without `catchUp`; one connection against one per thread.
  - [x] **Releases (step 7):** a release for shared computers stops saving `Account`: its record is kept unread and
    reported, and the release back reads Ada (`tests/chat/releases.test.ts`). built: `chat/release-shared-computer`,
    `chat/release-shared-back`.
  - **Findings:**
    - [ ] Only the latest of two overlapping resumes applies. Copies [chat.test.ts:1814][ai-chat] "should only apply the
      latest overlapping resumed stream".
    - [ ] A resume never copies the previous reply. Copies [chat.test.ts:2852][ai-chat] "should not copy the previous
      assistant message when resuming a stream".
    - [ ] A partial tool call survives repeated interruptions. Copies [chat.test.ts:3171][ai-chat] "should continue a
      hydrated partial static tool call across repeated stream interruptions".
    - [ ] Repeated failed resumes show the latest error. Copies [chat.test.ts:1886][ai-chat] "should publish the latest
      error after repeated failed resume attempts".
    - [ ] A non-network error doesn't resume. Copies [chat.test.ts:1195][ai-chat] "should not resume an active response
      after a non-network error".
    - [ ] A failed reply pauses the queue. Copies [chat.test.ts:6080][ai-chat] "should pause the queue when a response
      fails".
    - [x] Strict Mode's second mount aborts the first reconnect. Copies [use-chat.ui.test.tsx:2916][ai-react] "should
      abort the first reconnect when StrictMode starts another". built (passes today, kept):
      `tests/react/typing-line.test.ts`; Flow keeps one incarnation, so no second session opens.
    - [ ] A burst of errors makes one retry. Copies [liveRetry.unit.test.ts:75][kp-retry] "coalesces a burst of errors
      from one failed connect into ONE scheduled retry".
    - [ ] A rejected batch drops all its work. Copies [nkzwFateCoalescePin.test.ts:134][kp-coalesce] "a rejected
      coalesced flush discards the WHOLE batch and reports the error".
    - [ ] A loading token settles itself. Copies [token-input.test.ts:80][ui-token] "a loading token settles itself when
      onValueChange replaces the value as it's inserted".
    - [ ] Disposal releases the connection. Copies [chat.test.ts:178][ai-chat] "disposes the configured transport".

### draft

A collaborative document editor with an outline and image uploads. Source: tus-js-client, tldraw's sync and
migrations, kamp.us's draft storage, ui-sdk's tree tests.

- **Machines:**
  - `Library` (step 4), shared, ⇢ `author`.
  - `Document` (step 4), shared, named by document, ⇠ `author`, with `Section` ◂ `Document` via `.each`
    (`.resumable()` when collapsed) and `ImageUpload` as a trait on each section; `Collaborators` ◂ `Document` from
    step 11.
  - `Outline` (step 8, @task.V3.T73), local (the tree), with lazily loaded children.
- **Operations:** R `document` (step 4), `children` (step 8); T `save` (step 4, `latest`), `upload` (step 4,
  `progress`, `cancel` on replace); S `ops` (step 11).
- **Journeys:**
  1. Edit: edit → autosave on a debounce.
  2. Image: paste → T `upload` → abort → resume from the offset.
  3. Collapse: collapsed sections freeze and resume.
  4. Collaborate: a collaborator's op arrives during my save.
  5. Tabs: a second tab opens the document.
  6. Upgrade: release 2 migrates sections while a save is held.
- **Features by step:**
  - **step 4:** `Flow.input` value-named actors (`Document`, named by document); `trait` (`ImageUpload` on `Section`);
    `whenAbandoned` (`ImageUpload` when its section is deleted); `.each({ of, max, by })` (`Section` ◂ `Document`);
    `.resumable()` (collapsed `Section`s); `keys`, `paused`, `pausedBy`, `restartOn`, `disarmOn` (the autosave debounce
    per section); `Flow.context`, `onContext`, `C.slot.change` (`Library` ⇢ `author`; `Document` ⇠ `author`); `forget`,
    `unsettledWrites` (a deleted document); `late` handlers, `LateMayNotLeave` (an upload ending after its section
    closed); `resource`, `O.x.lookup` (R `document`); `latest`, `Superseded` (T `save`); `concurrency: "cancel"` (T
    `upload` when an image is replaced); `O.x.cancel`, `NotSent { Cancelled }`, `CancelMissed` (built in `lanes`;
    an upload cancelled); endings, `Flow.uncertain`, `unknown` (T `save`, `upload`); Attempts: `O.x.retry`, `retryable`,
    `StillUnknown` (T `upload` retried); `progress` (T `upload`); owed endings, quarantine (T `save`); `persist`,
    restore, reload (`Document`); Runtime per scope, `dispose` (a Runtime per document scope).
  - **step 7:** release versions, saved-shape reset, migration (release 2 migrates sections); a save held across a
    release whose key changed is carried (`draft/release-by-revision`). `NotSent { OldVersion }` and `previous`
    holds: cut: @plan.Pending D42.
  - **step 8:** `createActor`, `disposeActor` (`Outline`); resource `subscribe.each` (R `children` per outline branch).
  - **step 11:** `stream` `delivers: "every"`, `position`, `catchUp` (S `ops`); `reconnect`, `idleTime`, `Flapping`,
    `ReleaseOverdue` (S `ops`); `Feed.live` proof, `missed` (`Unproven`, `Lost`, `Reset`) (S `ops`). built:
    `draft/ops-collaborate-and-save`, `draft/ops-fills-other-key`, `draft/ops-wipe-vs-clear`.
  - **step 13:** `StorageRefused`, `NoPersistence` (quota refuses a save); storage failures: corrupt, quota, slow read,
    non-durable (quota and a slow read; the slow read is the shop's booting tab). built: `draft/save-quota`.
  - **step 14:** multi-tab ownership (Web Lock, second tab) (a second tab).
  - **Runtime and boot guards (@task.V3.T173, built):** two documents left while their loads are held
    (`draft/closed-while-loading`, EndedWithWork), beside one left after its load. Left: a stream session's end.
- **Scenarios:**
  - [x] **Sections (@task.V3.T109, built):** `Section` copies
    `.resumable()` on EDITING (frozen while the document is closed), each with an `ImageUpload` reset by its image
    and owning the new T `putImage` (`concurrency: "cancel"`), released when abandoned: `draft/image-replaced`,
    `draft/section-deleted`, `draft/sections-closed`, `draft/image-document-disposed` (its cancel listed with
    `onDispose: false`). Samples `draft-sections`.
  - [x] **Endings by copy (@task.V3.T165, built):** a released put is heard by no section placed again
    (`draft/removed-after-reload`, `removed-after-loss`, `reattached`, `reattached-unacknowledged`), a kept
    answer is let go by the release (`kept-then-removed`), and a copy's declined put is heard by that section
    (`image-not-persisted`); kanban `comment-stale-reopened`, `comment-broken-save-close` and home
    `probe-listed-again`. built: each red at the requirements commits. Guards, green before the build and
    each catching its fault: `draft/image-storage-refused`, `lost-while-closed-reloaded`,
    `stored-while-closed-reloaded` and `stopped-then-put-again`, which adds the image's stop and put again.
    Found in the build, red without its fix (fault `displaced-left-owed`): `draft/stopped-then-removed`.
  - **Slice T21 (written red at requirements, checked at the build's close):** `Library` and `Document` (with a
    `Retry` of an unsure save), both registered; R `document` and `outline` (`persist: true` with `output`), T
    `save` (`latest`).
    - [x] `draft/saved-entry`, `saved-entry-expired`, `outline-kept-no-time` (Q15), `stress-36`,
      `saved-after-write`, `close-clears`, `save-after-close`; restore after edits in
      `tests/restore/entry-edits.test.ts`. built: @task.V3.T124 (a save's `writes` in place of `setData`, cut).
    - [x] Corrupted saved entries in `tests/restore/corrupt.test.ts`: draft's persisted pair (samples
      `draft-document`) brings `entry/` records into the one-field corruption and literal-swap tests; an
      unreadable one is deleted with no report (Records R18). built: @task.V3.T124.
  - **Usual:**
    - [ ] Drafts are kept per document. Copies [draftStorage.unit.test.ts:40][kp-draft] "keys drafts by route so two
      surfaces never collide".
    - [ ] An upload resumed from a stored address. Copies [test-browser-specific.js:11][tus-browser] "should resume an
      upload from a stored url" and [test-common.js:567][tus-common] "should resume an upload from a specified url".
    - [ ] Outline children load on expand. Copies [tree.test.ts:698][ui-tree] "a branch with no children loads them,
      then expands".
  - **Load:**
    - [ ] Retry until the delays run out. Copies [test-common.js:836][tus-common] "should retry the upload" and
      [test-common.js:1091][tus-common] "should stop retrying after all delays have been used".
    - [ ] Progress resets the retry count. Copies [test-common.js:1241][tus-common] "should reset the attempt counter if
      an upload proceeds".
    - [ ] L1: three tabs (step 14). Old records across a release that changes no saved name: 200 documents
      (first guess), the boot writes nothing and stamps as the first release did; bench series `records-at-boot`.
      built: `draft/release-many-shared` (`tests/draft/releases.test.ts`); three tabs left: @task.V3.T27.
  - **Structure:**
    - [ ] S1: library → document → section → upload, with S9 at an upload.
    - [ ] S6 × {document first, section first, forgotten, reloaded} during an upload, in one Runtime.
    - [ ] The outline's depth limit. Copies [tree-reorder.test.ts:321][ui-reorder] "maxDepth counts the rows under an
      item too".
    - [ ] A row deleted during a move. Copies [tree-reorder.test.ts:444][ui-reorder] "a row the owner deletes ends the
      move".
    - [ ] A superseded connection never corrupts its replacement. Copies [TLSocketRoom.test.ts:457][tl-socket] "[SR5]
      ignores chunks from a superseded socket so they do not corrupt the replacement socket".
  - **Edges:**
    - [ ] The stored upload is gone, so a new one starts. Copies [test-common.js:95][tus-common] "should create an
      upload if resuming fails".
    - [ ] A 4xx drops the stored address. Copies [test-browser-specific.js:217][tus-browser] "should delete upload urls
      on a 4XX".
    - [ ] A locked upload. Copies [test-common.js:730][tus-common] "should emit an error if an upload is locked".
    - [ ] E7: a garbage stored draft is never offered. Copies [draftStorage.unit.test.ts:81][kp-draft] "rejects a
      garbage / shape-mismatched stored value rather than offering it".
    - [x] Quota and a throwing store never throw into the editor (step 13); quota built: `draft/save-quota`; a store
      write that dies is refused `failed`, the text kept, the Runtime open: built in `tests/draft/storage.test.ts`. Copies [snapshot.test.ts:137][kp-snap]
      "returns false (no throw) on a quota-exceeded setItem" and [draftStorage.unit.test.ts:94][kp-draft] "swallows a
      throwing storage rather than losing the in-memory draft". That the draft stays in memory: no source.
    - [ ] E1: an empty draft; E3: a long draft round-trips, timed.
  - **Combinations:**
    - [ ] Offline edits are pushed again after a reconnect. Copies [TLSyncClient.test.ts:595][tl-client] "[CL8] drops
      pending pushes when going offline and re-pushes the speculative diff after reconnect".
    - [ ] A held save is flushed before a reconnect. Copies [TLSyncClient.test.ts:378][tl-client] "[CL5] a reconnect
      flushes pending store history first, so a change queued behind the frame throttle is neither lost nor
      resurrected".
    - [ ] Offline changes survive a full catch-up. Copies [TLSyncClient.test.ts:492][tl-client] "[CL6][CP3] re-applies
      offline changes after a wipe_all reconnect and pushes them to the server".
    - [ ] The catch-up position is reused. Copies [TLSyncClient.test.ts:1613][tl-client] "[CR5][CL2] advances
      lastServerClock to the last buffered event's serverClock and reuses it on reconnect".
    - [ ] Old records migrate. Copies [TLSyncRoom.test.ts:287][tl-room] "[RC3] migrates the snapshot if it is dealing
      with old data" and [upgradeDowngrade.test.ts:349][tl-mig] "[MG1] clients will receive updates from a snapshot
      migration upon connection".
    - [ ] Two saves in a row: the first one's optimistic value goes (see Pending D16 (merged; text at accf8012d)).
  - [ ] **Variety:** one document and many; autosave on a timer and on blur; release 2 adds and drops a field with a
    save held, built: `draft/release-tagged`, `draft/release-tagged-out`; a key change, built:
    `draft/release-by-revision`; a retyped field resets its position, reported RecordShapeChanged (codecSig A), built
    in wizard (`tests/restore/definition-edits.test.ts`, `records/booking-edited`); sections migrated: left:
    @task.V3.T109, needs `Section`.
  - **Findings:**
    - [ ] Abort stops a pending retry. Copies [test-common.js:1131][tus-common] "should stop retrying when the abort
      function is called".
    - [ ] Abort while the upload is created. Copies [test-common.js:1208][tus-common] "should stop upload when the abort
      function is called during the POST request".
    - [ ] Abort with terminate. Copies [test-terminate.js:6][tus-terminate] "should terminate upload when abort is
      called with true".
    - [ ] A failed outline load is retried on the next expand. Copies [tree.test.ts:720][ui-tree] "a failed load marks
      the branch, and the next expand tries again".
    - [ ] Expanding again while loading cancels. Copies [tree.test.ts:740][ui-tree] "expanding again while loading
      cancels".
    - [ ] A session on a schema the server can't reconcile is refused. Copies [TLSyncRoom.test.ts:2533][tl-room] "[SES6]
      handleResumedSession rejects a session whose schema the server can no longer reconcile".
    - [ ] A failed migration rejects only that session. Copies [upgradeDowngrade.test.ts:1033][tl-mig] "[MG1] rejects
      only the affected session when down migration fails during broadcast" and [upgradeDowngrade.test.ts:837][tl-mig]
      "[MG2] rejects session when addDocument up migration throws during put".
    - [ ] A bad push rejects only its own tab. Copies [TLSyncRoom.test.ts:1723][tl-room] "[RP12][RP2] a TLSyncError
      mid-push rejects only the offending session".
    - [ ] A mismatched ack resets the connection. Copies [TLSyncClient.test.ts:1592][tl-client] "[CR4] resets the
      connection on a push_result with a mismatched clientClock".
    - [ ] An unauthorised save redirects to sign-in. Copies [useDraftSubmit.test.tsx:40][kp-submit] "redirects to auth
      on an UNAUTHORIZED throw, setting no inline error".
    - [ ] The editor leaves nothing running once closed. Copies [leaks.test.ts:30][ui-leaks] "leaves nothing running
      after it unmounts".

## Existing fixtures to change

Every existing machine, Story id and test stays. Each existing folder gains an `index.ts` manifest (fixtures.md,
"Where a fixture is registered") and new folders for what is added; nothing moves.

- **shop:** new machines `Shopper`, `Cart`, `CartBadge`, `CheckoutFlow` and later `CartLine`, `AddressForm`,
  `ThreeDSecure`, `ProductPage`; new operations `addLine`, `setQuantity`, `product`, `cart`, `addressLookup`.
  `Checkout/Pay`, its contracts, its adapter and every `shop/…` Story are unchanged. `secondCheckout` gets a Story.
- **cells, lanes:** a manifest and the new Stories in their rows; no machine changes; lanes gains `Lanes/paged`.
- **sync:** new `Repo` and `RateLimit`; `Git/Sync` unchanged.
- **transfers:** new `Customer`, `TransferForm`, `StepUp`, `ChequeDeposit`, `Statement`, R `balance`; one edit, the
  `idempotency` line on T `transfer` (step 4). `stressManyReceipts` is registered.
- **sign-in:** new `AuthSession`, `ReturnTo`, `PasswordSignIn`, T `setUsername`, R `me`; `Auth/SignIn` stays
  unpersisted.
- **session:** new `Workspace/Avatar`, `Workspace/Status`, later `Billing`, reads and writes; the four machines
  keep their behaviour. @task.V3.T107 converts its 30 context slot sites in place to `Flow.context` and its reactions
  to `C.slot.change`: `agenda.ts` 2, `avatar.ts` 1, `badge.ts` 1, `byline.ts` 2, `inbox.ts` 12, `nests.ts` 6,
  `outline.ts` 1, `presence.ts` 2, `session.ts` 1, `status.ts` 1, `team.ts` 1.
- **command-palette:** new `Workbench`; `Palette/Palette` gains the `CommandRan` emit (@task.V3.T127); new
  local `Palette/Menu` takes `props` (@task.V3.T76), since a shared palette cannot.
- **number-input:** new `OrderForm`; `Number/Stepper` gains props and emits with defaults (@task.V3.T78).
- **player:** new `Household` and `Speaker`; registered with the reload sweep and the bench's `long`.

## Migration plan

Steps follow the Tasks' blockers (`wk show @task.V3.Tn`). Each adds only features its Task builds or that exist when
it starts, and writes its scenarios red first. The step numbers are the matrix cells.

1. **Wrap and link with today's features: @task.V3.T82.** Starts once @task.V3.T9 and
   @task.V3.T20 close, since both edit `fixtures/`.
   - A manifest in every folder, and `fixtures/index.ts`. Replace each hand list: `tests/generated/fixtures.ts`
     (`samples`, `stressSamples`, `mix`), `tests/generated/saved.stress.test.ts`, the seven
     `tests/generated/pairs-*.test.ts`, `tests/generated/profiles.test.ts`, `tests/rules/sweep.ts`, `bench/run.ts`,
     `tests/cli/cli.test.ts` and `flow.config.ts`. `tests/faults.ts` and `vite.config.ts` keep their path strings.
   - Every cell marked 1.
2. **Fragments and schedules: @task.V3.T57,** with `subroutine` and `whenAbandoned` [decided: user 2026-11-17]. New:
   `wizard`, `home` (no reads or streams yet), `kanban` (no domain yet). Every cell marked 2.
3. **Emits: @task.V3.T77.**
4. **Reads and operations: @task.V3.T21.** New: `search`, `chat` (no streams yet), `draft` (no streams or tabs yet).
5. **Props: @task.V3.T76** (blocked by T9 and T77).
6. **Number input on props and emits: @task.V3.T78.**
7. **Releases: @task.V3.T56.**
8. **Hosted UI primitives: @task.V3.T72** (toaster and menu in `kanban`) **and @task.V3.T73** (combobox in
   `kanban`, tree in `draft`, token input in `chat`).
9. **Browser slice: @task.V3.T111 (after the store, @task.V3.T58).** Every fixture runs in real browsers; no new feature.
   built: all 16 manifests and the three views (`fixtures/{shop/checkout-view,number-input/order-view,session/workspace-view}.tsx`)
   in `tests/browser/fixtures-replay.browser.test.ts`, plus `react.browser.test.ts`, `hide.browser.test.ts`, and
   `store.browser.test.ts` over Chrome 146 and Safari 26.6 (no matrix cell per Overview).
10. **CLI: @task.V3.T22, then @task.V3.T23.** `flow check` runs clean over every fixture's app; no new feature.
11. **Streams: @task.V3.T25.**
12. **Entity store: @task.V3.T24.**
13. **Store adapters: @task.V3.T28** (after T58).
14. **Multi-tab: @task.V3.T27** (after T28).
15. **Lazy features: @task.V3.T48.**
16. **Inspection: @task.V3.T49.** Every `long` run is also exported and imported.
17. **Story words: @task.V3.T29** (after T49 and T23). Frames and `together` in chat, kanban and draft; no new
    feature. `duplicate`, `times`, `Fake.Refused` and `Fake.Closed` moved to @task.V3.T112 (breakdown review,
    2026-11-20).
18. **React and server rendering: @task.V3.T30** (after T111, T76 and T77).

Slice @task.V3.T89 (@task.V3.T131, @task.V3.T120, @task.V3.T140) adds no matrix cell and no feature row a fixture
grows by: every manifest app's made values are walked (the face and surface walks), and every fixture machine
declares the schedules it places, `home`'s `Room` with `poll` keyed by sensor, paused by `Vacation` and `Saving` and
restarted by a sensor kind, and `check` restarted by a target. `home`'s refused builders show each twin row
(`tests/compile/schedules.test.ts`).

## Task text to amend

For the orchestrator. Each names a fixture that no longer exists, or a scope this page changed:
- @task.V3.T21 names `dashboard` (now `home`).
- @task.V3.T22 names `thermostat` and `checklist` (now `home` and `kanban`).
- @task.V3.T24 names `cart` (now `pay`'s `Cart`, which stays a read with `optimistic` values; the domains are
  `kanban`, `chat` and `transfers`).
- @task.V3.T25 names `ticker` (now `home`).
- @task.V3.T30 names `pager` (now `search`).
- @task.V3.T48 names `settings-panel` (now `session`'s `Billing`).
- @task.V3.T49 names `thermostat` (now `home`).
- @task.V3.T56 names `delivery` (now `draft` and the release Stories of step 7).
- @task.V3.T57 owns the `dashboard`, `checklist` and `thermostat` rows (now `home` and `kanban`), and now also
  `subroutine` and `whenAbandoned`.
- @task.V3.T72 and @task.V3.T73 ask for their own folders (now hosted in `kanban`, `chat` and `draft`).
- @task.V3.T76 names `pager` (now `search`).
- @task.V3.T77 names `checklist` (now `kanban`).

@task.V3.T9 (`lanes`), @task.V3.T20 (`pay`) and @task.V3.T111 ("Pay and checkout") need no change, since those
fixtures stay.

## Open

Found at step 1 (@task.V3.T82), each the user's call:
- @task.V3.T96 owns the actor-to-actor `send(ref, event)` action for `shop`, `sync` and `player` (and `kanban` at
  step 8); `transfers` and `command-palette` dropped it (the orchestrator, 2026-11-19).
- `ContextCycle` needs two definitions that read each other, which module order cannot build without a stand-in
  definition of the same id; no real app reaches it today.
- `sync`'s 4xx finding needs a `BadRequest` failure on the old `Git/sync` contract, an edit additive growth forbids.
- Every app grown at step 1 keeps its old `App` value for its old Stories beside a grown one of the same id and
  scope, so no old Story's setup or saved seed changes.

Plan gaps that block red scenarios are proposed decisions Pending D14 (merged; text at accf8012d) to Pending D19 (merged; text at accf8012d): `Flapping` in
chat, queued writes after a reload in transfers, a superseded optimistic value in draft, a pre-boot storage failure
in session, `dueAt` across sleep in sign-in and home, and the two wire cancels in lanes. `cancelAll` is retired
(@spec.WriteLanes R15) and has no row.

## Source files

[hy-cart]: ../../codebases/hydrogen/packages/hydrogen/src/core/cart/cart.test.ts
[hy-tx]: ../../codebases/hydrogen/packages/hydrogen/src/core/cart/cart-transactions.test.ts
[hy-track]: ../../codebases/hydrogen/packages/hydrogen/src/core/analytics/cart-tracker.test.ts
[tus-common]: ../../codebases/tus-js-client/test/spec/test-common.js
[tus-browser]: ../../codebases/tus-js-client/test/spec/test-browser-specific.js
[tus-parallel]: ../../codebases/tus-js-client/test/spec/test-parallel-uploads.js
[tus-terminate]: ../../codebases/tus-js-client/test/spec/test-terminate.js
[ai-chat]: ../../codebases/ai/packages/ai/src/ui/chat.test.ts
[ai-react]: ../../codebases/ai/packages/react/src/use-chat.ui.test.tsx
[tl-client]: ../../codebases/tldraw/packages/sync-core/src/lib/TLSyncClient.test.ts
[tl-rebase]: ../../codebases/tldraw/packages/sync-core/src/test/TLSyncClientRebase.test.ts
[tl-socket]: ../../codebases/tldraw/packages/sync-core/src/test/TLSocketRoom.test.ts
[tl-room]: ../../codebases/tldraw/packages/sync-core/src/test/TLSyncRoom.test.ts
[tl-mig]: ../../codebases/tldraw/packages/sync-core/src/test/upgradeDowngrade.test.ts
[ui-command]: ../../codebases/ui-sdk/packages/core/test/command.test.ts
[ui-listbox]: ../../codebases/ui-sdk/packages/core/test/create-listbox.test.ts
[ui-pagination]: ../../codebases/ui-sdk/packages/core/test/pagination.test.ts
[ui-number]: ../../codebases/ui-sdk/packages/core/test/number-input.test.ts
[ui-trigger]: ../../codebases/ui-sdk/packages/core/test/trigger-menu.test.ts
[ui-late]: ../../codebases/ui-sdk/packages/core/test/restore-late-items.test.ts
[ui-menu-pending]: ../../codebases/ui-sdk/packages/core/test/menu-pending.test.ts
[ui-menu-unmount]: ../../codebases/ui-sdk/packages/core/test/menu-trigger-unmount.test.ts
[ui-details]: ../../codebases/ui-sdk/packages/core/test/details.test.ts
[ui-combo]: ../../codebases/ui-sdk/packages/core/test/combobox.test.ts
[ui-combo-hl]: ../../codebases/ui-sdk/packages/core/test/combobox-highlight.test.ts
[ui-toast]: ../../codebases/ui-sdk/packages/core/test/toast.test.ts
[ui-swipe]: ../../codebases/ui-sdk/packages/core/test/toast-swipe.test.ts
[ui-tree]: ../../codebases/ui-sdk/packages/core/test/tree.test.ts
[ui-reorder]: ../../codebases/ui-sdk/packages/core/test/tree-reorder.test.ts
[ui-token]: ../../codebases/ui-sdk/packages/core/test/token-input.test.ts
[ui-leaks]: ../../codebases/ui-sdk/packages/core/test/leaks.test.ts
[ui-alert]: ../../codebases/ui-sdk/packages/core/test/alert-dialog.test.ts
[ui-focus]: ../../codebases/ui-sdk/packages/core/test/focus-return-everywhere.test.ts
[kp-app]: ../../codebases/phoenix/apps/web/src/App.test.tsx
[kp-flags]: ../../codebases/phoenix/apps/web/src/flags/boot.test.ts
[kp-snap]: ../../codebases/phoenix/apps/web/src/fate/snapshot.test.ts
[kp-auth]: ../../codebases/phoenix/apps/web/src/pages/AuthPage.test.tsx
[kp-boot]: ../../codebases/phoenix/apps/web/src/pages/UsernameBootstrap.test.tsx
[kp-gate]: ../../codebases/phoenix/apps/web/src/pages/signupUsernameGate.test.tsx
[kp-draft]: ../../codebases/phoenix/apps/web/src/lib/draftStorage.unit.test.ts
[kp-submit]: ../../codebases/phoenix/apps/web/src/fate/useDraftSubmit.test.tsx
[kp-cadd-real]: ../../codebases/phoenix/apps/web/src/fate/optimisticCommentAdd.realstore.test.ts
[kp-cadd]: ../../codebases/phoenix/apps/web/src/fate/optimisticCommentAdd.test.ts
[kp-defadd]: ../../codebases/phoenix/apps/web/src/pages/definitionAddOptimistic.unit.test.ts
[kp-cdel]: ../../codebases/phoenix/apps/web/src/fate/optimisticCommentDelete.test.ts
[kp-pdel]: ../../codebases/phoenix/apps/web/src/pages/optimisticPostDelete.test.ts
[kp-saved]: ../../codebases/phoenix/apps/web/src/pages/savedReconcile.test.ts
[kp-readback]: ../../codebases/phoenix/apps/web/src/fate/readback.test.ts
[kp-live-batch]: ../../codebases/phoenix/apps/web/src/fate/liveSubscribeBatch.test.ts
[kp-coalesce]: ../../codebases/phoenix/apps/web/src/fate/nkzwFateCoalescePin.test.ts
[kp-pin]: ../../codebases/phoenix/apps/web/src/fate/globalLivePin.test.ts
[kp-retry]: ../../codebases/phoenix/apps/web/src/fate/liveRetry.unit.test.ts
[kp-overlay]: ../../codebases/phoenix/apps/web/src/pages/panoFeedOverlay.test.ts
[kp-ban]: ../../codebases/phoenix/apps/web/worker/features/pasaport/ban.unit.test.ts
[kp-shortcut]: ../../codebases/phoenix/apps/web/src/lib/searchShortcut.test.ts
