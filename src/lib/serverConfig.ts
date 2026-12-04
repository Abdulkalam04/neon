/** The one room server this build talks to (or a player-supplied custom one). */
export interface ServerConfig {
  wsUrl: string;
  httpUrl: string;
  healthUrl: string;
  infoUrl: string;
  custom: boolean;
}

interface ServerUrlOptions {
  production?: boolean;
}

const env = import.meta.env;

function isLocalHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

export function validateServerUrl(value: string, options: ServerUrlOptions = {}): string {
  const url = new URL(value.trim());
  const production = options.production ?? env.PROD;
  const local = isLocalHost(url.hostname);

  if (url.username || url.password || url.search || url.hash) {
    throw new Error("Server URL must not include credentials, a query, or a fragment.");
  }
  if (url.protocol !== "wss:" && !(url.protocol === "ws:" && (!production || local))) {
    throw new Error(
      "Use a secure wss:// server URL. ws:// is allowed only for localhost or development.",
    );
  }
  if (url.pathname !== "/" && url.pathname !== "") {
    throw new Error("Server URL must not include a path.");
  }

  return url.origin;
}

function getHttpUrl(wsUrl: string, configuredHttpUrl?: string): string {
  if (configuredHttpUrl?.trim()) {
    const url = new URL(configuredHttpUrl.trim());
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalHost(url.hostname))) {
      throw new Error("Use an https:// health-check URL, except for localhost development.");
    }
    return url.origin;
  }

  const url = new URL(wsUrl);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  return url.origin;
}

/** `npm run server:dev` listens on port 3000 (Vite's dev server already uses 8080). */
export const DEV_ROOM_SERVER_PORT = 3000;
/**
 * Development fallback: the room server on the same host that served the page,
 * so a phone opening http://<laptop-ip>:8080 talks to ws://<laptop-ip>:3000.
 */
export function devRoomServerUrl(): string {
  const host =
    typeof window !== "undefined" && window.location?.hostname
      ? window.location.hostname
      : "localhost";
  const safeHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  const port = Number(env["VITE_ROOM_SERVER_PORT"]) || DEV_ROOM_SERVER_PORT;
  return `ws://${safeHost}:${port}`;
}

/**
 * Resolves the room server: a custom URL if the player set one, otherwise
 * VITE_WS_URL, otherwise the local dev server in development builds.
 * There are no public server lists or regions.
 */
export function getRoomServer(customUrl?: string): ServerConfig {
  if (customUrl?.trim()) {
    const wsUrl = validateServerUrl(customUrl);
    return { wsUrl, ...makeHttpEndpoints(getHttpUrl(wsUrl)), custom: true };
  }
  const configuredUrl = env["VITE_WS_URL"]?.trim();
  const defaultUrl = configuredUrl || (env.PROD ? "" : devRoomServerUrl());
  if (!defaultUrl) {
    throw new Error(
      "No room server is configured for this build. Set VITE_WS_URL, or enter a server address under Advanced.",
    );
  }
  const wsUrl = validateServerUrl(defaultUrl);
  return { wsUrl, ...makeHttpEndpoints(getHttpUrl(wsUrl, env["VITE_HTTP_URL"])), custom: false };
}

function makeHttpEndpoints(httpUrl: string) {
  return {
    httpUrl,
    healthUrl: `${httpUrl}/health`,
    infoUrl: `${httpUrl}/info`,
  };
}

export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const boundedAttempt = Math.max(1, Math.floor(attempt));
  const exponential = Math.min(16_000, 1000 * 2 ** (boundedAttempt - 1));
  return Math.min(16_000, Math.round(exponential * (0.8 + random() * 0.4)));
}

export async function waitForServer(
  server: ServerConfig,
  onRetry: (elapsedMs: number) => void,
  timeoutMs = 60_000,
  signal?: AbortSignal,
): Promise<void> {
  const startedAt = Date.now();
  const retryIntervalMs = 3000;

  while (Date.now() - startedAt < timeoutMs) {
    if (signal?.aborted) throw new DOMException("Server wait cancelled", "AbortError");
    const attemptStartedAt = Date.now();
    const remaining = timeoutMs - (attemptStartedAt - startedAt);
    const controller = new AbortController();
    const abortRequest = () => controller.abort();
    signal?.addEventListener("abort", abortRequest, { once: true });
    const timeout = setTimeout(() => controller.abort(), Math.min(2500, remaining));
    try {
      const response = await fetch(server.healthUrl, {
        signal: controller.signal,
        mode: "no-cors",
      });
      if (response.ok || response.type === "opaque") return;
    } catch {
      // Network failures are expected while a free-tier service is waking.
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abortRequest);
    }
    if (signal?.aborted) throw new DOMException("Server wait cancelled", "AbortError");

    onRetry(Date.now() - startedAt);
    const elapsed = Date.now() - attemptStartedAt;
    const delay = Math.min(retryIntervalMs - elapsed, timeoutMs - (Date.now() - startedAt));
    if (delay > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        }, delay);
        const onAbort = () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          reject(new DOMException("Server wait cancelled", "AbortError"));
        };
        if (signal?.aborted) onAbort();
        else signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
  }

  if (signal?.aborted) throw new DOMException("Server wait cancelled", "AbortError");
  throw new Error("The server did not wake within 60 seconds.");
}
