import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { VoiceAgent } from "./VoiceAgent.tsx";
import "../theme.css";
import "./settings.css";

const container = document.getElementById("root");
if (!container) {
  throw new Error("root element not found");
}

createRoot(container).render(
  <StrictMode>
    <VoiceAgent />
  </StrictMode>,
);
