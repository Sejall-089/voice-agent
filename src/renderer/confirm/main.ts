import "../theme.css";
import { bindConfirmKeys, measureConfirm, renderConfirm } from "./render.ts";

// M39e. The confirm window's page. It draws the one question main sends, says how tall it is, and
// sends back the button pressed, with the nonce it was given. It holds no other state: the window
// is new for every question and gone after it (ConfirmWindow).
const root = document.getElementById("confirm");
if (!root) {
  throw new Error("confirm element not found");
}

let drawn = false;

window.confirmDialog.onRequest((request) => {
  // One question per window. A second request is not drawn over the first.
  if (drawn) return;
  drawn = true;
  const answer = renderConfirm(root, request.view, {
    onAnswer: (approved) => window.confirmDialog.answer(request.nonce, approved),
  });
  bindConfirmKeys(document, answer);
  // Measured once the bundled font has loaded (B7b: it is wider than the fallback), and after a
  // frame, so the height main sizes the window to is the drawn one.
  void document.fonts.ready.then(() => {
    requestAnimationFrame(() => window.confirmDialog.ready(request.nonce, measureConfirm(root)));
  });
});
