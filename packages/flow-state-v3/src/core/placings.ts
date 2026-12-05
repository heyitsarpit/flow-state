import { Equal, Option, Result } from "effect";
import {
  callSlot,
  type Compiled,
  Operation,
  type PlaceInput,
  type Placement,
  type Values,
} from "./compiled.ts";
import {
  entryKeyOf,
  type Held,
  type Holder,
  holderName,
  Placement as Placed,
} from "./entry-view.ts";
import { type AddressKey, ROOT, slotPathOf } from "./instances.ts";
import { Life } from "./life.ts";
import { type Scope, readsOf, scopeOf } from "./reads.ts";
import { instanceScoped } from "./schedule-plan.ts";
import { Scopes } from "./scopes.ts";
import { type Machines, pick } from "./tx.ts";
import { type Incarnation, OwnedBy, type World } from "./world.ts";

/**
 * One read a scope places: its holder, its placement, its owner, and the view its select and
 * `when` read.
 */
export type Active = {
  readonly holder: Holder;
  readonly placing: Placement;
  readonly owner: OwnedBy;
  readonly view: PlaceInput;
  readonly input: Option.Option<Result.Result<Values, string>>;
};

type ScopeInfo = {
  readonly compiled: Compiled;
  readonly state: string;
  readonly reads: Scope;
  readonly prefix: string;
  readonly subject: Option.Option<AddressKey>;
  readonly ownerAt: (depth: number) => Option.Option<OwnedBy>;
};

const isHeldOperation = (op: Operation) =>
  Operation.$match(op, { Write: () => false, Read: () => true, Stream: () => true });

const addEachPlacing = (
  incarnation: Incarnation,
  operations: Option.Option<Compiled["operations"]>,
  scope: ScopeInfo,
  placing: Placement,
  owner: OwnedBy,
  view: PlaceInput,
  active: Map<string, Active>,
) => {
  const operation = `${scope.prefix}${placing.operation}`;

  const unkeyed = {
    holder: { life: incarnation.id, operation, subject: scope.subject, key: Option.none<string>() },
    placing,
    owner,
    view,
    input: Option.some(Result.fail(placing.select.slot)),
  };

  const read = Option.filter(
    Option.flatMap(operations, (ops) => Option.fromUndefinedOr(ops.get(operation))),
    isHeldOperation,
  );

  const listed = callSlot(placing.select, view);

  if (Result.isFailure(listed) || !Array.isArray(listed.success) || Option.isNone(read)) {
    active.set(holderName(unkeyed.holder), unkeyed);

    return;
  }

  const elements: ReadonlyArray<Values> = listed.success;

  for (const item of elements) {
    const text = readKeyOf(read.value, item);

    if (Option.isNone(text)) {
      // oxlint-disable-next-line lint-bomb/no-allocation-in-loop -- invalid `.each` element records one unkeyed issue
      active.set(holderName(unkeyed.holder), unkeyed);
      continue;
    }

    const holder = {
      life: incarnation.id,
      operation,
      subject: scope.subject,
      key: Option.some(text.value),
    };

    // oxlint-disable-next-line lint-bomb/no-allocation-in-loop -- one placed read per key returned by `.each`
    active.set(holderName(holder), {
      holder,
      placing,
      owner,
      view,
      input: Option.some(Result.succeed(item)),
    });
  }
};

const addSinglePlacing = (
  incarnation: Incarnation,
  operations: Option.Option<Compiled["operations"]>,
  scope: ScopeInfo,
  placing: Placement,
  owner: OwnedBy,
  view: PlaceInput,
  active: Map<string, Active>,
) => {
  const whenSkipped = Option.exists(
    placing.when,
    (when) => !Result.getOrElse(callSlot(when, view), () => false),
  );

  if (whenSkipped) return;

  if (placing.each) {
    addEachPlacing(incarnation, operations, scope, placing, owner, view, active);

    return;
  }

  const holder = {
    life: incarnation.id,
    operation: `${scope.prefix}${placing.operation}`,
    subject: scope.subject,
    key: Option.none<string>(),
  };

  active.set(holderName(holder), { holder, placing, owner, view, input: Option.none() });
};

// Each read one scope's active states place, the deepest state's last: its root level's, then
// its chain's, each state's owned by `ownerAt` its depth, an instance's under its slot's path.
const scopeActive = (
  incarnation: Incarnation,
  operations: Option.Option<Compiled["operations"]>,
  scope: ScopeInfo,
  active: Map<string, Active>,
) => {
  const view = readsOf(scope.reads, "Place", {});
  const chain = scope.compiled.states.get(scope.state)?.chain ?? [];

  const levels = [
    { placings: scope.compiled.rootPlacements, owner: scope.ownerAt(0) },
    ...chain.map((path, depth) => ({
      placings: scope.compiled.states.get(path)?.placements ?? [],
      owner: scope.ownerAt(depth + 1),
    })),
  ];

  for (const { placings, owner } of levels)
    if (Option.isSome(owner))
      for (const placing of placings)
        addSinglePlacing(incarnation, operations, scope, placing, owner.value, view, active);

  return active;
};

// The root's placing scope: its state, its view, and each depth's owner, the root level's the
// root and each state's its activation.
const rootActive = (compiled: Compiled, incarnation: Incarnation, active: Map<string, Active>) =>
  scopeActive(
    incarnation,
    Option.some(compiled.operations),
    {
      compiled,
      state: incarnation.state,
      reads: scopeOf(incarnation),
      prefix: "",
      subject: Option.none(),
      ownerAt: (depth) =>
        depth === 0
          ? Option.some(OwnedBy.Root())
          : Option.map(Option.fromUndefinedOr(incarnation.activations[depth - 1]), (activation) =>
              OwnedBy.State({ activation }),
            ),
    },
    active,
  );

// One live instance's placing scope, owned by the instance; a frozen instance places nothing.
const instanceActive = (
  compiled: Compiled,
  incarnation: Incarnation,
  key: AddressKey,
  active: Map<string, Active>,
) => {
  const instance = incarnation.instances.get(key);

  if (instance?.status === "Live")
    scopeActive(
      incarnation,
      Option.some(compiled.operations),
      {
        compiled: instance.slot.fragment,
        state: instance.state,
        reads: instanceScoped(incarnation, instance).reads,
        prefix: `${slotPathOf(instance)}.`,
        subject: Option.some(instance.at),
        ownerAt: () => Option.some(OwnedBy.Scope({ at: instance.at })),
      },
      active,
    );
};

/**
 * Each read the given scopes of an incarnation place, by holder name: the root's active states'
 * when the root is among them, then each named live instance's; every scope's for `All`.
 *
 * **Details**
 *
 * A scope's placings read only that scope's own state, memory and owners (an instance's view holds
 * no context, props or copy), so a scope no change replaced places what it placed before.
 */
export const activeIn = (machines: Machines, incarnation: Incarnation, scopes: Scopes) => {
  const active = new Map<string, Active>();
  const found = Option.fromUndefinedOr(machines.get(incarnation.actor.machine));

  if (Option.isSome(found)) {
    const compiled = found.value;

    Scopes.$match(scopes, {
      All: () => {
        rootActive(compiled, incarnation, active);

        for (const key of incarnation.instances.keys())
          instanceActive(compiled, incarnation, key, active);
      },
      Some: ({ scopes: touched }) => {
        for (const key of touched)
          if (key === ROOT) rootActive(compiled, incarnation, active);
          else instanceActive(compiled, incarnation, key, active);
      },
    });
  }

  return active;
};

/**
 * Whether a holder is one of the given scopes': the root's has no subject, an instance's names it.
 */
export const heldIn = (holder: Holder, scopes: Scopes) =>
  Scopes.$match(scopes, {
    All: () => true,
    Some: ({ scopes: touched }) => touched.has(Option.getOrElse(holder.subject, () => ROOT)),
  });

/**
 * The key text a read's input names, none when its Schema refuses it.
 */
export const readKeyOf = (operation: Operation, input: Values) =>
  Option.flatMap(
    Option.liftPredicate(input, (i) => Result.isSuccess(operation.walk.input.text(i))),
    (i) => operation.walk.keyText(pick(i, operation.keyFields)),
  );

// What a placement holds its read at: its entry, `failed` while a select's issue keeps its last
// key, `left` once it left. An entry key always holds its contract's separator, so neither word is
// one.
const heldAt = (placement: Option.Option<Placed>) =>
  Option.match(placement, {
    onNone: () => LEFT,
    onSome: (p) =>
      Placed.$match(p, {
        Placed: ({ entry, failed }) => (Option.isSome(failed) ? FAILED : entry),
        Unkeyed: () => FAILED,
        Left: () => LEFT,
      }),
  });

const LEFT = "left";
const FAILED = "failed";

// RETURN_TYPE: a type guard narrows a single-placement select result to `Values`.
const isSingleValues = (
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- matches Placement.select where stream selects may return undefined
  value: Values | undefined | ReadonlyArray<Values>,
): value is Values => value !== undefined && !Array.isArray(value);

/**
 * Unwraps a single-placement select result to its `Values` input, failing with `slot` when a
 * single placement's select returns an array or `undefined`.
 */
export const asSingleInput = (
  slot: string,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- matches Placement.select where stream selects may return undefined
  result: Result.Result<Values | undefined | ReadonlyArray<Values>, string>,
) =>
  Result.flatMap(result, (value) =>
    isSingleValues(value) ? Result.succeed(value) : Result.fail(slot),
  );

/**
 * Unwraps a single stream placement select result, treating `undefined` as `Option.none()`
 * stand-down rather than failure.
 */
export const asOptionalSingleInput = (
  slot: string,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- stream placements return undefined to stand down
  result: Result.Result<Values | undefined | ReadonlyArray<Values>, string>,
) =>
  Result.flatMap(result, (value) => {
    if (value === undefined) return Result.succeed(Option.none<Values>());

    return isSingleValues(value) ? Result.succeed(Option.some(value)) : Result.fail(slot);
  });

const wantedAt = (read: Operation, active: Active) =>
  Result.match(
    Option.getOrElse(active.input, () =>
      asSingleInput(active.placing.select.slot, callSlot(active.placing.select, active.view)),
    ),
    {
      onFailure: () => FAILED,
      onSuccess: (input) =>
        Option.match(readKeyOf(read, input), {
          onNone: () => FAILED,
          onSome: (text) => entryKeyOf(read.contract, text),
        }),
    },
  );

/**
 * The holders of an incarnation's placements that differ from what its active states place now,
 * for the given scopes, while the Runtime is open: a read placed at another key or owner than its
 * select names, one left that should be placed, or one placed that no active state places. Empty
 * when every placement follows its scope.
 *
 * **When to use**
 *
 * In test tooling: for every scope at a cut, and for the scopes a step's changes named after it.
 * The placements are decided for the touched scopes only, so a scope a change re-keyed and left
 * out would keep its old key.
 */
export const placementDrift = (
  world: World,
  machines: Machines,
  incarnation: Incarnation,
  scopes: Scopes,
) => {
  if (!Life.$is("Open")(world.life)) return [];

  const active = activeIn(machines, incarnation, scopes);
  const held = world.placements.get(incarnation.id) ?? new Map<string, Held<Placed>>();
  const operations = machines.get(incarnation.actor.machine)?.operations;

  const placedWrong = [...active].flatMap(([name, placed]) =>
    Option.toArray(
      Option.filter(
        Option.fromUndefinedOr(operations?.get(placed.holder.operation)),
        Operation.$is("Read"),
      ),
    ).flatMap((read) => {
      const placement = Option.fromUndefinedOr(held.get(name)?.value);
      const wanted = wantedAt(read, placed);

      const owned =
        wanted === FAILED ||
        Option.exists(Option.filter(placement, Placed.$is("Placed")), (p) =>
          Equal.equals(p.owner, placed.owner),
        );

      return heldAt(placement) === wanted && owned ? [] : [name];
    }),
  );

  const leftOver = [...held.values()].flatMap(({ holder, value }) =>
    heldIn(holder, scopes) && !Placed.$is("Left")(value) && !active.has(holderName(holder))
      ? [holderName(holder)]
      : [],
  );

  return [...placedWrong, ...leftOver];
};
