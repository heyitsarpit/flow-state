# graph-mermaid: `flow graph --format mermaid`, proposed final output

Interview note: Mermaid is a picture, not text a reader parses, so no Haiku question set reads it. Two defects found by
reading it against the real output: the guard labels had the wrong polarity (`only when CartNotEmpty is denied`: a
handler is taken unless its guard denies), and the app chart drew a send edge the text view rightly refuses to draw
(`PayWith`'s targets are chosen when a turn runs). Both are fixed below; nothing else is removed. The chart's Flow-built
names (`raises card.Submit`) became the same words as the text view (`passes Submit to card`).

Source: `packages/flow-state-v3/fixtures/shop/machines/checkout-flow.ts` (states, handlers, guards, exits)
and `cart.ts`, `cart-badge.ts`, `cart-pulse.ts`, `mini-cart.ts`, `shopper.ts` plus `services/shop/machines/pay.ts`
(sends, commits, context reads). Plan: @plan.Inspection.O6 (a state diagram per machine and a flowchart of sends and
context reads).

## One machine: `flow graph Shop/CheckoutFlow --format mermaid`

```mermaid
stateDiagram-v2
    [*] --> BROWSING
    BROWSING --> ADDRESS : Begin, unless EmptyCart or CartBusy denies
    ADDRESS --> SHIPPING : AddressEntered
    ADDRESS --> BROWSING : Back
    ADDRESS --> BROWSING : CartChanged, unless CartNotEmpty denies
    state SHIPPING {
        [*] --> METHOD
        METHOD --> SLOT : MethodChosen
        SLOT --> METHOD : Back
    }
    METHOD --> ADDRESS : Back
    SHIPPING --> BROWSING : CartChanged, unless CartNotEmpty denies
    SLOT --> PAY : SlotChosen
    PAY --> SHIPPING : Back, by history
    PAY --> BROWSING : CartChanged, unless CartNotEmpty denies
    PAY --> CHALLENGE : ChallengeRequired
    state CHALLENGE {
        [*] --> ThreeDSecure
    }
    CHALLENGE --> PAY : exit Passed
    CHALLENGE --> PAY : exit Declined
    CHALLENGE --> PAY : exit TimedOut
    CHALLENGE --> PAY : Back
    CHALLENGE --> BROWSING : CartChanged, unless CartNotEmpty denies
    BROWSING --> DONE : PaymentChanged, unless NotPaid denies
    ADDRESS --> DONE : PaymentChanged, unless NotPaid denies
    SHIPPING --> DONE : PaymentChanged, unless NotPaid denies
    PAY --> DONE : PaymentChanged, unless NotPaid denies
    CHALLENGE --> DONE : PaymentChanged, unless NotPaid denies
    DONE --> [*]
    note right of ADDRESS
        trait form: Shop/AddressForm
        AddressTyped passes Typed to form
        guard allowed denies LongerThanTheCourierTakes
    end note
    note right of PAY
        trait card: Shop/CardForm
        PayByCard passes Submit to card
        PayWith sends CardChosen, PayRequested to a Checkout/Pay chosen when it runs
    end note
```

## The app: `flow graph --app shop --format mermaid`

```mermaid
flowchart LR
    subgraph Shop
        Shopper["Shop/Shopper<br/>GUEST, SIGNED_IN"]
        Cart["Shop/Cart<br/>OPEN"]
        CartBadge["Shop/CartBadge<br/>SHOWN"]
        CheckoutFlow["Shop/CheckoutFlow<br/>BROWSING ... DONE"]
    end
    subgraph Checkout
        Pay["Checkout/Pay<br/>IDLE ... LEFT"]
    end
    subgraph Operations
        addLine[["Shop/add-line"]]
        setQuantity[["Shop/set-quantity"]]
        payOp[["Checkout/pay"]]
        placeOrder[["Checkout/place-order"]]
        voidAuth[["Checkout/void-authorization"]]
        intentStatus[["Checkout/intent-status"]]
        orderForCart[["Checkout/order-for-cart"]]
    end
    Shopper -. "context shopper: name" .-> Cart
    Shopper -. "context shopper: name" .-> CheckoutFlow
    Cart -. "context cart: lines" .-> CartBadge
    Cart -. "context count: lines; busy: adding, wanted" .-> CheckoutFlow
    Pay -. "context payment: state" .-> CheckoutFlow
    Cart -- "commits add" --> addLine
    Cart -- "commits set" --> setQuantity
    Pay -- "commits pay" --> payOp
    CheckoutFlow -- "commits pay (shared transaction, warn SharedTransaction)" --> payOp
    Pay -- "commits place" --> placeOrder
    Pay -- "commits void" --> voidAuth
    intentStatus -- "reads intent" --> Pay
    orderForCart -- "reads order" --> Pay
```

Legend: dotted arrow is a context read (reader on the arrowhead), plain arrow is a commit, double box is an operation.
No arrow is drawn for a send: its target is chosen when a turn runs, so the chart cannot know it.

## What Mermaid cannot show that the text view can

- Rule detail on an edge: handler place (`on.Add[0]`), `updates` fields, `times 1` retry limits, shadowed, late or
  unreached marks, and warnings such as `SharedTransaction` sit in the text lines; Mermaid labels stay a few words.
- Scale: Mermaid draws one machine or one app wiring; per-state operation outcome routes (success, failure, notSent,
  unknown), `each` placements with `max`, and lazy entries are text-only, because a diagram that carries them stops
  being readable.
