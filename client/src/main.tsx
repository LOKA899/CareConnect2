import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import "./lib/i18n";
import { attemptChunkReload } from "./lib/chunk-reload";

window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  attemptChunkReload();
});

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Root element not found");
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>
);
