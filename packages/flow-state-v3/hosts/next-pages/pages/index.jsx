import Link from "next/link";
import { Boundary, DraftBox } from "../shared/views.js";
import { capture } from "../shared/server.js";

// The page's one payload, captured in the request: React 18 has no request cache, so a first load
// is one capture.
export const getServerSideProps = async () => ({
  props: { payload: await capture({ home: "home from server", draft: "" }) },
});

export default function Home({ payload }) {
  return (
    <main>
      <Link href="/other" data-link="other">
        other
      </Link>
      <Boundary name="home" payload={payload}>
        <DraftBox />
      </Boundary>
    </main>
  );
}
