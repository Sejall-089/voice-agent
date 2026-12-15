import { safeStorage } from "electron";
import type { SecretBox } from "../core/secrets.ts";

// M42 F5. The saved keys' box over Electron 45's ASYNC safeStorage (Windows DPAPI): the synchronous
// calls are deprecated, and printed a warning in the log and the smoke test. One box, for the app and
// the smoke test alike, so the smoke test checks the code the app runs.
//
// Measured before the move (a throwaway data folder, test values): the async calls write the same
// format as the old ones (`v10`), each reads the other's, and `shouldReEncrypt` was never true. So keys
// saved by an older version read as they are, and an older copy (from source, sharing the data folder)
// reads what this one saves. Should Windows ever ask for a re-encrypt, it is said once in the log; the
// key is still read, and the next save of that key writes it afresh.

export function electronSecretBox(warn: (line: string) => void): SecretBox {
  let warned = false;
  return {
    available: () => safeStorage.isAsyncEncryptionAvailable(),
    encrypt: async (plain) => (await safeStorage.encryptStringAsync(plain)).toString("base64"),
    decrypt: async (cipher) => {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(cipher, "base64"));
      if (shouldReEncrypt && !warned) {
        warned = true;
        warn("[secrets] Windows asked for a saved key to be encrypted again: it still reads; saving it again in Settings renews it");
      }
      return result;
    },
  };
}
