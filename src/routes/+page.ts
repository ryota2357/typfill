// Overrides the layout's `ssr = false` so prerendering emits the page's
// <title> and meta description as static HTML for crawlers and link previews
// that don't run JS. Safe only because this page holds no browser-only state;
// template routes restore from localStorage and would hydrate mismatched.
export const ssr = true;
