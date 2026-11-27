import { Option } from "effect";
import { type Finding, invalid } from "../error.ts";
import { type Alternative, type Compiled, InternalsId, Target } from "./compiled.ts";
import {
  altCanFireFromLeaf,
  computeReachability,
  endingEventsOfOp,
  levelsForLeaf,
  type ReachState,
} from "./reachability.ts";
import { atOrBelow } from "./tree.ts";

/**
 * One proven `TerminalLeft` breach discovered statically on a `Compiled` machine or placed
 * fragment.
 */
export type TerminalProof = {
  readonly machineId: string;
  readonly path: ReadonlyArray<string | number>;
  readonly terminal: string;
  readonly offender: string;
};

const targetLeavesTerminal = (target: Option.Option<Target>, terminal: string) =>
  Option.exists(target, (t) =>
    Target.$match(t, {
      State: ({ path }) => !atOrBelow(path, terminal),
      History: ({ path }) => !atOrBelow(path, terminal),
    }),
  );

const opProducesTag = (compiled: Compiled, activeOps: ReadonlySet<string>, tag: string) => {
  for (const opName of activeOps) {
    const op = compiled.operations.get(opName);

    if (op !== undefined && endingEventsOfOp(op).includes(tag)) return true;
  }

  return false;
};

const eventCanOccurInTerminal = (
  compiled: Compiled,
  levelPath: string,
  tag: string,
  externalEvents: Option.Option<ReadonlySet<string>>,
  activeOps: ReadonlySet<string>,
) => {
  const scheds =
    levelPath === "" ? compiled.rootSchedules : (compiled.states.get(levelPath)?.schedules ?? []);

  return (
    (Option.isSome(externalEvents) && externalEvents.value.has(tag)) ||
    compiled.events.get(tag)?.public === true ||
    compiled[InternalsId].reactions.some((r) => r.event.event === tag) ||
    compiled[InternalsId].propReactions.some((r) => r.event.event === tag) ||
    scheds.some((sched) => sched.send === tag) ||
    opProducesTag(compiled, activeOps, tag)
  );
};

const makeProof = (compiled: Compiled, terminal: string, offender: string) => ({
  machineId: compiled.id,
  path: [compiled.id, "rules", "terminals"],
  terminal,
  offender,
});

const proveAltAgainstTerminal = (
  compiled: Compiled,
  terminal: string,
  leaf: string,
  tag: string,
  alt: Alternative,
  proofs: Array<TerminalProof>,
) => {
  if (!altCanFireFromLeaf(alt, leaf)) return;

  if (Option.isSome(alt.exit)) {
    proofs.push(makeProof(compiled, terminal, `${tag} (${alt.exit.value.exit})`));

    return;
  }

  if (targetLeavesTerminal(alt.target, terminal)) proofs.push(makeProof(compiled, terminal, tag));
};

const proveTerminalOnLeaf = (
  compiled: Compiled,
  terminal: string,
  leaf: string,
  externalEvents: Option.Option<ReadonlySet<string>>,
  activeOps: ReadonlySet<string>,
  proofs: Array<TerminalProof>,
) => {
  for (const [lvlPath, level] of levelsForLeaf(compiled, leaf)) {
    for (const [tag, alts] of level) {
      if (!eventCanOccurInTerminal(compiled, lvlPath, tag, externalEvents, activeOps)) continue;

      for (const alt of alts) proveAltAgainstTerminal(compiled, terminal, leaf, tag, alt, proofs);
    }
  }
};

const proveSubroutineExitsForTerminal = (
  compiled: Compiled,
  terminal: string,
  proofs: Array<TerminalProof>,
) => {
  for (const slot of compiled.slots) {
    if (!slot.subroutine || slot.at === "" || !atOrBelow(slot.at, terminal)) continue;

    for (const [exitName, alts] of slot.exits) {
      if (alts.some((alt) => targetLeavesTerminal(alt.target, terminal))) {
        proofs.push(makeProof(compiled, terminal, `${slot.fragment.id} (${exitName})`));
      }
    }
  }
};

const proveOwnTerminals = (
  compiled: Compiled,
  reach: ReachState,
  externalEvents: Option.Option<ReadonlySet<string>>,
  proofs: Array<TerminalProof>,
) => {
  if (Option.isNone(compiled.rules) || compiled.rules.value.terminals.length === 0) return;

  for (const terminal of compiled.rules.value.terminals) {
    for (const [leaf, node] of compiled.states) {
      if (node.children.length === 0 && atOrBelow(leaf, terminal)) {
        proveTerminalOnLeaf(compiled, terminal, leaf, externalEvents, reach.activeOps, proofs);
      }
    }

    proveSubroutineExitsForTerminal(compiled, terminal, proofs);
  }
};

const collectUnreachableRuleWarnings = (
  compiled: Compiled,
  reach: ReachState,
  warnings: Array<Finding>,
) => {
  if (Option.isNone(compiled.rules)) return;

  const rules = compiled.rules.value;

  for (const inv of rules.invariants) {
    if (Option.isNone(inv.state)) continue;

    const scope = inv.state.value;

    if (![...reach.leaves].some((leaf) => atOrBelow(leaf, scope))) {
      warnings.push(
        invalid([compiled.id, "rules", "invariants", inv.name], "RuleSubjectUnreachable", {
          name: inv.id,
          other: scope,
        }),
      );
    }
  }

  for (const trn of rules.turns) {
    if (Option.isNone(trn.on) || reach.handledEvents.has(trn.on.value)) continue;

    warnings.push(
      invalid([compiled.id, "rules", "turns", trn.name], "RuleSubjectUnreachable", {
        name: trn.id,
        other: trn.on.value,
      }),
    );
  }
};

const proveRulesRecursive = (
  compiled: Compiled,
  externalEvents: Option.Option<ReadonlySet<string>>,
  slotPrefix: string,
  terminalProofs: Array<TerminalProof>,
  warnings: Array<Finding>,
  visitedIds: Set<string>,
) => {
  const visitKey = `${compiled.id}@${slotPrefix}`;

  if (visitedIds.has(visitKey)) return;
  visitedIds.add(visitKey);

  const reach = computeReachability(compiled, externalEvents);

  proveOwnTerminals(compiled, reach, externalEvents, terminalProofs);
  collectUnreachableRuleWarnings(compiled, reach, warnings);

  for (const slot of compiled.slots) {
    const subEvents = reach.raises.get(slot.name) ?? new Set<string>();
    const nextPrefix = slotPrefix === "" ? slot.name : `${slotPrefix}.${slot.name}`;

    proveRulesRecursive(
      slot.fragment,
      Option.some(subEvents),
      nextPrefix,
      terminalProofs,
      warnings,
      visitedIds,
    );
  }
};

/**
 * Proves terminal non-leaving (`TerminalLeft`) and rule subject reachability
 * (`RuleSubjectUnreachable`) statically across a `Compiled` machine and all placed fragments.
 */
export const proveCompiledRules = (compiled: Compiled) => {
  const terminalProofs: Array<TerminalProof> = [];
  const warnings: Array<Finding> = [];

  proveRulesRecursive(compiled, Option.none(), "", terminalProofs, warnings, new Set());

  const errors: ReadonlyArray<Finding> = terminalProofs.map((proof) =>
    invalid(proof.path, "TerminalLeft", { name: proof.terminal, other: proof.offender }),
  );

  return { terminalProofs, errors, warnings };
};
