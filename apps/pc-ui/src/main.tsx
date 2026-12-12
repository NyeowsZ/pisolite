import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

// WebView2 production hardening: block context menu, reload, DevTools, and zoom shortcuts.
window.addEventListener("contextmenu", (e) => e.preventDefault());
window.addEventListener("keydown", (e) => {
  const key = e.key.toLowerCase();
  if (
    e.key === "F5" ||
    e.key === "F12" ||
    (e.ctrlKey && ["r", "p", "w", "+", "-", "=", "0"].includes(key)) ||
    (e.ctrlKey && e.shiftKey && ["i", "j", "c"].includes(key)) ||
    (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight"))
  ) {
    e.preventDefault();
  }
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
