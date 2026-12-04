import type { Difficulty, GameEvent, Orb } from "../src/game/core/types";
import type {
  LeaderboardEntry,
  NetSnapshot,
  NetSnake,
  SnakeSkin,
  WireSnake,
  WireSnapshot,
} from "../src/game/net/types";

/**
 * Room protocol. There is no public matchmaking: a client either creates a
 * room (and gets a 5-character code back) or joins an existing room by code.
 * Every room is kept full of AI snakes by the server.
 */
export const ROOM_CODE_LENGTH = 5;
/** Unambiguous characters only (no 0/O, 1/I). */
export const ROOM_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const DIFFICULTIES: readonly Difficulty[] = ["easy", "normal", "hard"];

export type ClientMessage =
  | { t: "create"; name: string; skin: SnakeSkin; difficulty: Difficulty }
  | { t: "join"; name: string; skin: SnakeSkin; room: string }
  | { t: "input"; angle: number | null; boost: boolean }
  | { t: "ping"; ts: number };

export type RoomErrorCode =
  "ROOM_NOT_FOUND" | "ROOM_FULL" | "INVALID_CODE" | "BAD_REQUEST" | "SERVER_FULL";

export interface RoomInfo {
  code: string;
  difficulty: Difficulty;
  humans: number;
  maxPlayers: number;
  bots: number;
  /** Snake id of the current host (the creator, or the next human after they leave). */
  hostId: number;
}

export type ServerMessage =
  | { t: "welcome"; youId: number; worldRadius: number; room: RoomInfo }
  | ({ t: "state"; room?: RoomInfo | undefined } & WireSnapshot)
  | { t: "pong"; ts: number }
  | { t: "error"; code: RoomErrorCode; message: string };

/** Friendly copy for each error the server can send. */
export const ROOM_ERROR_TEXT: Record<RoomErrorCode, string> = {
  ROOM_NOT_FOUND: "That room doesn't exist (or it closed). Check the code or create a new room.",
  ROOM_FULL: "That room is full. Try another code or create your own room.",
  INVALID_CODE: "Room codes are 5 letters or numbers.",
  BAD_REQUEST: "The server didn't understand that request. Please update the app.",
  SERVER_FULL: "The server has too many rooms right now. Please try again in a minute.",
};

export function normalizeRoomCode(code: string): string {
  return code
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, ROOM_CODE_LENGTH);
}

export function isValidRoomCode(code: unknown): code is string {
  return (
    typeof code === "string" &&
    code.length === ROOM_CODE_LENGTH &&
    [...code].every((c) => ROOM_CODE_CHARS.includes(c))
  );
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Structural validation of an incoming client message. Field contents (name,
 * skin) are sanitised separately by the server; this only guarantees shape.
 */
export function parseClientMessage(raw: unknown): ClientMessage | null {
  if (!isObject(raw) || typeof raw["t"] !== "string") return null;
  switch (raw["t"]) {
    case "create":
      if (!DIFFICULTIES.includes(raw["difficulty"] as Difficulty)) return null;
      return {
        t: "create",
        name: typeof raw["name"] === "string" ? raw["name"] : "",
        skin: raw["skin"] as SnakeSkin,
        difficulty: raw["difficulty"] as Difficulty,
      };
    case "join": {
      if (typeof raw["room"] !== "string") return null;
      return {
        t: "join",
        name: typeof raw["name"] === "string" ? raw["name"] : "",
        skin: raw["skin"] as SnakeSkin,
        room: normalizeRoomCode(raw["room"]),
      };
    }
    case "input": {
      const angle = raw["angle"];
      if (angle !== null && (typeof angle !== "number" || !Number.isFinite(angle))) return null;
      return { t: "input", angle: angle as number | null, boost: raw["boost"] === true };
    }
    case "ping":
      return typeof raw["ts"] === "number" && Number.isFinite(raw["ts"])
        ? { t: "ping", ts: raw["ts"] }
        : null;
    default:
      return null;
  }
}

function isRoomInfo(v: unknown): v is RoomInfo {
  return (
    isObject(v) &&
    typeof v["code"] === "string" &&
    DIFFICULTIES.includes(v["difficulty"] as Difficulty) &&
    typeof v["humans"] === "number" &&
    typeof v["maxPlayers"] === "number" &&
    typeof v["bots"] === "number" &&
    typeof v["hostId"] === "number"
  );
}

/** Light validation of server messages on the client (drops anything malformed). */
export function parseServerMessage(raw: unknown): ServerMessage | null {
  if (!isObject(raw) || typeof raw["t"] !== "string") return null;
  switch (raw["t"]) {
    case "welcome":
      return typeof raw["youId"] === "number" &&
        typeof raw["worldRadius"] === "number" &&
        isRoomInfo(raw["room"])
        ? (raw as unknown as ServerMessage)
        : null;
    case "state":
      return typeof raw["tick"] === "number" &&
        typeof raw["youId"] === "number" &&
        Array.isArray(raw["snakes"]) &&
        Array.isArray(raw["orbAdd"]) &&
        Array.isArray(raw["orbRemove"]) &&
        Array.isArray(raw["events"]) &&
        (raw["room"] === undefined || isRoomInfo(raw["room"]))
        ? (raw as unknown as ServerMessage)
        : null;
    case "pong":
      return typeof raw["ts"] === "number" ? (raw as unknown as ServerMessage) : null;
    case "error":
      return typeof raw["message"] === "string" && typeof raw["code"] === "string"
        ? (raw as unknown as ServerMessage)
        : null;
    default:
      return null;
  }
}

export type {
  GameEvent,
  LeaderboardEntry,
  NetSnapshot,
  NetSnake,
  Orb,
  SnakeSkin,
  WireSnake,
  WireSnapshot,
};
