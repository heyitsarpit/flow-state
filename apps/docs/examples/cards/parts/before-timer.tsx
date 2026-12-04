import { useState } from "react";
import { useMutation } from "./react-query.ts";

declare function postDeposit(cents: number): Promise<unknown>;

// [!region before-timer]
const BACK_TO_FORM_MS = 5000;

function DepositScreen() {
  const [step, setStep] = useState<"form" | "done">("form");

  const mutation = useMutation({
    mutationFn: (cents: number) => postDeposit(cents),
    onSuccess: () => {
      setStep("done");
      setTimeout(() => setStep("form"), BACK_TO_FORM_MS);
    },
  });

  return step === "done" ? (
    <p>Deposited.</p>
  ) : (
    <button disabled={mutation.isPending} onClick={() => mutation.mutate(500)}>
      Deposit $5
    </button>
  );
}
// [!endregion before-timer]

export { BACK_TO_FORM_MS, DepositScreen };
