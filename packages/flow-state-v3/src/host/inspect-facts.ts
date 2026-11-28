import { defect } from "../core/defect.ts";
import type { Model } from "./inspect-model.ts";
import type { App } from "./runtime.ts";

/**
 * The deny codes each guard's literal return type allows, by machine id and guard place, read from
 * an app's source by the one source-and-type-facts adapter the CLI's check shares.
 */
export type TypeFacts = {
  readonly denyCodes: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>>;
};

/**
 * Reads the type facts of the source files given: the CLI's adapter, for `flow graph` and Flow's
 * own tests.
 */
// RETURN_TYPE: the public contract, until the adapter is built.
export const typeFactsOf = async (files: ReadonlyArray<string>): Promise<TypeFacts> =>
  defect(`typeFactsOf(${String(files.length)} files) is not built`);

/**
 * Reads an app's Model with the type facts given, so guards that can deny list their codes.
 */
// RETURN_TYPE: the public contract, until reading a Model is built.
export const inspectWith = async (app: App, facts: TypeFacts): Promise<Model> =>
  defect(`inspectWith(${app.id}, ${String(Object.keys(facts.denyCodes).length)}) is not built`);
