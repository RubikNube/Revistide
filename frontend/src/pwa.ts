export function registerPwa() {
  if (
    import.meta.env.PROD &&
    "serviceWorker" in navigator &&
    window.isSecureContext
  ) {
    return navigator.serviceWorker.register(
      `${import.meta.env.BASE_URL}sw.js`,
      { updateViaCache: "none" },
    );
  }
  return Promise.resolve(null);
}
