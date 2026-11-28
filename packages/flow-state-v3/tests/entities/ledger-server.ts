import { Exit, Schema } from "effect";
import { Fake } from "../../src/host/testing/index.ts";
import { Account, Missing, Refused, Silent, Tag } from "./ledger-records.ts";

// The ledger's fake server: three accounts and a tag, every change bumping one sequence that the
// changed account takes as its version, and a control that answers branch lists out of order.

const Truth = Schema.Struct({
  accounts: Schema.Record(Schema.String, Account.Record),
  tags: Schema.Record(Schema.String, Tag.Record),
  seq: Schema.Number,
  misordered: Schema.Boolean,
  guardIgnored: Schema.Boolean,
});

type Truth = typeof Truth.Type;

const bump = (truth: Truth, account: typeof Account.Record.Type) => ({
  ...truth,
  seq: truth.seq + 1,
  accounts: { ...truth.accounts, [account.id]: { ...account, version: truth.seq + 1 } },
});

export const LedgerServer = Fake.server("Ledger", {
  truth: Truth,
  initial: {
    accounts: {
      a: { id: "a", branch: "north", owner: "ana", balance: 100, version: 1 },
      b: { id: "b", branch: "north", owner: "ben", balance: 50, version: 1 },
      c: { id: "c", branch: "south", owner: "cy", balance: 10, version: 1 },
    },
    tags: { t: { id: "t", label: "vip" } },
    seq: 1,
    misordered: false,
    guardIgnored: false,
  },
  endpoints: {
    account: Fake.call({
      request: { id: Schema.String },
      success: Account.Record,
      failure: Missing,
      handle: (truth: Truth, { id }) => {
        const held = truth.accounts[id];

        return {
          truth,
          exit: held === undefined ? Exit.fail(new Missing({ id })) : Exit.succeed(held),
        };
      },
    }),
    branch: Fake.call({
      request: { branch: Schema.String, min: Schema.Number },
      success: Schema.Array(Account.Record),
      failure: Schema.Never,
      handle: (truth: Truth, { branch, min }) => ({
        truth,
        exit: Exit.succeed(
          Object.values(truth.accounts)
            .filter((a) => a.branch === branch && a.balance >= min)
            .toSorted(
              (x, y) =>
                (x.balance - y.balance || Number(x.id > y.id) - Number(x.id < y.id)) *
                (truth.misordered ? -1 : 1),
            ),
        ),
      }),
    }),
    ranked: Fake.call({
      request: { branch: Schema.String },
      success: Schema.Array(Account.Record),
      failure: Schema.Never,
      handle: (truth: Truth, { branch }) => ({
        truth,
        exit: Exit.succeed(
          Object.values(truth.accounts)
            .filter((a) => a.branch === branch)
            .toSorted((x, y) => y.balance - x.balance),
        ),
      }),
    }),
    tag: Fake.call({
      request: { id: Schema.String },
      success: Tag.Record,
      failure: Schema.Never,
      handle: (truth: Truth, { id }) => ({
        truth,
        exit: Exit.succeed(truth.tags[id] ?? { id, label: "" }),
      }),
    }),
    adjust: Fake.call({
      idempotencyKey: "key",
      request: {
        account: Schema.String,
        by: Schema.Number,
        ifMatch: Schema.NullOr(Schema.Number),
        key: Schema.String,
      },
      success: Account.Record,
      failure: Refused,
      handle: (truth: Truth, { account, by, ifMatch }) => {
        const held = truth.accounts[account];

        if (held === undefined)
          return { truth, exit: Exit.fail(new Refused({ reason: "missing" })) };

        if (!truth.guardIgnored && ifMatch !== null && ifMatch !== held.version)
          return { truth, exit: Exit.fail(new Refused({ reason: "stale" })) };

        const next = bump(truth, { ...held, balance: held.balance + by });

        return { truth: next, exit: Exit.succeed(next.accounts[account] ?? held) };
      },
    }),
    transfer: Fake.call({
      idempotencyKey: "key",
      request: { from: Schema.String, to: Schema.String, cents: Schema.Number, key: Schema.String },
      success: Schema.Array(Account.Record),
      failure: Refused,
      handle: (truth: Truth, { from, to, cents }) => {
        const a = truth.accounts[from];
        const b = truth.accounts[to];

        if (a === undefined || b === undefined)
          return { truth, exit: Exit.fail(new Refused({ reason: "missing" })) };

        const next = bump(bump(truth, { ...a, balance: a.balance - cents }), {
          ...b,
          balance: b.balance + cents,
        });

        return {
          truth: next,
          exit: Exit.succeed([next.accounts[from] ?? a, next.accounts[to] ?? b]),
        };
      },
    }),
    relabel: Fake.call({
      idempotencyKey: "key",
      request: { tag: Schema.String, label: Schema.String, key: Schema.String },
      success: Tag.Record,
      failure: Schema.Never,
      handle: (truth: Truth, { tag, label }) => {
        const next = { ...truth, tags: { ...truth.tags, [tag]: { id: tag, label } } };

        return { truth: next, exit: Exit.succeed({ id: tag, label }) };
      },
    }),
    closeAccount: Fake.call({
      idempotencyKey: "key",
      request: {
        account: Schema.String,
        ifMatch: Schema.NullOr(Schema.Number),
        key: Schema.String,
      },
      success: Schema.Struct({ version: Schema.Number }),
      failure: Refused,
      handle: (truth: Truth, { account, ifMatch }) => {
        const held = truth.accounts[account];

        if (held === undefined || (ifMatch !== null && ifMatch !== held.version))
          return { truth, exit: Exit.fail(new Refused({ reason: "stale" })) };

        const next = {
          ...truth,
          seq: truth.seq + 1,
          accounts: Object.fromEntries(
            Object.entries(truth.accounts).filter(([k]) => k !== account),
          ),
        };

        return { truth: next, exit: Exit.succeed({ version: next.seq }) };
      },
    }),
  },
  controls: {
    ignoreGuard: Fake.control({}, (truth: Truth) => ({ ...truth, guardIgnored: true })),
    setBalance: Fake.control(
      { id: Schema.String, balance: Schema.Number },
      (truth: Truth, { id, balance }) => {
        const held = truth.accounts[id];

        return held === undefined ? truth : bump(truth, { ...held, balance });
      },
    ),
    // A change written past the version, as a server that forgets to bump it does: the same
    // version now answers a different value.
    setBalanceQuietly: Fake.control(
      { id: Schema.String, balance: Schema.Number },
      (truth: Truth, { id, balance }) => {
        const held = truth.accounts[id];

        return held === undefined
          ? truth
          : { ...truth, accounts: { ...truth.accounts, [id]: { ...held, balance } } };
      },
    ),
    close: Fake.control({ id: Schema.String }, (truth: Truth, { id }) => ({
      ...truth,
      seq: truth.seq + 1,
      accounts: Object.fromEntries(Object.entries(truth.accounts).filter(([k]) => k !== id)),
    })),
    misorder: Fake.control({}, (truth: Truth) => ({ ...truth, misordered: true })),
    setLabel: Fake.control(
      { id: Schema.String, label: Schema.String },
      (truth: Truth, { id, label }) => ({
        ...truth,
        tags: { ...truth.tags, [id]: { id, label } },
      }),
    ),
  },
  lost: () => new Silent(),
});
