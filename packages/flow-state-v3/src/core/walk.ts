import { Option, Result } from "effect";
import {
  Abandon,
  type Alternative,
  type ExitTo,
  type FragmentSlot,
  InternalsId,
  type Notify,
  type Raise,
  Source,
  type Values,
} from "./compiled.ts";
import { addressKey, type Instance, ROOT, rowsOf } from "./instances.ts";
import { readsOf } from "./reads.ts";
import { sameValue } from "./same.ts";
import { moveOf } from "./tree.ts";
import { recordFrom } from "./turn.ts";
import { accepted, type View, type Visited } from "./walk-record.ts";
import { choose, levelsOf, type Level, Selected } from "./walk-route.ts";
import {
  folded,
  memoryOf,
  type Port,
  portOf,
  refuse,
  settle,
  viewOf,
  walking,
  type Walking,
  walkingOn,
  endedViewOf,
} from "./walk-state.ts";
import { PartCause, type PartRun, type TurnInput, TurnResult } from "./walk-types.ts";
import { asksOf, emitsOf, payloadFor } from "./walk-payload.ts";

// The input the selection of one scope reads, as the root's turn input does, at that scope (its
// guards read its own lanes); a fragment reads no context and is never late.
// RETURN_TYPE: the selection of every scope reads one TurnInput shape.
const inputOf = (w: Walking, input: TurnInput, view: View, event: Values, tag: string): TurnInput =>
  view.key === ROOT
    ? { ...input, at: ROOT, tag, payload: event }
    : {
        ...input,
        at: view.key,
        compiled: view.compiled,
        state: view.state,
        activations: view.activations,
        history: view.history,
        memory: view.before,
        context: {},
        props: {},
        asks: asksOf(w, view),
        tag,
        payload: event,
        late: false,
        from: view.activations.length,
      };

// Whether the scope may write each field of a patch: declared, and not an input field of the root
// (a fragment's input fields are its starting memory, written as any other).
const writable = (view: View, patch: Values) =>
  Object.keys(patch).every((name) => {
    const field = view.compiled[InternalsId].fields.find((f) => f.name === name);

    return field !== undefined && !(view.key === ROOT && Source.$is("Input")(field.source));
  });

// Whether a patch changes no field: each field it names is already there with an equal value.
const unchanged = (patch: Values, memory: Values) =>
  Object.keys(patch).every(
    (k) => Object.hasOwn(memory, k) && (patch[k] === memory[k] || sameValue(patch[k], memory[k])),
  );

// A part's patch on its site's folded view (W7, W8).
const patchOf = (w: Walking, view: View, alternative: Alternative, site: string, event: Values) =>
  Option.match(alternative.update, {
    onNone: () => Result.succeed(Option.none<Values>()),
    onSome: (update) =>
      Result.flatMap(
        Result.mapError(
          recordFrom(
            update,
            readsOf(
              {
                state: view.state,
                memory: folded(w, view, site),
                context: view.context,
                props: view.props,
                copy: view.copy,
              },
              "Patch",
              { event, now: w.input.now },
            ),
          ),
          (failed) => ({ code: "Defect" as const, slot: failed.slot }),
        ),
        (written) =>
          writable(view, written)
            ? Result.succeed(Option.some(written))
            : Result.fail({ code: "InvalidTurn" as const, slot: update.slot }),
      ),
  });

// A patch written in its scope: each key owned by the site that wrote it first; another site's
// key refuses (W4), the same site's folds (W5).
const write = (w: Walking, view: View, site: string, written: Values) => {
  const owned = w.writers.get(view.key) ?? new Map<string, string>();

  if (Object.keys(written).some((field) => (owned.get(field) ?? site) !== site)) return false;

  for (const field of Object.keys(written)) owned.set(field, site);

  w.writers.set(view.key, owned);

  const current = memoryOf(w, view.key);

  if (!unchanged(written, current)) w.after.set(view.key, { ...current, ...written });

  return true;
};

// One part joins the walk: its patch, its target as its scope's changer, and its record; its
// index, or none once the turn is refused (W2 to W8).
const visit = (
  w: Walking,
  view: View,
  chosen: { readonly alternative: Alternative; readonly handler: string },
  cause: PartCause,
  event: { readonly tag: string; readonly payload: Values },
  path: ReadonlyArray<string>,
) => {
  const { alternative, handler } = chosen;
  const site = `${view.key}#${alternative.at}`;
  const changer = w.changers.get(view.key);

  const second =
    Option.isSome(alternative.target) && changer !== undefined && changer.site !== site;

  if (!walkingOn(w)) return Option.none<number>();

  if (path.includes(site) || second) {
    refuse(w, "InvalidTurn", alternative.at);

    return Option.none<number>();
  }

  const before = folded(w, view, site);
  const patch = patchOf(w, view, alternative, site, event.payload);

  if (Result.isFailure(patch)) {
    refuse(w, patch.failure.code, patch.failure.slot);

    return Option.none<number>();
  }

  if (Option.exists(patch.success, (written) => !write(w, view, site, written))) {
    refuse(w, "InvalidTurn", alternative.at);

    return Option.none<number>();
  }

  const move = Option.map(alternative.target, (target) =>
    moveOf(view.compiled, view.state, handler, target, view.history),
  );

  const emits = emitsOf(w, { view, site, before, heard: event.payload }, alternative);

  if (!walkingOn(w)) return Option.none<number>();

  const run: PartRun = {
    part: {
      at: alternative.at,
      node: handler === "" ? "root" : handler,
      target: Option.match(move, { onNone: () => "self", onSome: (m) => m.target }),
      address: view.key,
      cause,
      emits: emits.map((e) => e.name),
    },
    handler,
    address: view.key,
    cause,
    event,
    patch: patch.success,
    emits,
    actions: [],
  };

  const visited: Visited = { run, alternative, scope: view.key, handler, site, before };

  w.parts.push(visited);

  if (Option.isSome(alternative.target)) w.changers.set(view.key, visited);

  return Option.some(w.parts.length - 1);
};

// The host's filling of a port runs as a part in the host scope: the first alternative whose
// guards pass on the payload; an unfilled optional port is ignored (W11, W12).
const fill = (
  w: Walking,
  host: View,
  level: Level,
  cause: PartCause,
  event: { readonly tag: string; readonly payload: Values },
  path: ReadonlyArray<string>,
) =>
  Selected.$match(
    choose(inputOf(w, w.input, host, event.payload, event.tag), [level], {
      state: host.state,
      memory: host.before,
      context: host.context,
      props: host.props,
      copy: host.copy,
    }),
    {
      Chosen: (chosen) => {
        const index = visit(w, host, chosen, cause, event, path);

        if (Option.isSome(index)) walkOut(w, index.value, host, path);
      },
      Defect: ({ slot }) => refuse(w, "GuardDefect", slot),
      Declined: () => refuse(w, "InvalidTurn", event.tag),
      Unhandled: () => undefined,
    },
  );

// One instance or copy a raise reaches: its first alternative whose guards pass, and all it
// reaches; a decline refuses, and no handler skips a copy and refuses a plain slot (W9, W10).
const reach = (
  w: Walking,
  target: Instance,
  raise: Raise,
  event: { readonly payload: Values; readonly from: number },
  path: ReadonlyArray<string>,
) => {
  const viewOpt = viewOf(w, target.at);

  if (Option.isSome(viewOpt)) {
    const view = viewOpt.value;
    const scoped = inputOf(w, w.input, view, event.payload, raise.event);

    Selected.$match(choose(scoped, levelsOf(scoped), { ...view, memory: view.before }), {
      Chosen: (chosen) => {
        const heard = { tag: raise.event, payload: event.payload };
        const cause = PartCause.Raise({ from: event.from });
        const index = visit(w, view, chosen, cause, heard, path);

        if (Option.isSome(index)) walkOut(w, index.value, view, path);
      },
      Defect: ({ slot }) => refuse(w, "GuardDefect", slot),
      Declined: () => refuse(w, "InvalidTurn", raise.slot),
      Unhandled: () =>
        Option.match(target.slot.each, {
          onNone: () => refuse(w, "InvalidTurn", raise.slot),
          onSome: () => void w.skipped.push(target.at),
        }),
    });
  }
};

// A slot's instances in the order of its host's repaired list as it stands; a copy whose key left
// the list since the last settle, still Live until the rounds end it, comes after them. A plain
// slot's one as it is.
const inListOrder = (
  w: Walking,
  view: View,
  slot: FragmentSlot,
  instances: ReadonlyArray<Instance>,
) =>
  Option.match(slot.each, {
    onNone: () => instances,
    onSome: (each) => {
      const position = new Map(
        rowsOf(each, memoryOf(w, view.key)).rows.map((row, n) => [Option.getOrNull(row.key), n]),
      );

      const at = (instance: Instance) =>
        position.get(Option.getOrNull(instance.address.at(-1)?.key ?? Option.none())) ??
        position.size;

      return instances.toSorted((a, b) => at(a) - at(b));
    },
  });

// A raise into one of a scope's slots: the live instances there, a plain slot's one or every
// copy in list order and no frozen one; a plain slot with none refuses (W9, W10).
const raiseInto = (
  w: Walking,
  view: View,
  visited: Visited,
  raise: Raise,
  path: ReadonlyArray<string>,
) => {
  const slot = view.compiled.slots.find((s) => s.name === raise.slot);

  if (slot === undefined) return refuse(w, "InvalidTurn", raise.slot);

  const payload = payloadFor(
    w,
    { view, site: visited.site, before: visited.before, heard: visited.run.event.payload },
    raise.payload,
    Option.fromUndefinedOr(slot.fragment.events.get(raise.event)),
  );

  const targets = inListOrder(
    w,
    view,
    slot,
    [...w.live.values()].filter(
      (i) =>
        i.slot === slot && i.status === "Live" && addressKey(i.address.slice(0, -1)) === view.key,
    ),
  );

  if (Option.isNone(slot.each) && targets.length === 0) return refuse(w, "InvalidTurn", raise.slot);

  const from = w.parts.indexOf(visited);

  if (Option.isSome(payload))
    for (const target of targets)
      if (walkingOn(w)) reach(w, target, raise, { payload: payload.value, from }, path);
};

// A port's payload into the host's filling, as a part in the host scope.
const hand = (
  w: Walking,
  view: View,
  slot: FragmentSlot,
  port: Port,
  cause: PartCause,
  event: { readonly tag: string; readonly payload: Option.Option<Values> },
  path: ReadonlyArray<string>,
) => {
  if (Option.isSome(event.payload)) {
    const host = viewOf(w, view.host);

    if (Option.isSome(host) && Option.isSome(port.filling))
      fill(
        w,
        host.value,
        { node: slot.at, alternatives: port.filling.value },
        cause,
        { tag: event.tag, payload: event.payload.value },
        path,
      );
  }
};

// A callback the part's own instance notifies its host of (W11).
const notifyHost = (
  w: Walking,
  view: View,
  visited: Visited,
  notify: Notify,
  path: ReadonlyArray<string>,
) => {
  if (Option.isSome(view.slot)) {
    const slot = view.slot.value;
    const port = portOf(slot, "callbacks", notify.callback);

    const from = {
      view,
      site: visited.site,
      before: visited.before,
      heard: visited.run.event.payload,
    };

    const payload = payloadFor(w, from, notify.payload, port.check);
    const cause = PartCause.Notify({ from: w.parts.indexOf(visited) });

    hand(w, view, slot, port, cause, { tag: notify.callback, payload }, path);
  }
};

// The exit the part's own subroutine takes: the host's exit filling runs and is the host's
// changer, and the subroutine ends by its exit (W12).
const exitHost = (
  w: Walking,
  view: View,
  visited: Visited,
  exit: ExitTo,
  path: ReadonlyArray<string>,
) => {
  if (Option.isSome(view.slot)) {
    const slot = view.slot.value;
    const port = portOf(slot, "exits", exit.exit);

    const from = {
      view,
      site: visited.site,
      before: visited.before,
      heard: visited.run.event.payload,
    };

    const payload = payloadFor(w, from, exit.payload, port.check);
    const cause = PartCause.Exit({ from: w.parts.indexOf(visited) });

    if (Option.isNone(port.filling)) refuse(w, "InvalidTurn", exit.exit);

    w.exits.push(view.key);
    hand(w, view, slot, port, cause, { tag: exit.exit, payload }, path);
  }
};

// Everything one part reaches, in written order: its raises (each child part and all it reaches,
// depth first), its notifies, its exit (W9 to W12).
// RETURN_TYPE: recursive through the parts it reaches; it returns nothing.
function walkOut(w: Walking, from: number, view: View, path: ReadonlyArray<string>): void {
  const visited = w.parts[from];

  if (visited === undefined) return;

  const here = [...path, visited.site];

  for (const raise of visited.alternative.raises)
    if (walkingOn(w)) raiseInto(w, view, visited, raise, here);

  for (const notify of visited.alternative.notifies)
    if (walkingOn(w)) notifyHost(w, view, visited, notify, here);

  if (Option.isSome(visited.alternative.exit) && walkingOn(w))
    exitHost(w, view, visited, visited.alternative.exit.value, here);
}

// One abandoned instance's callbacks, each into its host's filling with everything it notifies.
const tell = (w: Walking, instance: Instance) => {
  const told = Option.toArray(instance.slot.fragment.fragment).flatMap((f) =>
    f.abandoned.flatMap((a) => (Abandon.$is("Notify")(a) ? [a.notify] : [])),
  );

  for (const notify of told) {
    const viewOpt = endedViewOf(w, instance.at);

    if (Option.isSome(viewOpt)) {
      const view = viewOpt.value;
      const port = portOf(instance.slot, "callbacks", notify.callback);
      const cause = PartCause.Abandoned({ of: instance.at });

      const payload = walkingOn(w)
        ? payloadFor(
            w,
            { view, site: "", before: view.before, heard: {} },
            notify.payload,
            port.check,
          )
        : Option.none<Values>();

      hand(w, view, instance.slot, port, cause, { tag: notify.callback, payload }, []);
    }
  }
};

// The rounds after the walk: the abandoned instances' callbacks in step order, then a reconcile,
// until one ends nothing; then the stable round's starts, freezes and thaws.
const rounds = (w: Walking) => {
  for (let more = true; more && walkingOn(w);) {
    for (const instance of w.owed.splice(0)) tell(w, instance);

    more = settle(w, true, false, false) || w.owed.length > 0;
  }

  settle(w, true, true, true);
};

/**
 * Runs one admitted event against a machine's handlers and its fragments' instances.
 *
 * **Details**
 *
 * The source is selected in the scope the event is for: the active leaf's level first, then each
 * ancestor's, then the scope's root; a late ending starts at the owner's nearest surviving
 * ancestor. At each level the first alternative whose guards all pass wins. When no level handles
 * the event and an active state's schedule lists it in `armOn` or `disarmOn`, that state handles it
 * with an unguarded "self". The source's part, then everything it raises, notifies and exits, walk
 * in written order, depth first; the instances settle after the source's patch and move, so its
 * raises reach a subroutine its target enters, and again after the walk, in rounds, with each
 * abandoned instance's `whenAbandoned` callbacks as parts. A guard, update, mapper, select or
 * schedule callback that throws, or an invalid delay, refuses the whole turn.
 */
// RETURN_TYPE: each branch builds one TurnResult variant; the union is the contract.
export const runTurn = (input: TurnInput): TurnResult => {
  const w: Walking = walking(input);
  const source = viewOf(w, input.at);

  if (Option.isNone(source)) return TurnResult.Unhandled();

  const view = source.value;
  const scoped = inputOf(w, input, view, input.payload, input.tag);

  return Selected.$match(choose(scoped, levelsOf(scoped), { ...view, memory: view.before }), {
    Defect: ({ slot }) => TurnResult.Refused({ code: "GuardDefect", slot }),
    Declined: ({ reasons, denials }) => TurnResult.Denied({ reasons, denials }),
    Unhandled: () => TurnResult.Unhandled(),
    Chosen: (chosen) => {
      const event = { tag: input.tag, payload: input.payload };
      const first = visit(w, view, chosen, PartCause.Source(), event, []);

      settle(w, true, false, true);

      if (Option.isSome(first)) walkOut(w, first.value, view, []);

      rounds(w);

      return Option.match(Option.fromUndefinedOr(w.refusals[0]), {
        onSome: (refused) => TurnResult.Refused(refused),
        onNone: () =>
          accepted(input, {
            parts: w.parts,
            changers: w.changers,
            ended: w.ended,
            endedAt: w.endedAt,
            live: w.live,
            after: w.after,
            firsts: w.firsts,
            steps: w.steps,
            repairs: [...w.repaired.values()],
            skipped: w.skipped,
            memoryOf: (key) => memoryOf(w, key),
            viewOf: (key) => viewOf(w, key),
          }),
      });
    },
  });
};
