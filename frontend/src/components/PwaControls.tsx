import { useEffect, useState } from "react";

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}

export default function PwaControls() {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [standalone, setStandalone] = useState(false);
  const [offline, setOffline] = useState(() => !navigator.onLine);
  const [cached, setCached] = useState(false);

  useEffect(() => {
    const display = window.matchMedia?.("(display-mode: standalone)");
    const updateDisplay = () => setStandalone(display?.matches ?? false);
    const offer = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPrompt);
    };
    const installed = () => setPrompt(null);
    const updateNetwork = () => setOffline(!navigator.onLine);
    let disposed = false;
    let registration: ServiceWorkerRegistration | undefined;
    const workers = new Set<ServiceWorker>();
    const status = () => {
      if (!disposed) setCached(registration?.active?.state === "activated");
    };
    const watch = () => {
      for (const worker of [registration?.installing, registration?.active]) {
        if (worker && !workers.has(worker)) {
          workers.add(worker);
          worker.addEventListener("statechange", status);
        }
      }
      status();
    };
    // Registration happens once at the entry point, outside React StrictMode.
    if (import.meta.env.PROD && "serviceWorker" in navigator) {
      void navigator.serviceWorker.ready.then((ready) => {
        if (disposed) return;
        registration = ready;
        watch();
        registration.addEventListener("updatefound", watch);
      });
    }
    updateDisplay();
    display?.addEventListener("change", updateDisplay);
    window.addEventListener("beforeinstallprompt", offer);
    window.addEventListener("appinstalled", installed);
    window.addEventListener("online", updateNetwork);
    window.addEventListener("offline", updateNetwork);
    return () => {
      disposed = true;
      display?.removeEventListener("change", updateDisplay);
      window.removeEventListener("beforeinstallprompt", offer);
      window.removeEventListener("appinstalled", installed);
      window.removeEventListener("online", updateNetwork);
      window.removeEventListener("offline", updateNetwork);
      registration?.removeEventListener("updatefound", watch);
      workers.forEach((worker) =>
        worker.removeEventListener("statechange", status),
      );
    };
  }, []);

  if (!offline && !cached && (!prompt || standalone)) return null;

  return (
    <div className="pwa-controls">
      <span className="pwa-status" role="status">
        {offline
          ? "Offline. Zum Lernen brauchst du eine Verbindung zum Backend."
          : cached
            ? "App-Oberfläche offline verfügbar. Zum Lernen brauchst du das Backend."
            : ""}
      </span>
      {prompt && !standalone && (
        <button
          type="button"
          onClick={async () => {
            setPrompt(null);
            try {
              await prompt.prompt();
            } catch {
              // Installation through the browser menu remains available.
            }
          }}
        >
          App installieren
        </button>
      )}
    </div>
  );
}
