import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "./react-query.ts";

// [!region before-deposit]
class Declined extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function DepositButton() {
  const queryClient = useQueryClient();
  const attempt = useRef(crypto.randomUUID());
  const [mayHaveLanded, setMayHaveLanded] = useState(false);

  const mutation = useMutation({
    mutationFn: async (cents: number) => {
      const res = await fetch("/api/accounts/main/deposits", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": attempt.current },
        body: JSON.stringify({ cents }),
      });

      if (res.status === 422) throw new Declined("limit");

      if (!res.ok) throw new Error(String(res.status));
    },
    onSuccess: () => {
      attempt.current = crypto.randomUUID();
      setMayHaveLanded(false);
    },
    onError: (error) => setMayHaveLanded(!(error instanceof Declined)),
  });

  const dismiss = () => {
    setMayHaveLanded(false);
    mutation.reset();
  };

  return (
    <div>
      <button disabled={mutation.isPending} onClick={() => mutation.mutate(500)}>
        {mutation.isPending ? "Depositing..." : "Deposit $5"}
      </button>
      {mutation.isSuccess && <p>Deposited.</p>}
      {mutation.error instanceof Declined && (
        <div>
          <p>The bank refused it: {mutation.error.code}</p>
          <button onClick={dismiss}>Dismiss</button>
        </div>
      )}
      {mayHaveLanded && (
        <div>
          <p>No answer from the bank. Your deposit may or may not have gone through.</p>
          <button onClick={() => queryClient.invalidateQueries({ queryKey: ["balance"] })}>
            Check balance
          </button>
          <button disabled={mutation.isPending} onClick={() => mutation.mutate(500)}>
            Try again
          </button>
          <button onClick={dismiss}>Dismiss</button>
        </div>
      )}
    </div>
  );
}
// [!endregion before-deposit]

export { DepositButton };
