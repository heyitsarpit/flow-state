import { describe, expectTypeOf, it } from "vite-plus/test";
import type { ReadWrite, WriteOptions } from "../../src/index.ts";
import { Shell } from "../../fixtures/session/machines/shell.ts";
import { teams } from "../../fixtures/session/operations/reads.ts";
import { renameTeam } from "../../fixtures/session/operations/writes.ts";
import type { Renamed } from "../../fixtures/session/services.ts";

// Plan Operations O3, O5 (Pending D41): a read change is named by its contract, as Effect's
// `Ref.set` and `Ref.update` name a change: `teams.set(key, value)` replaces the data and
// `teams.update(key, (current) => next)` derives it. Its key has exactly the read's key fields;
// its data is the read's value. `writes` reads the success value and the input, typed from the
// write's contract. Each pin is two-sided: the right shape needs no annotation, a wrong one does
// not compile.

type Teams = { readonly org: string; readonly names: { readonly [team: string]: string } };

declare const withExtra: { readonly org: string; readonly team: string };

describe("Plan Operations O3, O5: read changes are typed by their read", () => {
  it("`set` takes the read's key and value, `update` the key and an update of the value", () => {
    expectTypeOf(teams.set({ org: "acme" }, { org: "acme", names: {} })).toEqualTypeOf<ReadWrite>();
    expectTypeOf(
      teams.update({ org: "acme" }, (current) => ({ org: current.org, names: current.names })),
    ).toEqualTypeOf<ReadWrite>();

    // @ts-expect-error Plan Operations O5: `team` is not the teams read's key
    teams.set({ team: "t-1" }, { org: "acme", names: {} });
    // @ts-expect-error Pending D41: a key holds exactly the read's key fields
    teams.set(withExtra, { org: "acme", names: {} });
    // @ts-expect-error Pending D41: the data is the read's value
    teams.set({ org: "acme" }, { org: "acme", name: {} });
    // @ts-expect-error Pending D41: `set` takes a value, never an update of it
    teams.set({ org: "acme" }, (current: Teams) => current);
    // @ts-expect-error Pending D41: `update` takes an update, never a value
    teams.update({ org: "acme" }, { org: "acme", names: {} });
    // @ts-expect-error Plan Operations O5: an update returns the read's value
    teams.update({ org: "acme" }, (current) => current.names);
    // @ts-expect-error Pending D41: an update returns the new data; it never declines
    teams.update({ org: "acme" }, () => undefined);
    teams.update({ org: "acme" }, (current) => {
      // @ts-expect-error Pending D41: an update reads the current data and never changes it
      // oxlint-disable-next-line no-param-reassign -- the planted mutation the type refuses
      current.names = {};

      return current;
    });
  });

  it("an operation's `writes` reads its success value and input, typed by its contract", () => {
    expectTypeOf(teams.update({ org: "acme" }, (current) => current)).toEqualTypeOf<ReadWrite>();

    renameTeam.outcomes(
      { success: Shell.E.Renamed, failure: {}, unknown: Shell.E.RenameUnsure },
      {
        writes: ({ value, input }) => {
          expectTypeOf(value).toEqualTypeOf<typeof Renamed.Type>();
          expectTypeOf(input.name).toEqualTypeOf<string>();

          // @ts-expect-error Pending D41: a key's fields have the read's key types
          const refused = teams.update({ org: value.org }, (current) => current);

          return [refused, teams.update({ org: value.org ?? "" }, (current) => current)];
        },
      },
    );

    expectTypeOf<Parameters<typeof renameTeam.outcomes>[1]>().toEqualTypeOf<
      WriteOptions<
        typeof Renamed.Type,
        { readonly org: string; readonly team: string; readonly name: string }
      >
    >();

    renameTeam.outcomes(
      { success: Shell.E.Renamed, failure: {}, unknown: Shell.E.RenameUnsure },
      // @ts-expect-error Plan Operations O3: `writes` returns read changes, not values
      { writes: ({ value }) => [{ org: value.org }] },
    );

    renameTeam.outcomes(
      { success: Shell.E.Renamed, failure: {}, unknown: Shell.E.RenameUnsure },
      // @ts-expect-error Pending D41: `writes` returns a list of changes, not one record
      { writes: ({ value }) => ({ teams: { key: { org: value.team }, data: [] } }) },
    );
  });
});
