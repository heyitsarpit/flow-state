// Start page walkthrough

// Prose: TBD

import assert from "node:assert/strict";
import { Context, Duration, Effect, Exit, Layer, Schema, Stream } from "effect";
import { act } from "react";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  Outcome,
  resource,
  runtimeSetup,
  stream,
  subroutine,
  trait,
  transaction,
} from "flow-state";
import {
  FlowProvider,
  handle,
  useActor,
  useActorByRef,
  useOnEmit,
  useView,
} from "flow-state/react";
import { definePresentation, Fake, ruleCoverage, Story } from "flow-state/testing";

// Example: shared errors, schema, and bank port
export class Declined extends Schema.TaggedError<Declined>()("Declined", { code: Schema.String }) {}

export class NoResponse extends Schema.TaggedError<NoResponse>()("NoResponse", {
  why: Schema.String,
}) {}

const Balance = Schema.Struct({ cents: Schema.Number });

type DepositInput = { readonly account: string; readonly cents: number };

export class BankApi extends Context.Service<
  BankApi,
  {
    readonly balance: (account: string) => Effect.Effect<{ readonly cents: number }, NoResponse>;
    readonly deposit: (
      input: DepositInput,
    ) => Effect.Effect<{ readonly cents: number }, Declined | NoResponse>;
    readonly feed: (account: string) => Stream.Stream<{ readonly cents: number }>;
  }
>()("Bank/Api") {}

const BankLive = Layer.succeed(BankApi, {
  balance: (account) =>
    // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: wraps browser fetch
    Effect.tryPromise({
      try: async () =>
        Schema.decodeUnknownSync(Balance)(await (await fetch(`/api/accounts/${account}`)).json()),
      catch: (error) => new NoResponse({ why: String(error) }),
    }),
  deposit: (input) =>
    Effect.gen(function* () {
      const body = JSON.stringify(input);

      // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: wraps browser fetch
      const res = yield* Effect.tryPromise({
        try: () => fetch(`/api/accounts/${input.account}/deposits`, { method: "POST", body }),
        catch: (error) => new NoResponse({ why: String(error) }),
      });

      if (res.ok) return { cents: input.cents };

      if (res.status === 422) return yield* Effect.fail(new Declined({ code: "limit" }));

      return yield* Effect.fail(new NoResponse({ why: String(res.status) }));
    }),
  feed: () => Stream.empty,
});

// Example: operations (resource, transaction, stream)
export const accountBalance = resource({
  id: "Bank/balance",
  input: { account: Schema.String },
  key: ["account"],
  staleTime: "1 minute",
  gcTime: "5 minutes",
  services: [BankApi],
  lookup: (input) => BankApi.use((bank) => bank.balance(input.account)),
});

export const deposit = transaction({
  id: "Bank/deposit",
  input: { account: Schema.String, cents: Schema.Number },
  key: ["account"],
  concurrency: "reject",
  services: [BankApi],
  commit: (input) =>
    BankApi.use((bank) => bank.deposit(input)).pipe(
      Effect.flatMap((done) => Outcome.success(done)),
      Effect.catchTag("Declined", (error) => Outcome.failure(error)),
      Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)),
    ),
});

export const balanceFeed = stream({
  id: "Bank/balanceFeed",
  input: { account: Schema.String },
  output: Balance,
  key: ["account"],
  delivers: "latest",
  services: [BankApi],
  subscribe: ({ account }) => Stream.service(BankApi).pipe(Stream.flatMap((b) => b.feed(account))),
});

// Example: parent Theme machine (AUTO follows OS preference; no duplicated state/memory)
export const Theme = definition({
  id: "Bank/Theme",
  states: ["AUTO", "LIGHT", "DARK"],
  events: {
    Choose: { mode: Schema.Literals(["auto", "light", "dark"]) },
    SystemChanged: { system: Schema.Literals(["light", "dark"]) },
  },
  memory: { system: Flow.initial(Schema.Literals(["light", "dark"]), "light") },
});

export const ThemeMachine = machine(Theme, ({ S }) => ({
  default: S.AUTO,
  on: {
    Choose: [
      { guard: [({ event }) => event.mode === "light" || deny("NotLight")], target: S.LIGHT },
      { guard: [({ event }) => event.mode === "dark" || deny("NotDark")], target: S.DARK },
      { target: S.AUTO },
    ],
    SystemChanged: { updateMemory: ({ event }) => ({ system: event.system }) },
  },
  states: { AUTO: {}, LIGHT: {}, DARK: {} },
}));

// Example: generic fragments (Debounce trait, RetryCooldown trait, 4-state VerifyCode subroutine)
export const Debounce = trait(
  {
    id: "Common/Debounce",
    hostEvents: { Input: { value: Schema.String } },
    internalEvents: { Settle: {} },
    memory: { draft: Flow.initial(Schema.String, ""), value: Flow.initial(Schema.String, "") },
    schedules: { wait: { restartOn: Schema.String } },
  },
  ({ E }) => ({
    schedules: {
      wait: {
        schedule: Duration.millis(300),
        restartOn: ({ memory }) => memory.draft,
        send: E.Settle,
      },
    },
    on: {
      Input: { updateMemory: ({ event }) => ({ draft: event.value }) },
      Settle: { updateMemory: ({ memory }) => ({ value: memory.draft }) },
    },
  }),
);

export const RetryCooldown = trait(
  {
    id: "Common/RetryCooldown",
    hostEvents: { Failed: {}, Retry: {} },
    internalEvents: { Cooled: {} },
    memory: { cooling: Flow.initial(Schema.Boolean, false) },
    schedules: { cooldown: {} },
  },
  ({ E }) => ({
    schedules: { cooldown: { schedule: Duration.seconds(5), armOn: [E.Failed], send: E.Cooled } },
    on: {
      Failed: { updateMemory: () => ({ cooling: true }) },
      Cooled: { updateMemory: () => ({ cooling: false }) },
      Retry: { guard: [({ memory }) => !memory.cooling || deny("CoolingDown")] },
    },
  }),
);

export const VerifyCode = subroutine(
  {
    id: "Common/VerifyCode",
    states: ["SENDING", "AWAITING", "CHECKING", "LOCKED"],
    default: "SENDING",
    hostEvents: { Sent: {}, Submit: { code: Schema.String }, Cancel: {} },
    internalEvents: { Valid: {}, Wrong: {} },
    exits: { Verified: Flow.exit({}), Cancelled: Flow.exit({}), Locked: Flow.exit({}) },
    memory: { tries: Flow.initial(Schema.Number, 0) },
  },
  ({ S, exits }) => ({
    states: {
      SENDING: { on: { Sent: S.AWAITING, Cancel: exits.Cancelled } },
      AWAITING: { on: { Submit: S.CHECKING, Cancel: exits.Cancelled } },
      CHECKING: {
        on: {
          Valid: exits.Verified,
          Wrong: [
            { guard: [({ memory }) => memory.tries >= 4 || deny("TryAgain")], target: S.LOCKED },
            { target: S.AWAITING, updateMemory: ({ memory }) => ({ tries: memory.tries + 1 }) },
          ],
        },
      },
      LOCKED: { on: { Cancel: exits.Locked } },
    },
  }),
);

// Example: Deposit machine with nested states, operations, guards, schedules, rules, context, fragments
export const Deposit = definition({
  id: "Bank/Deposit",
  states: [
    { OPEN: ["EDITING", "REVIEW"] },
    { VERIFYING: VerifyCode },
    "SENDING",
    "DONE",
    "REFUSED",
    "CHECKING",
  ],
  events: {
    Input: { value: Schema.String },
    Review: { cents: Schema.Number },
    Send: { cents: Schema.Number },
    Verify: {},
    Submit: { code: Schema.String },
    Cancel: {},
    Refresh: {},
    Failed: {},
    Retry: {},
    Reset: {},
  },
  internalEvents: {
    BalanceLoaded: { cents: Schema.Number },
    Done: {},
    Refused: { code: Schema.String },
    Busy: {},
    Unsure: Flow.uncertain({}),
    Offline: {},
    AutoReset: {},
  },
  memory: {
    balanceCents: Flow.initial(Schema.Number, 0),
    lastCents: Flow.initial(Schema.Number, 0),
  },
  context: {
    mode: Flow.context(Theme.state),
    isDark: Flow.context(Schema.Boolean, {
      reads: { state: Theme.state, system: Theme.M.system },
      select: ({ state, system }) => state === "DARK" || (state === "AUTO" && system === "dark"),
    }),
  },
  schedules: { autoReset: {} },
  traits: { amount: Debounce, retry: RetryCooldown },
  operations: ({ E }) => ({
    balance: accountBalance.outcomes({
      success: E.BalanceLoaded.from((b) => ({ cents: b.cents })),
      failure: { NoResponse: E.Offline, Defect: E.Offline, Interrupted: E.Offline },
    }),
    deposit: deposit.outcomes({
      success: E.Done,
      failure: { Declined: E.Refused.from((error) => ({ code: error.code })) },
      notSent: E.Busy,
      unknown: E.Unsure,
    }),
    feed: balanceFeed.outcomes({
      value: E.BalanceLoaded.from((b) => ({ cents: b.cents })),
      failure: { Closed: E.Offline, Defect: E.Offline, Interrupted: E.Offline },
    }),
  }),
});

export const DepositMachine = machine(Deposit, ({ S, E, O }) => ({
  default: S.OPEN,
  on: {
    BalanceLoaded: { updateMemory: ({ event }) => ({ balanceCents: event.cents }) },
    Done: S.DONE,
    Refused: S.REFUSED,
    Busy: S.SENDING,
    Unsure: { target: S.CHECKING, actions: [O.deposit.cancel] },
    Offline: {},
    Reset: S.OPEN,
  },
  states: {
    OPEN: {
      default: S.OPEN.EDITING,
      activities: [O.feed.subscribe(() => ({ account: "main" }))],
      on: {
        Refresh: { actions: [O.balance.lookup(() => ({ account: "main" }))] },
        Verify: S.VERIFYING,
        Send: {
          guard: [({ event }) => event.cents > 0 || deny("NonPositiveAmount")],
          target: S.SENDING,
          updateMemory: ({ event }) => ({ lastCents: event.cents }),
          actions: [O.deposit.commit(({ event }) => ({ account: "main", cents: event.cents }))],
        },
      },
      states: {
        EDITING: {
          on: {
            Review: {
              target: S.OPEN.REVIEW,
              updateMemory: ({ event }) => ({ lastCents: event.cents }),
            },
          },
        },
        REVIEW: {},
      },
    },
    VERIFYING: {
      exits: { Verified: S.SENDING, Cancelled: S.OPEN, Locked: S.OPEN },
      on: {
        Submit: { raise: [E.VERIFYING.Submit.from(({ event }) => event)] },
        Cancel: { raise: [E.VERIFYING.Cancel] },
      },
    },
    SENDING: {},
    DONE: {
      schedules: { autoReset: { schedule: Duration.seconds(5), send: E.AutoReset } },
      on: { AutoReset: S.OPEN },
    },
    REFUSED: {},
    CHECKING: {},
  },
})).rules(({ E, turn }) => ({
  invariants: { AmountNeverNegative: ({ memory }) => memory.lastCents >= 0 },
  turns: {
    ResetReturnsToOpen: turn({ on: E.Reset, check: ({ after }) => after.state === "OPEN.EDITING" }),
  },
}));

// Example: component-local QuickPreset machine with props and emit
export const QuickPreset = definition({
  id: "Bank/QuickPreset",
  states: ["IDLE", "ARMED"],
  events: { Click: {} },
  props: {
    cents: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
    disabled: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  },
  emits: { Picked: { cents: Schema.Number } },
  memory: {},
});

export const QuickPresetMachine = machine(QuickPreset, ({ S, emits }) => ({
  default: S.IDLE,
  states: {
    IDLE: {
      on: {
        Click: { guard: [({ props }) => !props.disabled || deny("Disabled")], target: S.ARMED },
      },
    },
    ARMED: {
      on: {
        Click: {
          target: S.IDLE,
          emit: [emits.Picked.from(({ props }) => ({ cents: props.cents }))],
        },
      },
    },
  },
}));

// Example: app, actorRefs, and Fake.server
export const themeActor = actorRef(ThemeMachine, "main");
export const depositActor = actorRef(DepositMachine, "main");

export const bankApp = app({
  id: "bank",
  machines: {
    theme: ThemeMachine,
    deposit: { machine: DepositMachine, context: { mode: themeActor, isDark: themeActor } },
    quickPreset: QuickPresetMachine,
  },
});

export const bankSetup = runtimeSetup({ app: bankApp, services: BankLive });

export const BankServer = Fake.server("BankServer", {
  truth: Schema.Struct({ balance: Schema.Number }),
  initial: { balance: 0 },
  endpoints: {
    deposit: Fake.call({
      request: { account: Schema.String, cents: Schema.Number },
      success: Schema.Struct({ cents: Schema.Number }),
      failure: Schema.Never,
      handle: (truth: { readonly balance: number }, { cents }) => ({
        truth: { balance: truth.balance + cents },
        exit: Exit.succeed({ cents }),
      }),
    }),
  },
  lost: () => new NoResponse({ why: "lost" }),
});

export const BankFake = Layer.effect(
  BankApi,
  Effect.map(BankServer, (server) => ({
    balance: () => Effect.succeed({ cents: 0 }),
    deposit: (input) => server.deposit(input),
    feed: () => Stream.empty,
  })),
);

export const autoResets = Story.app(bankSetup, {
  id: "bank/auto-resets",
  fixtures: [BankFake],
  runRules: [],
})
  .ensure(themeActor)
  .ensure(depositActor)
  .send(themeActor, Theme.E.Choose({ mode: "dark" }))
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("deposited")
  .advance("4999 millis")
  .checkpoint("just before reset")
  .advance("1 millis")
  .checkpoint("reset");

export const lostDeposit = Story.app(bankSetup, {
  id: "bank/lost-deposit",
  fixtures: [BankFake],
  runRules: [],
})
  .ensure(themeActor)
  .ensure(depositActor)
  .world(BankServer.deposit.drop({ at: "response" }))
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("unsure");

const timedRun = await autoResets.run();

assert.equal(timedRun.checkpoints["just before reset"].read(depositActor)?.state, "DONE");

assert.equal(timedRun.checkpoints.reset.read(depositActor)?.state, "OPEN.EDITING");

const lostRun = await lostDeposit.run();

assert.equal(lostRun.checkpoints.unsure.read(BankServer).balance, 500);

assert.equal(lostRun.checkpoints.unsure.read(depositActor)?.state, "CHECKING");

assert.ok(ruleCoverage([timedRun, lostRun]).total > 0);

// Example: Presentation
export const depositTour = definePresentation(lostDeposit, {
  scenes: [{ at: "unsure", caption: "Connection drops after the bank accepts the deposit" }],
});

// Example: React UI with FlowProvider, handle, useActor + props, and useOnEmit
type PresetProps = {
  readonly cents: number;
  readonly disabled: boolean;
  readonly onPick: (cents: number) => void;
};

function PresetButton({ cents, disabled, onPick }: PresetProps) {
  const preset = useActor(QuickPresetMachine, { props: { cents, disabled } });
  const state = useView(preset, (s) => s.state);
  useOnEmit(preset, { Picked: ({ cents: picked }) => onPick(picked) });

  return (
    <button disabled={disabled} onClick={() => preset.send(QuickPreset.E.Click())}>
      {state === "ARMED" ? `Confirm $${cents / 100}?` : `$${cents / 100}`}
    </button>
  );
}

function DepositPanel() {
  const theme = useActorByRef(themeActor, {});
  const actor = useActorByRef(depositActor, {});
  const state = useView(actor, (s) => s.state);
  const props = handle(actor, { onClick: Deposit.E.Review({ cents: 500 }) });
  const pickDark = () => theme.send(Theme.E.Choose({ mode: "dark" }));

  return (
    <div>
      <button data-testid="toggle-theme" onClick={pickDark}>
        Theme
      </button>
      <button data-testid="review" {...props}>
        {state}
      </button>
      {[500, 1000].map((cents) => (
        <PresetButton
          key={cents}
          cents={cents}
          disabled={state === "SENDING"}
          onPick={(amount) => actor.send(Deposit.E.Review({ cents: amount }))}
        />
      ))}
    </div>
  );
}

export const bankView = (
  <FlowProvider setup={bankSetup}>
    <DepositPanel />
  </FlowProvider>
);

export const interactBankView = async (container: HTMLElement) => {
  const review = container.querySelector('[data-testid="review"]');
  assert.ok(review instanceof HTMLButtonElement);
  assert.equal(review.textContent, "OPEN.EDITING");
  await act(async () => {
    review.click();
  });
  assert.equal(review.textContent, "OPEN.REVIEW");
};
