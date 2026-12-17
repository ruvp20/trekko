import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "./index.css";
import { rememberModalOrigin } from "./components/modal";
import App from "./App.tsx";
import { initializeTheme } from "./lib/theme.ts";

initializeTheme();
document.addEventListener("click", rememberModalOrigin, true);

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
