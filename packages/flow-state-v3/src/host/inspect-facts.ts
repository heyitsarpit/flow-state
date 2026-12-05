import { Option } from "effect";
import type { Model } from "./inspect-model.ts";
import { modelOf, type TypeFacts } from "./inspect-read.ts";
import type { App } from "./runtime.ts";

export type { TypeFacts } from "./inspect-read.ts";

/**
 * The type facts a project's sources give, read by the CLI's source reader, which is loaded only
 * when asked, so no browser bundle that reaches the internals loads the parser.
 */
export const typeFactsOf = async (files: ReadonlyArray<string>) =>
  (await import("./cli/facts.ts")).typeFactsOf(files);

/**
 * Reads an app's Model with the type facts given, so guards that can deny list their codes.
 */
// RETURN_TYPE: the Model contract inspect(app) shares.
export const inspectWith = (app: App, facts: TypeFacts): Promise<Model> =>
  modelOf(app, { facts: Option.some(facts), lenient: false });
