import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "./index.css";
import { rememberModalTrigger } from "./components/modal";
import App from "./App.tsx";
import { initializeAppearanceAccent } from "./lib/appearance-accent";
import { initializeTheme } from "./lib/theme.ts";

initializeTheme();
initializeAppearanceAccent();
document.addEventListener("click", rememberModalTrigger, true);

if (document.documentElement.classList.contains("trekko-installed") && navigator.storage?.persist) {
  void navigator.storage.persist().catch(() => {});
}

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Service worker registration failed silently
    });
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
