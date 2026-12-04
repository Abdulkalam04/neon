import { describe, expect, it } from "vitest";
import {
  isValidRoomCode,
  normalizeRoomCode,
  parseClientMessage,
  parseServerMessage,
  ROOM_CODE_CHARS,
} from "./protocol";

describe("room protocol validation", () => {
  it("normalises typed codes and only accepts 5 unambiguous characters", () => {
    expect(normalizeRoomCode(" ab-c d9x ")).toBe("ABCD9");
    expect(isValidRoomCode("ABCD9")).toBe(true);
    expect(isValidRoomCode("ABCD")).toBe(false);
    expect(isValidRoomCode("ABCD0")).toBe(false); // 0 is not in the alphabet
    expect(ROOM_CODE_CHARS).not.toMatch(/[01IO]/);
  });

  it("accepts well-formed client messages and rejects malformed ones", () => {
    expect(
      parseClientMessage({ t: "create", name: "a", skin: {}, difficulty: "hard" }),
    ).toMatchObject({ t: "create", difficulty: "hard" });
    expect(parseClientMessage({ t: "create", difficulty: "insane" })).toBeNull();
    expect(parseClientMessage({ t: "join", room: "abcde" })).toMatchObject({ room: "ABCDE" });
    expect(parseClientMessage({ t: "join" })).toBeNull();
    expect(parseClientMessage({ t: "input", angle: "x", boost: true })).toBeNull();
    expect(parseClientMessage({ t: "input", angle: Infinity, boost: true })).toBeNull();
    expect(parseClientMessage({ t: "input", angle: null, boost: "yes" })).toEqual({
      t: "input",
      angle: null,
      boost: false,
    });
    expect(parseClientMessage({ t: "join", room: "ABCDE", region: "eu" })).not.toHaveProperty(
      "region",
    );
    expect(parseClientMessage(null)).toBeNull();
    expect(parseClientMessage([1])).toBeNull();
    expect(parseClientMessage({ t: "matchmake" })).toBeNull();
  });

  it("drops malformed server messages on the client", () => {
    const room = {
      code: "ABCDE",
      difficulty: "easy",
      humans: 1,
      maxPlayers: 30,
      bots: 8,
      hostId: 2,
    };
    expect(parseServerMessage({ t: "welcome", youId: 1, worldRadius: 3000, room })).not.toBeNull();
    expect(parseServerMessage({ t: "welcome", youId: 1, worldRadius: 3000 })).toBeNull();
    expect(
      parseServerMessage({
        t: "state",
        tick: 1,
        youId: 1,
        snakes: [],
        orbAdd: [],
        orbRemove: [],
        events: [],
      }),
    ).not.toBeNull();
    expect(parseServerMessage({ t: "state", tick: 1 })).toBeNull();
    expect(parseServerMessage({ t: "error", code: "ROOM_FULL", message: "full" })).not.toBeNull();
    expect(parseServerMessage({ t: "nope" })).toBeNull();
  });
});
