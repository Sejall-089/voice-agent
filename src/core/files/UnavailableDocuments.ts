import type { DocumentRead, DocumentReader } from "../types.ts";

// The default `DocumentReader` (M43c): the counterpart of `UnavailableElements` and the rest. A planner built
// without one reads no file. In the running app `readFile` is offered only with Pointing on, and main always
// hands the planner the real reader, so this is the second line of defence, not the first.
export class UnavailableDocuments implements DocumentReader {
  read(): Promise<DocumentRead> {
    return Promise.reject(new Error("Reading files isn't available in this build."));
  }
}
