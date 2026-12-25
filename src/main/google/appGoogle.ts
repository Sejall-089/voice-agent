// The app's own Google sign-in (M47 part 2, E). Its ID and secret are put in when GitHub builds the installer
// (electron.vite.config.ts, from the repository's secrets) and are never in the repository. Google does not treat a desktop
// app's secret as hidden, and anyone can dig it out of an installer: SECURITY.md.
declare const __GOOGLE_CLIENT_ID__: string | undefined;
declare const __GOOGLE_CLIENT_SECRET__: string | undefined;

const given = (value: string | undefined): string => value?.trim() ?? "";

// Null in a build without them: then only a person's own Google setup can sign in.
export function appGoogle(): { id: string; secret: string } | null {
  const id = given(typeof __GOOGLE_CLIENT_ID__ === "undefined" ? undefined : __GOOGLE_CLIENT_ID__);
  const secret = given(typeof __GOOGLE_CLIENT_SECRET__ === "undefined" ? undefined : __GOOGLE_CLIENT_SECRET__);
  return id === "" || secret === "" ? null : { id, secret };
}

const PAUSE_FILE = "https://raw.githubusercontent.com/Sejall-089/voice-agent/master/google-sign-in.json";
const PAUSE_MS = 5_000;

// Read before a new sign-in with the app's own setup. Only a plain "off" pauses: a file that can't be read stops nobody.
export async function signInsPaused(fetchFn: typeof globalThis.fetch = globalThis.fetch): Promise<boolean> {
  try {
    const response = await fetchFn(PAUSE_FILE, { signal: AbortSignal.timeout(PAUSE_MS) });
    if (!response.ok) return false;
    const read: unknown = await response.json();
    return typeof read === "object" && read !== null && (read as { newSignIns?: unknown }).newSignIns === "off";
  } catch {
    return false;
  }
}
