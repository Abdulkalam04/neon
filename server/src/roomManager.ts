import { randomInt } from "node:crypto";
import type { Difficulty } from "../../src/game/core/types";
import { ROOM_CODE_CHARS, ROOM_CODE_LENGTH } from "../../shared/protocol";
import { Room } from "./room";

const EMPTY_ROOM_TIMEOUT_MS = 30_000;
/** Safety valve so a flood of "create" messages can't exhaust the server. */
export const MAX_ROOMS = 200;

/**
 * Private rooms only. There is no public matchmaking: rooms are created on
 * request (with a fresh unique code) and joined by that code.
 */
export class RoomManager {
  private rooms: Map<string, Room> = new Map();
  private cleanupInterval: NodeJS.Timeout | null = null;

  constructor(private readonly emptyRoomTimeoutMs = EMPTY_ROOM_TIMEOUT_MS) {
    this.cleanupInterval = setInterval(() => {
      this.cleanupEmptyRooms();
    }, 5000);
  }

  /** Creates a new room with a unique code, or null when the server is at capacity. */
  public createRoom(difficulty: Difficulty): Room | null {
    if (this.rooms.size >= MAX_ROOMS) {
      this.cleanupEmptyRooms();
      if (this.rooms.size >= MAX_ROOMS) return null;
    }
    let code = this.generateRoomCode();
    for (let tries = 0; this.rooms.has(code) && tries < 50; tries++) code = this.generateRoomCode();
    if (this.rooms.has(code)) return null;
    const room = new Room(code, difficulty);
    this.rooms.set(code, room);
    return room;
  }

  public getRoom(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  public getAllRooms(): Room[] {
    return Array.from(this.rooms.values());
  }

  public getTotalPlayers(): number {
    let count = 0;
    for (const r of this.rooms.values()) count += r.clientCount;
    return count;
  }

  public getRoomCount(): number {
    return this.rooms.size;
  }

  public getAverageTickMs(): number {
    if (this.rooms.size === 0) return 0;
    let total = 0;
    for (const room of this.rooms.values()) total += room.lastTickMs;
    return total / this.rooms.size;
  }

  public getMaxTickMs(): number {
    let max = 0;
    for (const room of this.rooms.values()) max = Math.max(max, room.lastTickMs);
    return max;
  }

  public cleanupEmptyRooms(): void {
    const now = Date.now();
    for (const [id, room] of this.rooms.entries()) {
      if (
        room.clientCount === 0 &&
        room.emptySince !== null &&
        now - room.emptySince >= this.emptyRoomTimeoutMs
      ) {
        room.destroy();
        this.rooms.delete(id);
      }
    }
  }

  public generateRoomCode(): string {
    let code = "";
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
      code += ROOM_CODE_CHARS.charAt(randomInt(ROOM_CODE_CHARS.length));
    }
    return code;
  }

  public destroy(code = 1001, reason = "Server shutting down"): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
    for (const room of this.rooms.values()) room.destroy(code, reason);
    this.rooms.clear();
  }
}
