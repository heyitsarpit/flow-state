# graph-mermaid: `flow graph --format mermaid`, drawn from the real shop fixtures

Source: `packages/flow-state-v3/fixtures/shop/machines/checkout-flow.ts` (states, handlers, guards, exits)
and `cart.ts`, `cart-badge.ts`, `cart-pulse.ts`, `mini-cart.ts`, `shopper.ts` plus `services/shop/machines/pay.ts`
(sends, commits, context reads). Plan: @plan.Inspection.O6 (a state diagram per machine and a flowchart of sends and
context reads).

## One machine: `flow graph Shop/CheckoutFlow --format mermaid`

```mermaid
stateDiagram-v2
    [*] --> BROWSING
    BROWSING --> ADDRESS : Begin, denied by EmptyCart or CartBusy
    ADDRESS --> SHIPPING : AddressEntered
    ADDRESS --> BROWSING : Back
    ADDRESS --> BROWSING : CartChanged, only when CartNotEmpty is denied
    state SHIPPING {
        [*] --> METHOD
        METHOD --> SLOT : MethodChosen
        SLOT --> METHOD : Back
    }
    METHOD --> ADDRESS : Back
    SHIPPING --> BROWSING : CartChanged, only when CartNotEmpty is denied
    SLOT --> PAY : SlotChosen
    PAY --> SHIPPING : Back, by history
    PAY --> BROWSING : CartChanged, only when CartNotEmpty is denied
    PAY --> CHALLENGE : ChallengeRequired
    state CHALLENGE {
        [*] --> ThreeDSecure
    }
    CHALLENGE --> PAY : exit Passed
    CHALLENGE --> PAY : exit Declined
    CHALLENGE --> PAY : exit TimedOut
    CHALLENGE --> PAY : Back
    CHALLENGE --> BROWSING : CartChanged, only when CartNotEmpty is denied
    BROWSING --> DONE : PaymentChanged, denied by NotPaid unless PAID
    ADDRESS --> DONE : PaymentChanged, denied by NotPaid unless PAID
    SHIPPING --> DONE : PaymentChanged, denied by NotPaid unless PAID
    PAY --> DONE : PaymentChanged, denied by NotPaid unless PAID
    CHALLENGE --> DONE : PaymentChanged, denied by NotPaid unless PAID
    DONE --> [*]
    note right of ADDRESS
        trait form: Shop/AddressForm
        AddressTyped raises form.Typed
        guard allowed denies LongerThanTheCourierTakes
    end note
    note right of PAY
        trait card: Shop/CardForm
        PayByCard raises card.Submit
        PayWith sends Checkout/Pay CardChosen, PayRequested
    end note
```

## The app: `flow graph --app shop --format mermaid`

```mermaid
flowchart LR
    subgraph Shop
        Shopper["Shop/Shopper<br/>GUEST, SIGNED_IN"]
        Cart["Shop/Cart<br/>OPEN"]
        CartBadge["Shop/CartBadge<br/>SHOWN"]
        CartPulse["Shop/CartPulse<br/>QUIET, PULSING"]
        MiniCart["Shop/MiniCart<br/>SHOWN, CLOSED"]
        CheckoutFlow["Shop/CheckoutFlow<br/>BROWSING ... DONE"]
    end
    subgraph Checkout
        Pay["Checkout/Pay<br/>IDLE ... PAID"]
    end
    subgraph Operations
        addLine[["Carts.addLine"]]
        setQuantity[["Carts.setQuantity"]]
        quickAdd[["Carts.quickAdd"]]
        cartRead[["Carts.cart (read)"]]
        payOp[["Checkout.pay"]]
    end
    Shopper -. "context shopper: name" .-> Cart
    Shopper -. "context shopper: name" .-> CheckoutFlow
    Cart -. "context cart: lines" .-> CartBadge
    Cart -. "context lines, count: lines, wanted" .-> CartPulse
    Cart -. "context count: lines; busy: adding, wanted" .-> CheckoutFlow
    Pay -. "context payment: state" .-> CheckoutFlow
    CheckoutFlow == "sends CardChosen, PayRequested" ==> Pay
    Cart -- "commits add" --> addLine
    Cart -- "commits set" --> setQuantity
    MiniCart -- "commits quickAdd" --> quickAdd
    cartRead -- "reads, places while open" --> MiniCart
    Pay -- "commits pay" --> payOp
    CheckoutFlow -- "commits pay (shared transaction, warn SharedTransaction)" --> payOp
```

Legend: dotted arrow is a context read (reader on the arrowhead), thick arrow is a send, plain arrow is a commit, double
box is an operation.

## What Mermaid cannot show that the text view can

- Rule detail on an edge: handler place (`on.Add[0]`), `updates` fields, `times 1` retry limits, shadowed, late or
  unreached marks, and warnings such as `SharedTransaction` sit in the text lines; Mermaid labels stay a few words.
- Scale: Mermaid draws one machine or one app wiring; per-state operation outcome routes (success, failure, notSent,
  unknown), `each` placements with `max`, and lazy entries are text-only, because a diagram that carries them stops
  being readable.
