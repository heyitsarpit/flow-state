/* oxlint-disable lint-bomb/no-nullish-function-contracts -- a `.from` map returns null to send nothing (Presentation R2) */
import { useState } from "react";
import { handle, useActorByRef } from "../../src/react/index.ts";
import { mainCart } from "./app.ts";
import { Cart } from "./machines/cart.ts";

// The checkout's quantity box, written with the bridge (Presentation O8 case 2).

/**
 * Case 2: a guarded send that parses first and sends nothing on a bad number (shop's checkout).
 */
export function QuantityBox({ lineId }: { readonly lineId: string }) {
  const cart = useActorByRef(mainCart, {});
  const [qty, setQty] = useState("");

  return (
    <>
      <input aria-label="quantity" value={qty} onChange={(e) => setQty(e.currentTarget.value)} />
      <button
        type="button"
        {...handle(cart, {
          onClick: Cart.E.SetQuantity.from(() => {
            const parsed = Number(qty);

            return qty !== "" && Number.isFinite(parsed) ? { lineId, quantity: parsed } : null;
          }),
        })}
      >
        Set
      </button>
    </>
  );
}
