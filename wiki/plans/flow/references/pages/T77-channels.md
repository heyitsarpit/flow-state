---
page T77-channels
description Machines and fragments declare what they emit and the props they take, typed end to end, and work issued as a fragment ends still goes out.
---
# Channels: what an app author notices (slice T77; 2026-11-24)

**Bottom line:** a machine now says what it tells the outside (`emits`) and what its parent hands it (`props`), and
both are typed from the declaration like memory. Fragments emit with their address and ask their host through typed
guard ports. Work a fragment issues in the turn that ends it is no longer lost.

## What you notice

```ts
// existing: definition, machine, Schema, Flow.input   user-defined: SignIn, Menu, SignedIn, items, onPick
// NEW: emits, emit:, props, P.x.change, actor.onEmit, createActor props, LocalActor, setProps, PropsPatchOf,
//      Story.machine, .emits(…), .props(…), guards: { … }, guards.x.from(f), Flow.guard, LeavesPlacement
const SignIn = definition({
  id: "Auth/SignIn",
  emits: { SignedIn: { email: Schema.String } },
  // …
});
const SignInMachine = machine(SignIn, ({ S, emits }) => ({
  on: { Accepted: { target: S.SIGNED_IN, emit: [emits.SignedIn.from(({ memory }) => ({ email: memory.email }))] } },
}));
actor.onEmit({ SignedIn: (payload) => router.push(`/home?u=${payload.email}`) });   // partial set, typed payload
const toast = (e: typeof SignIn.Emits.SignedIn.Type) => `Welcome ${e.email}`;       // helper, no shape written

const Menu = definition({ id: "Palette/Menu", props: { items: Schema.Array(Schema.String) }, /* … */ });
const MenuMachine = machine(Menu, ({ E, P }) => ({
  onProps: [P.items.change({ when: (now, before) => now.length !== before.length, event: E.Relist })],
}));
const menu: LocalActor<typeof Menu> = runtime.createActor(MenuMachine, { input: {}, props: { items: ["Open"] } });
menu.setProps({ items: ["Open", "Save"] });

// a fragment asks its host through a typed guard port
guards: { allowed: ({ payload, memory }) => memory.express || deny("NotExpress") },
```

- **Emits:** declared on the definition, typed per name; `onEmit` takes any subset of handlers; an emit is delivered
  even when no snapshot changed. A fragment's emit carries `(payload, { key, keys })`.
- **Props:** declared on the definition, typed on create and in handlers; patches are served first in, first out and
  merged while waiting; a patch to a disposed actor is dropped.
- **Stories:** `.emits(ref, [{ name, payload, address? }])` checks emits exactly and in order; `Story.machine` tests a
  local machine with `.props(…)`.
- **Last will** (@task.V3.T153): a fragment's listed cancels release only work from earlier turns; a save issued as
  a form closes goes out. A callback may not move its host out of the placement node (`LeavesPlacement`).

## Calls made for you (tagged on @task.V3.T77 and its children, reversible)

- A reload re-makes a local actor from its last props; a reload sweep stops comparing a Story's emits after the
  reload only for local actors, unpersisted machines or a reload that attaches nothing.
- Work commanded in the ending turn, commit or retry, belongs to that turn and goes out.
- `runRules` on every Story constructor moved to @task.V3.T106.

## Your decisions this slice

Q1 `P.field.change` (@plan.Pending D44); Q3 and the later names (`Def.Props`, `Def.Emits`, `P`, `emits`, `Emitted`,
`PropsChanged`, `InvalidProps`, `guards(answers)`, `LocalActor`, `PropsPatchOf`, `Scripted`, `MachineStory`,
`MachineStoryRun`, `LeavesPlacement`); two `load-` Stories off app-wide sweeps; machine and fragment Stories out of
discovery; `player/group-replays` to its own tier (@task.V3.T117).

## Review the diff

- The whole slice: `hunk diff 8eeb5c0c da623e50 -- packages/flow-state-v3 wiki/specs`
- Requirements and their fix round: `hunk diff 8eeb5c0c 432bb684 -- packages/flow-state-v3`
- Build: `hunk diff 432bb684 c997bfaa -- packages/flow-state-v3`
- Fix rounds: `hunk diff c997bfaa 8d175cb5` and `hunk diff 8d175cb5 da623e50` (each `-- packages/flow-state-v3`)
- Each Task: T153 `hunk diff 432bb684 672e1c37`; T127 `hunk diff 672e1c37 7cb48f7b`; T76 `hunk diff 7cb48f7b
  e266d0b7`; T128 `hunk diff e266d0b7 a2150f25` (each `-- packages/flow-state-v3`)
