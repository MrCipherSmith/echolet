import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";

export const STATION_TOKEN_ENV = "ECHOLET_STATION_TOKEN";
export const STATION_TOKEN_HEADER = "x-echolet-token";
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
const TICKET_TTL_MS = 60_000;

const digest = (value: string) => createHash("sha256").update(value).digest();

// Loopback is shared by every account and sandbox on the machine, so the Host and
// Origin checks alone do not identify the operator. The token does: it is handed to
// this process through its environment and kept by the launcher in a 0600 file.
export class StationAuth {
  private readonly expected: Buffer;
  private readonly tickets = new Map<string, number>();

  constructor(readonly token: string, private readonly now: () => number = Date.now) {
    if (!TOKEN_PATTERN.test(token)) throw new Error(`${STATION_TOKEN_ENV} must be 32-128 base64url characters`);
    this.expected = digest(token);
  }

  // The variable is removed so that the CLI children never inherit the token.
  static fromEnvironment(environment: NodeJS.ProcessEnv): { auth: StationAuth; generated: boolean } {
    const provided = environment[STATION_TOKEN_ENV];
    delete environment[STATION_TOKEN_ENV];
    return { auth: new StationAuth(provided || randomBytes(32).toString("base64url")), generated: !provided };
  }

  // EventSource cannot set headers, so the event stream alone may carry the token in its query.
  authorize(headers: IncomingHttpHeaders, url: URL): boolean {
    const header = headers[STATION_TOKEN_HEADER];
    const candidate = typeof header === "string"
      ? header
      : url.pathname === "/api/events" ? url.searchParams.get("token") : null;
    return candidate !== null && timingSafeEqual(digest(candidate), this.expected);
  }

  // Opening a browser puts the URL in argv, which other accounts can read. A ticket is
  // useless once the browser has redeemed it; the token itself never reaches argv.
  issueTicket(): string {
    const now = this.now();
    for (const [ticket, expiresAt] of this.tickets) if (expiresAt <= now) this.tickets.delete(ticket);
    const ticket = randomBytes(32).toString("base64url");
    this.tickets.set(ticket, now + TICKET_TTL_MS);
    return ticket;
  }

  redeemTicket(ticket: unknown): string | null {
    if (typeof ticket !== "string") return null;
    const expiresAt = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    return expiresAt !== undefined && expiresAt > this.now() ? this.token : null;
  }
}
