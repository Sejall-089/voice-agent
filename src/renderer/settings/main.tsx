import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Settings } from "./Settings.tsx";
import "../theme.css";
import "./settings.css";

const container = document.getElementById("root");
if (!container) {
  throw new Error("root element not found");
}

createRoot(container).render(
  <StrictMode>
    <Settings />
  </StrictMode>,
);
