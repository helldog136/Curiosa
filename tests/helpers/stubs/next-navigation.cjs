// next/navigation as the browser tests need it (PageTabs reads `?tab=` from it): the query of the page, read when asked.
exports.useSearchParams = () => new URLSearchParams(window.location.search);
exports.usePathname = () => window.location.pathname;
