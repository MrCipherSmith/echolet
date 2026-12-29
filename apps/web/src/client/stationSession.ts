const STORAGE_KEY = "echolet.station.token";
const TOKEN_HEADER = "X-Echolet-Token";

let token = "";

// The launcher opens `/#ticket=…` (single use) or prints `/#token=…`. The fragment never
// leaves the browser and is removed from the address bar as soon as it has been read.
export async function establishStationSession(): Promise<void> {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  const ticket = fragment.get("ticket");
  const provided = fragment.get("token");
  if (ticket || provided) {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  token = provided ?? localStorage.getItem(STORAGE_KEY) ?? "";
  if (ticket) {
    try {
      const response = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticket }),
      });
      const body: unknown = await response.json();
      if (response.ok && body !== null && typeof body === "object" && "token" in body && typeof body.token === "string") {
        token = body.token;
      }
    } catch (error) {
      console.error("Failed to redeem the station link", error);
    }
  }
  if (token) localStorage.setItem(STORAGE_KEY, token);
}

export function stationFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set(TOKEN_HEADER, token);
  return fetch(path, { ...init, headers });
}

export function stationEventsUrl(): string {
  return `/api/events?token=${encodeURIComponent(token)}`;
}
