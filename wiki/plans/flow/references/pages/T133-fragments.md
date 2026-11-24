---
page T133-fragments
description Traits and subroutines are typed like definitions, placed once or per list entry, and own their work Rust-style.
---
# Fragments: what an app author notices (slice T133; 2026-11-24)

**Bottom line:** a piece of a machine (a composer, a card, a bank check) is now its own typed unit. A trait is placed
on a state or the root, once or once per list entry; a subroutine is a state with its own states and exits. Each
instance owns its work: when it ends, the cancels it lists apply, and a tab close cancels nothing.

## What you notice

```ts
// existing: definition, machine, Schema, O.x.cancel   user-defined: Composer, Upload, Thread, ThreeDSecure
// NEW: trait, subroutine, Flow.exit, Flow.callback, .each, .resumable, .resetOn, exits.X, whenAbandoned,
//      onDispose, Story.fragment, InstanceReset
export const Composer = trait({
  id: "Chat/Composer",
  memory: { replyTo: Flow.input(Schema.String), text: Flow.input(Schema.String) },
  callbacks: { onDraft: Flow.callback({ replyTo: Schema.String, text: Schema.String }) },
  traits: { uploads: Upload.each({ of: "attachments", by: "ref", max: 10 }) },
}, ({ callbacks }) => ({ whenAbandoned: [callbacks.onDraft.from(({ memory }) => memory), O.upload.cancel] }));

const withDraft = ({ memory }: { readonly memory: typeof Composer.Memory.Type }) => memory.text;  // typed, like Pay

// in the host definition and machine
traits: { composer: Composer.resetOn(Schema.String) },
traits: { composer: { input: ({ memory }) => ({ replyTo: memory.replyTo, text: "" }),
                      resetOn: ({ memory }) => memory.replyTo } },

// a subroutine leaves by an exit, written wherever a state target is
on: { Accepted: exits.Verified, Refused: [{ guard, updateMemory }, exits.Failed.from(f)] },
```

- **Typed like a definition** (your amendment): `M`, `S`, `E`, `O`, `exits`, `callbacks`, and `Memory`, `Input`,
  `Event`, `State` Schemas; typed bodies with no annotations; a host's `E.slot.*` and callbacks typed.
- **`.each({ of, by, max })`** places one copy per list entry, in list order; `by` is required. **`.resumable()`**
  freezes copies instead of ending them. A memory field and a slot of one name is refused.
- **Ownership** ("we are rust no zig"): leaving a state, removing a key or a reset runs `whenAbandoned`; an actor's
  disposal applies its listed cancels and runs no callbacks; a tab close applies none and saved work resumes;
  `O.x.cancel({ onDispose: false })` keeps one. Work issued in the ending turn still goes out unless listed.
- **A release that changes a reset value** drops that instance at boot and reports `InstanceReset` (your Q3).
- **`Story.fragment(F, { id }).enter(input).send(…).leave()`** tests a fragment alone, with `exit` and `callback`
  evidence (your Q7).

## Calls made for you (each tagged on @task.V3.T109 or @task.V3.T110, reversible)

- A copy with no handler is named on the Turn record's `skipped`, not as `Unhandled` evidence (T110's wording
  amended).
- Saved instances stay format 6 with an optional subroutine `state`; lanes are keyed per instance.
- `Flow.guard` moved to @task.V3.T128; typed `.rules` (A8) moved to @task.V3.T106.

## Waiting on you

- **Raised time limits:** the thousand-line cart (2.4 to 5.1 s), 64 rooms (new 4.0 s), the fragment sweep (10.7 s).
  The cost is re-checking every copy and re-encoding the whole saved record each turn. Recommendation: accept as a
  recorded re-measurement, as for the durability limits, with @task.V3.T117 winning it back.
- **Thinner reload sweep** for the two `load-…` Stories (24 positions, one variant). Recommendation: accept until
  @task.V3.T117 removes the cost.

## Review the diff

- The whole slice: `hunk diff b03566e5 988d4372 -- packages/flow-state-v3 wiki/specs`
- Requirements, rename and their fix round: `hunk diff b03566e5 698a07a3 -- packages/flow-state-v3`
- Build: `hunk diff 698a07a3 97f8d628 -- packages/flow-state-v3`
- Fix rounds: `hunk diff 97f8d628 f3419911`, `hunk diff f3419911 1324c36b`, `hunk diff 1324c36b 988d4372`
  (each `-- packages/flow-state-v3`)
- T110's fan-out warning: `hunk diff 1c1e1984^ 1c1e1984 -- packages/flow-state-v3`
