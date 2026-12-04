import { useEffect, useState } from "react";
import { DIFFICULTY, type Difficulty } from "@/game/core";
import { normalizeRoomCode, ROOM_CODE_LENGTH } from "@/game/net/roomCode";
import { validateServerUrl } from "@/lib/serverConfig";

const DIFFICULTY_LABELS: Record<Difficulty, { label: string; blurb: string }> = {
  easy: { label: "Easy", blurb: "relaxed bots" },
  normal: { label: "Normal", blurb: "bots that fight back" },
  hard: { label: "Hard", blurb: "ruthless hunters" },
};

export type LobbyBusy = { kind: "create"; difficulty: Difficulty } | { kind: "join"; code: string };

/**
 * Rooms: create a private room (host picks the AI difficulty) or join one with
 * a 5-character code. There is no public matchmaking. Every room is kept full
 * of AI snakes, so two friends already get a busy arena.
 */
export function RoomLobby(props: {
  /** Code from a shared link (/play?mode=online&room=ABCDE), pre-filled for joining. */
  initialCode: string;
  busy: LobbyBusy | null;
  isWakingUp: boolean;
  wakeElapsedMs: number;
  customServerUrl: string;
  onCustomServerUrl: (url: string) => void;
  onCreate: (difficulty: Difficulty) => void;
  onJoin: (code: string) => void;
  onCancel: () => void;
  onPlayAi: () => void;
}) {
  const {
    initialCode,
    busy,
    isWakingUp,
    wakeElapsedMs,
    customServerUrl,
    onCustomServerUrl,
    onCreate,
    onJoin,
    onCancel,
    onPlayAi,
  } = props;
  const [difficulty, setDifficulty] = useState<Difficulty>("normal");
  const [joinCode, setJoinCode] = useState(() => normalizeRoomCode(initialCode));
  const [urlError, setUrlError] = useState("");
  const [online, setOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine);

  useEffect(() => {
    if (initialCode) setJoinCode(normalizeRoomCode(initialCode));
  }, [initialCode]);

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);

  if (busy) {
    const seconds = Math.min(60, Math.floor(wakeElapsedMs / 1000));
    return (
      <div
        className="flex w-full flex-col items-center gap-4 py-4"
        role="status"
        aria-live="polite"
      >
        <div className="h-12 w-12 animate-spin rounded-full border-4 border-neon-cyan/20 border-t-neon-cyan" />
        <h1 className="text-glow text-center font-display text-2xl sm:text-3xl">
          {isWakingUp
            ? "Waking up the room server…"
            : busy.kind === "create"
              ? "Creating your room…"
              : `Joining room ${busy.code}…`}
        </h1>
        {isWakingUp && (
          <div className="glass w-full rounded-xl border border-amber-400/30 bg-amber-950/30 p-4 text-amber-100">
            <p className="text-sm">Free servers can take up to a minute to start.</p>
            <div
              className="mt-3 h-2 overflow-hidden rounded-full bg-amber-950"
              role="progressbar"
              aria-label="Waiting for the room server"
              aria-valuemin={0}
              aria-valuemax={60}
              aria-valuenow={seconds}
            >
              <div
                className="h-full rounded-full bg-amber-400 transition-[width]"
                style={{ width: `${Math.min(100, (wakeElapsedMs / 60_000) * 100)}%` }}
              />
            </div>
            <p className="mt-2 text-right text-xs tabular-nums">{seconds} / 60 s</p>
          </div>
        )}
        <div className="mt-2 flex w-full flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={onCancel}
            className="neon-btn glow-cyan min-h-12 flex-1 px-5"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onPlayAi}
            className="neon-btn glow-lime min-h-12 flex-1 px-5"
          >
            Play vs AI instead
          </button>
        </div>
      </div>
    );
  }

  const canJoin = joinCode.length === ROOM_CODE_LENGTH;
  return (
    <div className="flex w-full flex-col gap-5">
      <header className="text-center">
        <p className="text-xs font-semibold tracking-[0.3em] text-neon-cyan uppercase">
          Play with friends
        </p>
        <h1 className="text-glow mt-2 font-display text-4xl sm:text-5xl">Rooms</h1>
        <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
          Create a room and share the code. Every room is packed with AI snakes, so it's a full
          arena even with just two of you.
        </p>
      </header>

      {!online && (
        <p
          role="status"
          className="rounded-xl border border-amber-300/50 bg-amber-950/80 px-4 py-3 text-sm font-semibold text-amber-100"
        >
          You're offline. Rooms need an internet connection — you can still play vs AI.
        </p>
      )}

      <section className="lobby-card" aria-labelledby="create-room-title">
        <h2 id="create-room-title" className="lobby-card-title">
          Create a room
        </h2>
        <div role="radiogroup" aria-label="AI difficulty" className="grid grid-cols-3 gap-2">
          {(Object.keys(DIFFICULTY_LABELS) as Difficulty[]).map((d) => (
            <button
              key={d}
              type="button"
              role="radio"
              aria-checked={difficulty === d}
              onClick={() => setDifficulty(d)}
              className={`difficulty-chip ${difficulty === d ? "is-active" : ""}`}
            >
              <span className="font-display text-base">{DIFFICULTY_LABELS[d].label}</span>
              <span className="text-[11px] text-muted-foreground">
                {DIFFICULTY[d].bots} {DIFFICULTY_LABELS[d].blurb}
              </span>
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => onCreate(difficulty)}
          className="neon-btn glow-magenta mt-3 min-h-14 w-full px-6 font-display text-lg"
        >
          Create room
        </button>
      </section>

      <section className="lobby-card" aria-labelledby="join-room-title">
        <h2 id="join-room-title" className="lobby-card-title">
          Join with a code
        </h2>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (canJoin) onJoin(joinCode);
          }}
        >
          <input
            value={joinCode}
            onChange={(event) => setJoinCode(normalizeRoomCode(event.target.value))}
            placeholder="ABCDE"
            aria-label="Room code"
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            enterKeyHint="go"
            spellCheck={false}
            maxLength={ROOM_CODE_LENGTH}
            className="room-code-input min-h-14 w-full min-w-0 flex-1"
          />
          <button
            type="submit"
            disabled={!canJoin}
            className="neon-btn glow-cyan min-h-14 px-6 font-display disabled:opacity-40"
          >
            Join
          </button>
        </form>
      </section>

      <details className="lobby-card text-sm">
        <summary className="min-h-11 cursor-pointer py-2 font-semibold text-muted-foreground">
          Advanced: custom room server
        </summary>
        <label htmlFor="custom-server-url" className="mt-2 block text-xs text-muted-foreground">
          Leave empty to use the game's room server.
        </label>
        <input
          id="custom-server-url"
          type="url"
          value={customServerUrl}
          onChange={(event) => {
            const value = event.target.value;
            onCustomServerUrl(value);
            if (!value.trim()) return setUrlError("");
            try {
              validateServerUrl(value);
              setUrlError("");
            } catch (error) {
              setUrlError(error instanceof Error ? error.message : "Invalid server URL.");
            }
          }}
          placeholder="wss://your-server.example.com"
          aria-invalid={Boolean(urlError)}
          aria-describedby={urlError ? "custom-server-error" : undefined}
          className="mt-2 min-h-12 w-full rounded-xl border border-input bg-background/70 px-4 outline-none focus-visible:border-ring"
        />
        {urlError && (
          <p id="custom-server-error" className="mt-2 text-xs text-destructive">
            {urlError}
          </p>
        )}
      </details>

      <button
        type="button"
        onClick={onPlayAi}
        className="min-h-11 self-center px-4 text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
      >
        Play solo vs AI instead
      </button>
    </div>
  );
}
