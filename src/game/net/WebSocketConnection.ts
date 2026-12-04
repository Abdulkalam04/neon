import {
  parseServerMessage,
  ROOM_ERROR_TEXT,
  type ClientMessage,
  type RoomErrorCode,
} from "../../../shared/protocol";
import { addAppStateListener, addNetworkStatusListener } from "@/lib/platform";
import { devRoomServerUrl, reconnectDelay, validateServerUrl } from "@/lib/serverConfig";
import { applyOrbDelta, createOrbStore } from "./orbSync";
import { decodeBody } from "./bodyCodec";
import type {
  ConnectionStatus,
  GameConnection,
  NetSnapshot,
  RoomDetails,
  RoomTarget,
  SnakeSkin,
  WireSnapshot,
} from "./types";

export type RoomConnectionErrorCode = RoomErrorCode | "UNREACHABLE" | "CLOSED";

/** A connection failure with a code the UI can turn into a friendly message. */
export class RoomConnectionError extends Error {
  constructor(
    public readonly code: RoomConnectionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "RoomConnectionError";
  }
}

/** Rebuilds a full snapshot (all known orbs) from a wire snapshot with an orb delta. */
export function wireToSnapshot(
  store: ReturnType<typeof createOrbStore>,
  wire: WireSnapshot,
): NetSnapshot {
  const orbs = applyOrbDelta(store, wire.orbAdd, wire.orbRemove, wire.orbReset === true);
  return {
    tick: wire.tick,
    worldRadius: wire.worldRadius,
    youId: wire.youId,
    snakes: wire.snakes.map(({ b, n, ...snake }) => ({ ...snake, body: decodeBody(b, n) })),
    orbs,
    events: wire.events,
    leaderboard: wire.leaderboard,
  };
}

export class WebSocketConnection implements GameConnection {
  private readonly url: string;
  private roomInfo: RoomDetails | null = null;
  private ws: WebSocket | null = null;
  private readonly orbStore = createOrbStore();
  private status: ConnectionStatus = "disconnected";
  private ping = 0;
  private stateCbs: ((s: NetSnapshot) => void)[] = [];
  private statusCbs: ((s: ConnectionStatus, pingMs: number) => void)[] = [];
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private readonly maxReconnectAttempts = 5;
  private manualDisconnect = false;
  private disposed = false;
  private backgrounded = false;
  private networkAvailable = true;
  private hasConnected = false;
  private removeNetworkListener: () => void = () => undefined;
  private removeAppStateListener: () => void = () => undefined;

  private joinParams: { name: string; skin: SnakeSkin; target: RoomTarget } | null = null;
  /** Set when the server refused us (e.g. the room closed while reconnecting). */
  public lastError: RoomConnectionError | null = null;

  constructor(customUrl?: string) {
    const envUrl =
      typeof import.meta !== "undefined" && import.meta.env
        ? (import.meta.env["VITE_WS_URL"] as string | undefined)
        : undefined;
    const url = customUrl || (typeof envUrl === "string" && envUrl ? envUrl : devRoomServerUrl());
    this.url = validateServerUrl(url);
  }

  public get currentStatus(): ConnectionStatus {
    return this.status;
  }

  public get currentPing(): number {
    return this.ping;
  }

  public get room(): RoomDetails | null {
    return this.roomInfo;
  }

  async connect(name: string, skin: SnakeSkin, target: RoomTarget): Promise<RoomDetails> {
    this.joinParams = { name, skin, target };
    this.roomInfo = null;
    this.lastError = null;
    this.manualDisconnect = false;
    this.disposed = false;
    this.reconnectAttempts = 0;
    this.networkAvailable = typeof navigator === "undefined" || navigator.onLine;
    this.installLifecycleListeners();
    this.setStatus("connecting");

    await new Promise<void>((resolve, reject) => {
      this.openSocket(true, resolve, reject);
    });
    return this.roomInfo!;
  }

  sendInput(angle: number | null, boost: boolean): void {
    if (this.status !== "connected" || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    const msg: ClientMessage = { t: "input", angle, boost };
    this.send(msg);
  }

  onState(cb: (snapshot: NetSnapshot) => void): void {
    this.stateCbs.push(cb);
  }

  onStatus(cb: (status: ConnectionStatus, pingMs: number) => void): void {
    this.statusCbs.push(cb);
    cb(this.status, this.ping);
  }

  disconnect(): void {
    this.manualDisconnect = true;
    this.disposed = true;
    this.stopPing();
    this.clearReconnectTimer();
    this.removeNetworkListener();
    this.removeAppStateListener();
    this.removeNetworkListener = () => undefined;
    this.removeAppStateListener = () => undefined;
    if (this.ws) {
      this.ws.onclose = null;
      try {
        this.ws.close();
      } catch {
        // A socket may already have closed while its close event is pending.
      }
      this.ws = null;
    }
    this.setStatus("disconnected");
    this.stateCbs = [];
    this.statusCbs = [];
    this.joinParams = null;
    this.hasConnected = false;
  }

  private installLifecycleListeners(): void {
    if (typeof window !== "undefined") {
      const onVisibilityChange = () => this.setAppActive(!document.hidden);
      document.addEventListener("visibilitychange", onVisibilityChange);
      this.removeAppStateListener = () => {
        document.removeEventListener("visibilitychange", onVisibilityChange);
        this.removeNativeAppListener();
      };
      void addAppStateListener((active) => this.setAppActive(active))
        .then((remove) => {
          if (this.disposed) void remove();
          else this.removeNativeAppListener = remove;
        })
        .catch(console.error);
    }

    void addNetworkStatusListener((connected) => this.setNetworkAvailable(connected))
      .then((remove) => {
        if (this.disposed) remove();
        else this.removeNetworkListener = remove;
      })
      .catch(console.error);
  }

  private removeNativeAppListener: () => void | Promise<void> = () => undefined;

  private setAppActive(active: boolean): void {
    if (this.manualDisconnect || this.backgrounded === !active) return;
    this.backgrounded = !active;
    if (!active) {
      this.clearReconnectTimer();
      this.stopPing();
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.close(1000, "App backgrounded");
      }
      if (this.hasConnected) this.setStatus("disconnected");
      return;
    }

    if (this.hasConnected && this.networkAvailable) this.reconnectImmediately();
  }

  private setNetworkAvailable(connected: boolean): void {
    this.networkAvailable = connected;
    if (!connected) {
      this.clearReconnectTimer();
      this.stopPing();
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.close(1000, "Network unavailable");
      }
      this.setStatus("disconnected");
      return;
    }

    if (this.hasConnected && !this.backgrounded) this.reconnectImmediately();
  }

  private openSocket(
    initial: boolean,
    resolve?: () => void,
    reject?: (error: Error) => void,
  ): void {
    const SocketConstructor =
      typeof WebSocket !== "undefined"
        ? WebSocket
        : (globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket;
    if (!SocketConstructor) {
      const error = new Error("WebSocket is not supported in this environment");
      this.setStatus("disconnected");
      reject?.(error);
      return;
    }

    let resolved = false;
    try {
      this.ws = new SocketConstructor(this.url);
    } catch (error) {
      this.setStatus("disconnected");
      reject?.(error instanceof Error ? error : new Error(String(error)));
      if (!initial) this.handleDrop();
      return;
    }

    const socket = this.ws;
    socket.onopen = () => {
      if (this.manualDisconnect || this.backgrounded || !this.networkAvailable) {
        socket.close();
        return;
      }
      this.setStatus("connected");
      if (this.joinParams) {
        const { name, skin, target } = this.joinParams;
        // After the first welcome we always rejoin the same room by its code
        // (reconnects must never create a second room).
        const code = this.roomInfo?.code ?? ("join" in target ? target.join : null);
        const msg: ClientMessage = code
          ? { t: "join", name: name || "Player", skin, room: code }
          : {
              t: "create",
              name: name || "Player",
              skin,
              difficulty: "create" in target ? target.create : "normal",
            };
        this.send(msg);
      }
      this.startPing();
    };

    socket.onmessage = (event: MessageEvent) => {
      let parsed: unknown;
      try {
        const raw = typeof event.data === "string" ? event.data : event.data.toString();
        parsed = JSON.parse(raw);
      } catch {
        return;
      }
      const msg = parseServerMessage(parsed);
      if (!msg) return;

      if (msg.t === "welcome") {
        this.orbStore.byId.clear();
        this.roomInfo = msg.room;
        this.hasConnected = true;
        this.reconnectAttempts = 0;
        if (!resolved) {
          resolved = true;
          resolve?.();
        }
      } else if (msg.t === "state") {
        if (msg.room) this.roomInfo = msg.room;
        this.hasConnected = true;
        this.reconnectAttempts = 0;
        if (!resolved) {
          resolved = true;
          resolve?.();
        }
        const snapshot = wireToSnapshot(this.orbStore, msg);
        this.stateCbs.forEach((cb) => cb(snapshot));
      } else if (msg.t === "pong") {
        this.ping = Math.max(1, Math.round(performance.now() - msg.ts));
        this.statusCbs.forEach((cb) => cb(this.status, this.ping));
      } else if (msg.t === "error") {
        const code = msg.code in ROOM_ERROR_TEXT ? msg.code : "BAD_REQUEST";
        const error = new RoomConnectionError(code, ROOM_ERROR_TEXT[code]);
        this.lastError = error;
        if (!resolved) {
          resolved = true;
          reject?.(error);
        }
        // A refused (re)join will never succeed by retrying: stop here.
        this.manualDisconnect = true;
        this.stopPing();
        this.clearReconnectTimer();
        socket.close();
        this.setStatus("disconnected");
      }
    };

    socket.onclose = () => {
      if (this.ws === socket) this.ws = null;
      this.stopPing();
      if (this.manualDisconnect) return;
      if (initial && !resolved) {
        resolved = true;
        this.setStatus("disconnected");
        reject?.(
          new RoomConnectionError(
            "UNREACHABLE",
            "Couldn't reach the room server. Check your connection and try again.",
          ),
        );
      } else if (this.backgrounded || !this.networkAvailable) {
        this.setStatus("disconnected");
      } else if (this.hasConnected) {
        this.handleDrop();
      }
    };

    socket.onerror = () => {
      // The close event handles retries and reports initial connection failures.
    };
  }

  private handleDrop(): void {
    if (this.manualDisconnect || this.backgrounded || !this.networkAvailable) {
      this.setStatus("disconnected");
      return;
    }
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.setStatus("disconnected");
      return;
    }

    this.reconnectAttempts++;
    this.setStatus("reconnecting");
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(
      () => this.openSocket(false),
      reconnectDelay(this.reconnectAttempts),
    );
  }

  private reconnectImmediately(): void {
    if (
      this.manualDisconnect ||
      !this.hasConnected ||
      this.backgrounded ||
      !this.networkAvailable
    ) {
      return;
    }
    this.clearReconnectTimer();
    if (this.ws && this.ws.readyState !== WebSocket.CLOSED) return;
    this.setStatus("reconnecting");
    this.openSocket(false);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private setStatus(status: ConnectionStatus): void {
    this.status = status;
    this.statusCbs.forEach((cb) => cb(status, this.ping));
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        const ping: ClientMessage = { t: "ping", ts: performance.now() };
        this.send(ping);
      }
    }, 2000);
  }

  private stopPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private send(message: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    }
  }
}
