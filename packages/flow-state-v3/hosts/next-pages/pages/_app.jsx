import { Providers } from "../shared/views.js";

export default function HostApp({ Component, pageProps }) {
  return (
    <Providers>
      <Component {...pageProps} />
    </Providers>
  );
}
