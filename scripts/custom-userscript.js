(() => {
  Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  window.__HERMIT_SANDBOX_ACTIVE__ = true;
})();
