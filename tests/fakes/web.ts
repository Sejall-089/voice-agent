// M45b's fake browser: a CDP connection that answers with what Chrome really answered for the local test site's pages
// (tests/fixtures/web/m45/captures, made by scripts/web-capture.mjs). Written from the recons (spec.md §9 M45), not
// from the engine's code:
//
// - every answer is async, with a delay of its own;
// - the accessibility tree is one node until `Accessibility.enable` was sent (W1);
// - ANOTHER SITE'S FRAME CAN BE READ, as Chrome lets it be here (W4): leaving it out is the engine's job, and a test
//   can see it fail to;
// - a command Chrome does not have, or a frame it does not know, is refused; and every failure is the CdpError a real
//   connection throws.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CdpError, type CdpErrorKind, type CdpTransport } from "../../src/core/web/types.ts";
import type { RawPage } from "../../src/core/web/page.ts";

const CAPTURES = join(import.meta.dirname, "..", "fixtures", "web", "m45", "captures");

export type CaptureName =
  | "search" | "form" | "fields" | "links" | "widgets" | "frames" | "overlay" | "checkout" | "redirect" | "dialogs"
  | "odd" | "more" | "acts" | "long" | "long-scrolled";

// A fresh copy each time, so a test may change it.
export function capture(name: CaptureName): RawPage {
  return JSON.parse(readFileSync(join(CAPTURES, `${name}.json`), "utf8")) as RawPage;
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

type FrameNode = { frame: { id: string; loaderId: string; url: string }; childFrames?: FrameNode[] };

export class FakeCdp implements CdpTransport {
  readonly sent: { method: string; params: Readonly<Record<string, unknown>> }[] = [];
  // The next answer to this command fails this way.
  readonly failing = new Map<string, CdpErrorKind>();
  // How many more times the trees read as one node (a page still building them).
  slowTrees = 0;
  // The page goes to another document after each of this many frame-tree reads.
  navigations = 0;
  private enabled = false;
  private closed = false;

  constructor(public page: RawPage) {}

  methods(): string[] {
    return this.sent.map(({ method }) => method);
  }

  async send(method: string, params: Readonly<Record<string, unknown>> = {}): Promise<unknown> {
    this.sent.push({ method, params });
    await delay(1);
    if (this.closed) throw new CdpError("closed", method);
    const failure = this.failing.get(method);
    if (failure !== undefined) {
      this.failing.delete(method);
      throw new CdpError(failure, method);
    }
    switch (method) {
      case "Accessibility.enable":
        this.enabled = true;
        return {};
      case "Page.getFrameTree": {
        const answer = structuredClone({ frameTree: this.page.frameTree });
        if (this.navigations > 0) {
          this.navigations -= 1;
          const { frame } = this.page.frameTree as FrameNode;
          frame.loaderId = `${frame.loaderId}-next`;
        }
        return answer;
      }
      case "Accessibility.getFullAXTree": {
        const nodes = this.page.ax[String(params["frameId"])];
        if (!Array.isArray(nodes)) throw new CdpError("rejected", method);
        if (!this.enabled) return { nodes: nodes.slice(0, 1) };
        if (this.slowTrees > 0) {
          this.slowTrees -= 1;
          return { nodes: nodes.slice(0, 1) };
        }
        return { nodes: structuredClone(nodes) };
      }
      case "DOMSnapshot.captureSnapshot":
        return structuredClone(this.page.snapshot);
      case "Page.getLayoutMetrics":
        return structuredClone(this.page.metrics);
      default:
        throw new CdpError("rejected", method);
    }
  }

  on(): () => void {
    return () => undefined;
  }

  close(): void {
    this.closed = true;
  }
}
