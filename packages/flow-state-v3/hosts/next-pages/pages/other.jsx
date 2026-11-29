import Link from "next/link";
import { Boundary } from "../shared/views.js";
import { capture } from "../shared/server.js";

// The page a client navigation reaches, with its own payload, applied after ready.
export const getServerSideProps = async () => ({
  props: { payload: await capture({ other: "other from server" }) },
});

export default function Other({ payload }) {
  return (
    <main>
      <Link href="/" data-link="home">
        home
      </Link>
      <Boundary name="other" payload={payload} />
    </main>
  );
}
