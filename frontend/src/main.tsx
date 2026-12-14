import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";
import { registerPwa } from "./pwa";
void registerPwa().catch(() => {
  // The online app remains usable when offline installation fails.
});
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
