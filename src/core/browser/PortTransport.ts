// M45c: the agent's Chrome over its debugging port, as the page engine sees it (core/web/types.ts `CdpTransport`). A thin
// skin over CdpSession, the connection Gmail and Notion use: what it adds is that every failure comes out as a CdpError,
// which names the command and the kind and never the browser's own words (those can quote a page).
import { browserSocketUrl, CdpConnectionError, CdpSession, type PageTarget } from "./CdpClient.ts";
import { CdpError, type CdpTransport } from "../web/types.ts";

export class PortTransport implements CdpTransport {
  constructor(private readonly session: Pick<CdpSession, "request" | "on" | "close">) {}

  static async toTab(target: PageTarget, timeoutMs?: number): Promise<PortTransport> {
    return new PortTransport(await CdpSession.connect(target, timeoutMs));
  }

  // The browser itself, for what is not one tab's (core/web/downloads.ts).
  static async toBrowser(baseUrl: string, timeoutMs?: number): Promise<PortTransport> {
    return new PortTransport(await CdpSession.open(await browserSocketUrl(baseUrl, timeoutMs), "Chrome", timeoutMs));
  }

  async send(method: string, params: Readonly<Record<string, unknown>> = {}, session?: string): Promise<unknown> {
    try {
      return await this.session.request(method, params, session);
    } catch (error) {
      // Anything without a kind came from the socket itself.
      throw new CdpError(error instanceof CdpConnectionError ? error.kind : "closed", method);
    }
  }

  on(event: string, listener: (params: unknown, session?: string) => void): () => void {
    return this.session.on(event, listener);
  }

  close(): void {
    this.session.close();
  }
}
