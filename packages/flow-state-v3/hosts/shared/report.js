// The script each host puts before hydration: it keeps the first element the server sent for each
// boundary and every error logged or reported, so the page can tell whether hydration kept the
// server's tree. React regenerates a mismatched tree and reports some mismatches only on the
// console, and production builds log minified codes.
export const REPORT = `(() => {
  const first = {};
  const errors = [];
  const keep = () => {
    for (const el of document.querySelectorAll("[data-boundary]")) {
      const name = el.getAttribute("data-boundary");
      if (!(name in first)) first[name] = el;
    }
  };
  new MutationObserver(keep).observe(document, { childList: true, subtree: true });
  const log = console.error;
  console.error = (...args) => { errors.push(args.map(String).join(" ")); log.apply(console, args); };
  addEventListener("error", (event) => errors.push(String(event.message)));
  window.__flowReady = [];
  window.__flowReport = () => ({
    kept: Object.fromEntries(Object.entries(first).map(([name, el]) => [name, document.contains(el)])),
    errors,
  });
})();`;
