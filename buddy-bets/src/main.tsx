import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App, Boundary } from "./ui/App.tsx";
import "./ui/styles.css";

createRoot(document.getElementById("root")!).render(<StrictMode><Boundary><App /></Boundary></StrictMode>);

// The offline shell only exists in the built site, never in the single-file copy.
if ("serviceWorker" in navigator && window.isSecureContext && document.querySelector('link[rel="manifest"]'))
  navigator.serviceWorker.register("./sw.js").catch(() => { /* dev server, or a host without one */ });
