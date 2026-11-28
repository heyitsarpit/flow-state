import { Option, Predicate } from "effect";
import { type Compiled, Operation } from "../core/compiled.ts";
import { DomainEntry } from "../core/entity-meta.ts";
import { appWarnings, machineWarnings } from "../core/warnings.ts";
import { Action } from "../core/compiled.ts";
import type { Finding } from "../error.ts";
import type { Model } from "./inspect-model.ts";

/**
 * The deny codes each guard's literal return type allows, and a note of what each transition's
 * sends name, by machine id and place, read from an app's source by the one source-and-type-facts
 * adapter the CLI's check shares.
 */
export type TypeFacts = {
  readonly denyCodes: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>>;
  readonly sends: Readonly<Record<string, Readonly<Record<string, string>>>>;
};

/**
 * How a Model treats a guard that can deny: with the facts given, refusing one they leave out, or
 * none, refusing every such guard; `lenient` lists such a guard's codes as the facts give them,
 * none when they give none, for a fingerprint a Story run reads without source.
 */
export type FactsMode = {
  readonly facts: Option.Option<TypeFacts>;
  readonly lenient: boolean;
};

/**
 * Orders values by a text they are known by.
 */
export const byText =
  <A>(key: (a: A) => string) =>
  (a: A, b: A) => {
    const x = key(a);
    const y = key(b);

    if (x < y) return -1;

    return x > y ? 1 : 0;
  };

/**
 * Every alternative of a Compiled, with the state it is written on ("" for the root) and its
 * event; a slot's exits and callbacks by `slot.port`.
 */
export const alternativesOf = (compiled: Compiled) => [
  ...[...compiled.root].flatMap(([event, alternatives]) =>
    alternatives.map((alternative) => ({ from: "", event, alternative })),
  ),
  ...[...compiled.states.values()].flatMap((node) =>
    [...node.on].flatMap(([event, alternatives]) =>
      alternatives.map((alternative) => ({ from: node.path, event, alternative })),
    ),
  ),
  ...compiled.slots.flatMap((slot) =>
    [...slot.exits, ...slot.callbacks].flatMap(([port, alternatives]) =>
      alternatives.map((alternative) => ({
        from: slot.at,
        event: `${slot.name}.${port}`,
        alternative,
      })),
    ),
  ),
];

/**
 * Every operation of a machine as the Model lists it.
 */
export const operationsOf = (compiled: Compiled) =>
  [...compiled.operations.values()].map((operation) => ({
    machine: compiled.id,
    name: operation.name,
    contract: operation.contract,
    verb: Operation.$match(operation, {
      Write: () => "write",
      Read: (op) => op.verb,
      Stream: () => "stream",
    }),
    concurrency: Operation.$match(operation, {
      Write: (op) => op.concurrency,
      Read: () => "",
      Stream: () => "",
    }),
    keyFields: [...operation.keyFields],
    inputFields: [...operation.inputFields],
    idempotency: Operation.$match(operation, {
      Write: (op) => (op.idempotency === "attempt" ? ("attempt" as const) : [...op.idempotency]),
      Read: () => "attempt" as const,
      Stream: () => "attempt" as const,
    }),
    services: operation.services.run().map((key) => key.key),
  }));

/**
 * Each entity domain the machines' operations bind, as recorded.
 */
export const domainsOf = (machines: ReadonlyArray<Compiled>) => {
  const found = new Map<string, Model["domains"][number]>();

  const add = (
    domain: string,
    entity: { readonly id: string; readonly fields: ReadonlyArray<string> },
  ) =>
    found.set(`${domain} ${entity.id}`, {
      id: domain,
      entity: entity.id,
      fields: [...entity.fields],
    });

  for (const compiled of machines)
    for (const operation of compiled.operations.values())
      Option.map(operation.domain, (entry) =>
        DomainEntry.$match(entry, {
          Read: ({ read }) => add(read.domain, read.entity),
          Write: ({ write }) => Option.map(write.output, (out) => add(write.domain, out.entity)),
          Listen: ({ listen }) => listen.entities.map((entity) => add(listen.domain, entity)),
        }),
      );

  return [...found.values()].toSorted(byText((d) => `${d.id} ${d.entity}`));
};

/**
 * Each transition whose sends choose their targets at run time, with its source note.
 */
export const sendsOf = (compiled: Compiled, mode: FactsMode) =>
  alternativesOf(compiled).flatMap(({ event, alternative }) => {
    const count = alternative.actions.filter((action) => Action.$is("Send")(action)).length;

    return count === 0
      ? []
      : [
          {
            from: compiled.id,
            place: alternative.at,
            event,
            count,
            note: Option.getOrNull(
              Option.flatMap(mode.facts, (facts) =>
                Option.fromUndefinedOr(facts.sends[compiled.id]?.[alternative.at]),
              ),
            ),
          },
        ];
  });

/**
 * The check's warnings over the machines, each once, by its code and what it names.
 */
export const warningsOf = (machines: ReadonlyArray<Compiled>) => {
  const seen = new Set<string>();

  return [...machines.flatMap(machineWarnings), ...appWarnings(machines)].flatMap(
    (finding: Finding) => {
      const code =
        "reason" in finding.details && Predicate.isString(finding.details.reason)
          ? finding.details.reason
          : finding.code;

      const subjects = finding.path.length === 0 ? [] : [String(finding.path[0])];
      const key = `${code} ${subjects.join(" ")}`;

      if (seen.has(key)) return [];

      seen.add(key);

      return [{ code, subjects }];
    },
  );
};
