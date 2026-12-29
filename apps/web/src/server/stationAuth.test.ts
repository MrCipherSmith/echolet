import { describe, expect, it } from "vitest";
import { StationAuth, STATION_TOKEN_ENV, STATION_TOKEN_HEADER } from "./stationAuth";

const TOKEN = "t".repeat(43);
const url = (path: string) => new URL(path, "http://127.0.0.1:3001");

describe("station token", () => {
  it("authorizes only the exact token in the header", () => {
    const auth = new StationAuth(TOKEN);
    expect(auth.authorize({ [STATION_TOKEN_HEADER]: TOKEN }, url("/api/history"))).toBe(true);
    expect(auth.authorize({ [STATION_TOKEN_HEADER]: `${TOKEN}x` }, url("/api/history"))).toBe(false);
    expect(auth.authorize({}, url("/api/history"))).toBe(false);
  });

  it("accepts a query token for the event stream only", () => {
    const auth = new StationAuth(TOKEN);
    expect(auth.authorize({}, url(`/api/events?token=${TOKEN}`))).toBe(true);
    expect(auth.authorize({}, url(`/api/history?token=${TOKEN}`))).toBe(false);
  });

  it("redeems a ticket once and only before it expires", () => {
    let now = 1_000;
    const auth = new StationAuth(TOKEN, () => now);
    const used = auth.issueTicket();
    expect(auth.redeemTicket(used)).toBe(TOKEN);
    expect(auth.redeemTicket(used)).toBeNull();
    const stale = auth.issueTicket();
    now += 60_000;
    expect(auth.redeemTicket(stale)).toBeNull();
    expect(auth.redeemTicket(undefined)).toBeNull();
  });

  it("takes the token out of the environment the CLI children inherit", () => {
    const environment = { [STATION_TOKEN_ENV]: TOKEN };
    expect(StationAuth.fromEnvironment(environment)).toMatchObject({ generated: false, auth: { token: TOKEN } });
    expect(environment).toEqual({});
    expect(StationAuth.fromEnvironment({}).generated).toBe(true);
  });
});
