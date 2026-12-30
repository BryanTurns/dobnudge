/** Starts saving the app for offline use. The dev server has no saved copy. */
export const registration: Promise<ServiceWorkerRegistration> | null =
  import.meta.env.PROD && "serviceWorker" in navigator
    ? navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" })
    : null;
registration?.catch(() => {}); // Offline, or blocked. The start page reports it.
