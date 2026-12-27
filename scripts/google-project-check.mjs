// Is the Google ID and secret this build is given a real pair? (M47 part 2, H). `npm run release` runs it first.
//
//   node scripts/google-project-check.mjs
//
// It hands Google's token address a made-up sign-in code. Google looks at who is asking before it looks at the code, so a real
// pair is told the CODE is wrong ("invalid_grant") and a wrong one is told it is the CLIENT ("invalid_client", seen 2026-12-27).
// Nobody signs in, nothing is spent, and it doesn't count towards the 100. It can't see whether the Calendar and Gmail APIs are
// on, nor whether the project is "In production": only a real sign-in shows those (checklist box 5.1).
// The values are never printed.
import { pathToFileURL } from "node:url";

// Null when the pair is good, else what to say.
export function judge(id, answer) {
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) return "VOICE_AGENT_GOOGLE_CLIENT_ID isn't a Google client ID (it ends with .apps.googleusercontent.com). Were the two swapped?";
  if (answer?.error === "invalid_grant") return null;
  if (answer?.error === "invalid_client" || answer?.error === "unauthorized_client") return "Google doesn't know this ID and secret as a pair. Copy both again from the same client.";
  return "Google gave no clear answer about the ID and secret. Run it again.";
}

async function ask(id, secret) {
  try {
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({ client_id: id, client_secret: secret, code: "none", grant_type: "authorization_code", redirect_uri: "http://127.0.0.1:1/" }),
      signal: AbortSignal.timeout(20_000),
    });
    return await response.json();
  } catch {
    return null;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const id = (process.env.VOICE_AGENT_GOOGLE_CLIENT_ID ?? "").trim();
  const secret = (process.env.VOICE_AGENT_GOOGLE_CLIENT_SECRET ?? "").trim();
  if (id === "" && secret === "") {
    console.log("No Google project was given: this build will have no Google sign-in of its own.");
  } else {
    const wrong = secret === "" ? "VOICE_AGENT_GOOGLE_CLIENT_SECRET is missing." : judge(id, await ask(id, secret));
    console.log(wrong ?? "Google knows the ID and secret as a pair.");
    process.exitCode = wrong === null ? 0 : 1;
  }
}
