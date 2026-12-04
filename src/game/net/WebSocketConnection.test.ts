import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SKIN } from "../render/drawSnake";
import { createServer, type ServerInstance } from "../../../server/src/server";
import { WebSocketConnection } from "./WebSocketConnection";

describe("WebSocketConnection", () => {
  let serverInstance: ServerInstance;

  beforeEach(async () => {
    serverInstance = await createServer({
      port: 0,
      allowedOrigins: "http://localhost,http://localhost:3000",
      allowNoOrigin: true,
    });
  });

  afterEach(async () => {
    if (serverInstance) {
      await serverInstance.close();
    }
  });

  it("connects to server, receives state, and measures ping", async () => {
    const conn = new WebSocketConnection(`ws://127.0.0.1:${serverInstance.port}`);

    let receivedState = false;
    conn.onState((snap) => {
      if (snap && snap.youId > 0) {
        receivedState = true;
      }
    });

    const room = await conn.connect("Tester", DEFAULT_SKIN, { create: "easy" });
    expect(room.code).toMatch(/^[A-Z2-9]{5}$/);
    expect(room.difficulty).toBe("easy");
    expect(conn.currentStatus).toBe("connected");
    const connectedPlayer = serverInstance.roomManager
      .getAllRooms()
      .flatMap((room) => Array.from(room.clients.values()))
      .find((client) => client.snakeId > 0);
    expect(connectedPlayer?.skin).toEqual({ ...DEFAULT_SKIN, shading: "flat" });

    // Wait for state callback
    const startWait = Date.now();
    while (!receivedState && Date.now() - startWait < 3000) {
      await new Promise((r) => setTimeout(r, 50));
    }

    expect(receivedState).toBe(true);

    conn.sendInput(1.5, true);
    conn.disconnect();
    expect(conn.currentStatus).toBe("disconnected");
  });

  it("transitions to reconnecting when socket is dropped and rejoins the same room", async () => {
    const conn = new WebSocketConnection(`ws://127.0.0.1:${serverInstance.port}`);
    const room = await conn.connect("Tester", DEFAULT_SKIN, { create: "normal" });
    expect(conn.currentStatus).toBe("connected");

    let sawReconnecting = false;
    conn.onStatus((status) => {
      if (status === "reconnecting") {
        sawReconnecting = true;
      }
    });

    // Close server's client connection from server side
    serverInstance.wss.clients.forEach((ws: { close: () => void }) => ws.close());

    const startWait = Date.now();
    while (!sawReconnecting && Date.now() - startWait < 3000) {
      await new Promise((r) => setTimeout(r, 50));
    }

    expect(sawReconnecting).toBe(true);
    const back = Date.now();
    while (conn.currentStatus !== "connected" && Date.now() - back < 5000) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(conn.currentStatus).toBe("connected");
    // Reconnect joined the existing room by code; it did not create a second one.
    expect(conn.room?.code).toBe(room.code);
    expect(serverInstance.roomManager.getRoomCount()).toBe(1);
    conn.disconnect();
    expect(conn.currentStatus).toBe("disconnected");
  });

  it("rejects with a typed, friendly error for an unknown room", async () => {
    const conn = new WebSocketConnection(`ws://127.0.0.1:${serverInstance.port}`);
    await expect(conn.connect("Tester", DEFAULT_SKIN, { join: "ZZZZZ" })).rejects.toMatchObject({
      name: "RoomConnectionError",
      code: "ROOM_NOT_FOUND",
    });
    expect(conn.currentStatus).toBe("disconnected");
  });

  it("reports an unreachable server as UNREACHABLE", async () => {
    const port = serverInstance.port;
    await serverInstance.close();
    const conn = new WebSocketConnection(`ws://127.0.0.1:${port}`);
    await expect(conn.connect("Tester", DEFAULT_SKIN, { create: "easy" })).rejects.toMatchObject({
      code: "UNREACHABLE",
    });
    conn.disconnect();
  });
});
