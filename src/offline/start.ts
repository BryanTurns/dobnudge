import { registration } from "./register";

const status = document.getElementById("offline")!;
const installed =
  matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
document.getElementById("install")!.hidden = installed;

/** Asks the service worker whether every file is saved. */
function check(worker: ServiceWorker): Promise<boolean> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (event) => resolve(event.data === true);
    worker.postMessage("check", [port2]);
  });
}

const NOT_SAVED = "Not saved for offline use yet. Reopen this page with a good connection.";

async function report(): Promise<void> {
  if (!registration) {
    status.textContent = "This browser can't save the app for offline use.";
    return;
  }
  status.textContent = "Saving for offline use…";
  const slow = setTimeout(() => (status.textContent = NOT_SAVED), 60_000);
  // Without a connection this can fail, but an earlier copy may be working.
  const failed = await registration.then(() => false, () => true);
  if (failed && !(await navigator.serviceWorker.getRegistration())) {
    clearTimeout(slow);
    status.textContent = NOT_SAVED;
    return;
  }
  const { active } = await navigator.serviceWorker.ready;
  const saved = await check(active!);
  clearTimeout(slow);
  status.textContent = saved ? "Ready for offline use" : NOT_SAVED;
}

if (registration) {
  // Nothing on this page can be lost, so show a new version straight away.
  let updating = navigator.serviceWorker.controller !== null;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (updating) location.reload();
    updating = true;
  });
  // A Home Screen app can stay open for days without loading the page again.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) registration?.then((r) => r.update()).catch(() => {});
  });
  // Asks iOS not to clear the copy when space runs low.
  if (installed) navigator.storage?.persist?.().catch(() => {});
}
void report();
