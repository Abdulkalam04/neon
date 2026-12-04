import { useEffect, useState } from "react";
import type { RoomDetails } from "@/game/net/types";
import { shareRoomInvite, type ShareResult } from "@/lib/platform";

const LABEL: Record<RoomDetails["difficulty"], string> = {
  easy: "Easy",
  normal: "Normal",
  hard: "Hard",
};

/** Room join link for the web build; the native app has no shareable origin. */
function inviteUrl(code: string): string | null {
  if (typeof window === "undefined") return null;
  const { protocol, origin } = window.location;
  if (protocol !== "http:" && protocol !== "https:") return null;
  return `${origin}/play?mode=online&room=${code}`;
}

/**
 * In-game room chip: the code, a Share/Copy button and who is in the room.
 * Polls the connection's room details (updated by every snapshot).
 */
export function RoomBadge({
  getRoom,
  youId,
}: {
  getRoom: () => RoomDetails | null;
  youId: () => number;
}) {
  const [room, setRoom] = useState<RoomDetails | null>(() => getRoom());
  const [me, setMe] = useState(() => youId());
  const [result, setResult] = useState<ShareResult | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      const next = getRoom();
      setRoom((prev) =>
        prev &&
        next &&
        prev.code === next.code &&
        prev.humans === next.humans &&
        prev.hostId === next.hostId &&
        prev.bots === next.bots
          ? prev
          : next,
      );
      setMe(youId());
    }, 500);
    return () => window.clearInterval(id);
  }, [getRoom, youId]);

  useEffect(() => {
    if (!result) return;
    const id = window.setTimeout(() => setResult(null), 2200);
    return () => window.clearTimeout(id);
  }, [result]);

  if (!room) return null;
  const isHost = room.hostId === me;
  return (
    <div className="room-badge pointer-events-auto" aria-label={`Room ${room.code}`}>
      <div className="flex flex-col leading-tight">
        <span className="text-[10px] tracking-[0.2em] text-muted-foreground uppercase">
          Room {isHost && <span className="text-neon-lime">· host</span>}
        </span>
        <span className="font-display text-lg tracking-[0.18em]">{room.code}</span>
      </div>
      <span className="hidden text-[11px] text-muted-foreground sm:block">
        {room.humans} {room.humans === 1 ? "player" : "players"} · {room.bots} AI ·{" "}
        {LABEL[room.difficulty]}
      </span>
      <button
        type="button"
        className="neon-btn glow-cyan min-h-11 min-w-11 px-3 text-xs font-semibold"
        onClick={async () => setResult(await shareRoomInvite(room.code, inviteUrl(room.code)))}
      >
        {result === "copied" ? "Copied!" : result === "shared" ? "Shared!" : "Share"}
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {result === "copied"
          ? "Invite copied to clipboard"
          : result === "failed"
            ? `Couldn't share. The room code is ${room.code}`
            : ""}
      </span>
      {result === "failed" && (
        <span className="text-[11px] text-amber-200">Tell friends: {room.code}</span>
      )}
    </div>
  );
}
