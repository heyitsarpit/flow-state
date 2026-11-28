import { Option, Predicate, Result, Struct } from "effect";
import type { Compiled, Values } from "./compiled.ts";
import type { DomainRead, OrderSpec } from "./entity-meta.ts";
import { recordView, registryOf } from "./entity-view.ts";
import { entryKeyOf } from "./entry-view.ts";
import { byCodeUnits, type World } from "./world.ts";

// The data an entry holds for a read at an input, when it has landed: its key text made by the
// read's own operation, as its entries are kept.
const landedAt = (
  world: World,
  machines: ReadonlyMap<string, Compiled>,
  read: DomainRead,
  input: Values,
) =>
  Option.flatMap(Option.fromUndefinedOr(registryOf(machines).readOps.get(read.contract)), (at) =>
    Option.flatMap(
      Option.fromUndefinedOr(machines.get(at.machine)?.operations.get(at.operation)),
      (op) =>
        Option.flatMap(op.walk.keyText(Struct.pick(input, op.keyFields)), (text) =>
          Option.flatMap(
            Option.fromUndefinedOr(world.entries.get(entryKeyOf(read.contract, text))),
            (entry) => Option.map(entry.data, (d) => d.value),
          ),
        ),
    ),
  );

// How two values of one order term compare: numbers, bigints and Dates by value, strings of a key
// field by their code units; anything else ties.
// FLOW_STATE_ALLOW_UNKNOWN: a record's field values are its fields' own.
const compareTerm = (keyField: boolean, x: unknown, y: unknown) => {
  if (Predicate.isDate(x) && Predicate.isDate(y)) return x.getTime() - y.getTime();

  if (
    (Predicate.isNumber(x) && Predicate.isNumber(y)) ||
    (Predicate.isBigInt(x) && Predicate.isBigInt(y))
  )
    return Number(x > y) - Number(x < y);

  if (keyField && Predicate.isString(x) && Predicate.isString(y)) return byCodeUnits(x, y);

  return 0;
};

/**
 * How two records compare by a declared order: numbers, bigints and Dates by value, and key fields
 * that take strings by their code units; anything else ties.
 */
export const compareByOrder = (
  order: OrderSpec,
  primaryKey: ReadonlyArray<string>,
  a: Values,
  b: Values,
) => {
  for (const { field, direction } of order.terms) {
    const by = compareTerm(
      primaryKey.some((k) => k === field),
      a[field],
      b[field],
    );

    if (by !== 0) return direction === "asc" ? by : -by;
  }

  return 0;
};

/**
 * The pages of a paged read's chain at a world: the first page's input, then each next cursor its
 * page gives, while each page has landed; an unpaged read's one page.
 */
export const pagesOf = (
  world: World,
  machines: ReadonlyMap<string, Compiled>,
  read: DomainRead,
  input: Values,
) => {
  // FLOW_STATE_ALLOW_UNKNOWN: a page's output is the read's own value.
  const pages: Array<{ readonly input: Values; readonly output: unknown }> = [];

  return Option.match(read.pagedBy, {
    onNone: () =>
      Option.match(landedAt(world, machines, read, input), {
        onNone: () => pages,
        onSome: (output) => [{ input, output }],
      }),
    onSome: ({ field, next }) => {
      let at: Values = { ...input, [field]: input[field] ?? null };

      for (
        let page = landedAt(world, machines, read, at);
        Option.isSome(page);
        page = landedAt(world, machines, read, at)
      ) {
        pages.push({ input: at, output: page.value });

        const cursor = Result.getOrElse(
          Result.try(() => next.run({ output: page.value, input: at })),
          () => null,
        );

        if (cursor === null || cursor === undefined) break;

        at = { ...at, [field]: cursor };
      }

      return pages;
    },
  });
};

/**
 * A paged read's next page input, from its chain's last landed page: none when no page has
 * landed yet, or the last says there is none after it.
 */
export const nextPageOf = (
  world: World,
  machines: ReadonlyMap<string, Compiled>,
  read: DomainRead,
  input: Values,
) =>
  Option.flatMap(read.pagedBy, ({ field, next }) => {
    const pages = pagesOf(world, machines, read, { ...input, [field]: null });
    const last = pages.at(-1);

    if (last === undefined) return Option.some({ ...input, [field]: null });

    const cursor = Result.getOrElse(
      Result.try(() => next.run({ output: last.output, input: last.input })),
      () => null,
    );

    return cursor === null || cursor === undefined
      ? Option.none<Values>()
      : Option.some({ ...input, [field]: cursor });
  });

/**
 * A domain read's answer at a world: its records page by page, each as a record view, and whether
 * it is stale; undefined while no page has landed.
 */
export const answerView = (
  world: World,
  machines: ReadonlyMap<string, Compiled>,
  domain: string,
  entry: string,
  input: Values,
) => {
  const read = registryOf(machines).readsByEntry.get(domain)?.get(entry);

  if (read === undefined) return undefined;

  const pages = pagesOf(world, machines, read, input);

  if (pages.length === 0) return undefined;

  const views = pages.map(({ input: at, output }) =>
    Result.getOrElse(
      Result.try(() => read.records.run({ output, input: at })),
      () => [],
    ).flatMap((r) => {
      const view = recordView(world, machines, read.entity.id, r, Option.none());

      return view === undefined || Predicate.hasProperty(view, "_tag") ? [] : [view];
    }),
  );

  // Pages show in the declared order: a history loaded newest page first shows its oldest first.
  return {
    pages: Option.match(read.order, {
      onNone: () => views,
      onSome: (order) =>
        views.toSorted((a, b) =>
          a[0] === undefined || b[0] === undefined
            ? 0
            : compareByOrder(order, read.entity.primaryKey, a[0], b[0]),
        ),
    }),
    stale: false,
  };
};
