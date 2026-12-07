import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

if (window.zerok?.desktop && /Mac/.test(navigator.userAgent)) {
  document.documentElement.classList.add("zerok-mac");
  window.zerok.onFullscreen?.((fullscreen) => {
    document.documentElement.classList.toggle("zerok-fullscreen", fullscreen);
  });
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
