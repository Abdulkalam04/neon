import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { JoystickSize } from "@/lib/store";

export type { HudData, LeaderRow } from "@/game/flow/hud";
import type { HudData, LeaderRow } from "@/game/flow/hud";
import type { KillFeedEntry } from "@/game/flow/killFeed";

export interface DeathStats {
  killedBy: string | null;
  /** Length when the snake died. */
  finalLength?: number;
  finalScore: number;
  rank?: number;
  bestScore: number;
  seconds: number;
  kills: number;
}

/** Animates a number towards its target (instant when reduced motion is on). */
function useCountUp(target: number, durationMs = 400): number {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  const shownRef = useRef(target);
  shownRef.current = shown;
  useEffect(() => {
    const reduce =
      typeof window !== "undefined" &&
      (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
        document.documentElement.dataset["reduceMotion"] === "true");
    if (reduce || Math.abs(target - shownRef.current) < 2) {
      setShown(target);
      return;
    }
    from.current = shownRef.current;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - start) / durationMs);
      const eased = 1 - (1 - k) ** 3;
      setShown(Math.round(from.current + (target - from.current) * eased));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs]);
  return shown;
}

export function ScorePanel({
  data,
  muted,
  onToggleMute,
}: {
  data: HudData;
  muted: boolean;
  onToggleMute: () => void;
}) {
  const length = useCountUp(data.length);
  const scoreShown = useCountUp(data.score);
  return (
    <div className="glass hud-card pointer-events-auto rounded-xl px-3 py-2">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs tracking-widest text-foreground/90 uppercase">Length</p>
          <p
            className="font-display text-2xl leading-tight text-primary tabular-nums"
            aria-live="off"
          >
            {length}
          </p>
          <p className="text-[11px] text-foreground/80 tabular-nums">Score {scoreShown}</p>
        </div>
        <button
          onClick={onToggleMute}
          aria-label={muted ? "Unmute sound" : "Mute sound"}
          className="grid min-h-11 min-w-11 place-items-center rounded-lg border border-border px-2 py-1 text-sm transition hover:border-primary"
        >
          {muted ? "🔇" : "🔊"}
        </button>
      </div>
      <p className="text-sm text-foreground">
        #{data.rank || "–"}{" "}
        <span className="text-foreground/80">
          of {data.total} · {data.kills} kills
        </span>
      </p>
    </div>
  );
}

/** FLIP animation: rows slide to their new place when the order changes. */
function useReorderAnimation(listRef: React.RefObject<HTMLOListElement | null>, order: string) {
  const positions = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const next = new Map<string, number>();
    for (const el of Array.from(list.children) as HTMLElement[]) {
      const key = el.dataset["key"];
      if (!key) continue;
      const top = el.offsetTop;
      next.set(key, top);
      const prev = positions.current.get(key);
      if (reduce || prev === undefined || prev === top) continue;
      el.animate([{ transform: `translateY(${prev - top}px)` }, { transform: "translateY(0)" }], {
        duration: 280,
        easing: "cubic-bezier(.2,.8,.2,1)",
      });
    }
    positions.current = next;
  }, [listRef, order]);
}

function LeaderItem({ r }: { r: LeaderRow }) {
  return (
    <li
      data-key={r.id}
      className={`flex justify-between gap-2 rounded px-1.5 ${r.me ? "bg-primary/15 font-bold text-primary" : "text-foreground"}`}
    >
      <span className="truncate">
        <span className="text-muted-foreground tabular-nums">{r.rank}.</span> {r.name}
      </span>
      <span className="tabular-nums">{r.score}</span>
    </li>
  );
}

export function Leaderboard({ rows, myRow }: { rows: LeaderRow[]; myRow?: LeaderRow | null }) {
  const listRef = useRef<HTMLOListElement>(null);
  useReorderAnimation(listRef, rows.map((r) => r.id).join(","));
  return (
    <div className="glass hud-card w-40 rounded-xl p-2 sm:w-48" aria-label="Leaderboard">
      <p className="mb-1 text-xs tracking-widest text-foreground uppercase">Leaderboard</p>
      <ol ref={listRef} className="relative space-y-0.5 text-xs sm:text-sm">
        {rows.map((r) => (
          <LeaderItem key={r.id} r={r} />
        ))}
      </ol>
      {myRow && (
        <ol
          className="mt-1 border-t border-border/60 pt-1 text-xs sm:text-sm"
          aria-label="Your rank"
        >
          <LeaderItem r={myRow} />
        </ol>
      )}
    </div>
  );
}

/** Last few kills, newest on top; your own kills/deaths are highlighted. */
export function KillFeed({ entries }: { entries: KillFeedEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <ul
      className="kill-feed pointer-events-none flex flex-col items-start gap-1"
      aria-label="Kill feed"
    >
      {entries.map((e) => (
        <li key={e.key} className={`kill-feed-item ${e.mine ? "is-mine" : ""}`}>
          {e.killer ? (
            <>
              <b className="truncate">{e.killer}</b>
              <span aria-label="ate" className="text-accent">
                ⟶
              </span>
              <span className="truncate">{e.victim}</span>
            </>
          ) : (
            <>
              <span className="truncate">{e.victim}</span>
              <span className="text-muted-foreground">hit the wall</span>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

export function BoostMeter({ data }: { data: HudData }) {
  return (
    <div className="glass hud-card w-36 rounded-xl px-3 py-2">
      <div className="mb-1 flex items-center justify-between text-xs tracking-widest uppercase">
        <span className={data.boosting ? "text-accent" : "text-muted-foreground"}>
          {data.boosting ? "Boosting" : "Boost"}
        </span>
        <span className={data.canBoost ? "text-neon-lime" : "text-foreground/90"}>
          {data.canBoost ? "Ready" : "Grow"}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full rounded-full transition-[width] duration-200 ${
            data.boosting ? "bg-accent" : "bg-neon-lime"
          }`}
          style={{ width: `${Math.round(data.fuel * 100)}%` }}
        />
      </div>
    </div>
  );
}

export function Overlay({ children, dim = false }: { children: ReactNode; dim?: boolean }) {
  return (
    <div
      className={`modal-backdrop absolute inset-0 z-20 flex items-center justify-center overflow-y-auto p-4 screen-enter safe-top safe-bottom safe-left safe-right sm:p-5 ${dim ? "bg-background/90" : "bg-background/75"}`}
    >
      <div className="glass m-auto flex max-h-full w-full max-w-xl flex-col items-center overflow-y-auto rounded-3xl px-5 py-8 sm:px-6 sm:py-10">
        {children}
      </div>
    </div>
  );
}

export function PauseMenu(props: {
  mode: "ai" | "online";
  countdown: 3 | 2 | 1 | null;
  muted: boolean;
  volume: number;
  vibrationEnabled: boolean;
  showFps: boolean;
  performanceMode: boolean;
  controlScale: number;
  joystickSize?: JoystickSize;
  joystickOpacity?: number;
  reduceMotion: boolean;
  onResume: () => void;
  onCancelCountdown: () => void;
  onRestart: () => void;
  onQuit: () => void;
  onClose: () => void;
  onMuted: (m: boolean) => void;
  onVolume: (v: number) => void;
  onVibrationEnabled: (enabled: boolean) => void;
  onShowFps: (s: boolean) => void;
  onPerformanceMode: (enabled: boolean) => void;
  onControlScale: (scale: number) => void;
  onJoystickSize?: (size: JoystickSize) => void;
  onJoystickOpacity?: (opacity: number) => void;
  onReduceMotion: (enabled: boolean) => void;
}) {
  return (
    <div
      className="pause-overlay modal-backdrop screen-enter absolute inset-0 z-50 flex items-center justify-center overflow-y-auto p-3 safe-top safe-bottom safe-left safe-right sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pause-menu-title"
    >
      <div className="glass pause-panel m-auto flex max-h-full w-full max-w-lg flex-col gap-5 overflow-y-auto overscroll-contain rounded-3xl p-4 sm:p-6">
        <h2
          id="pause-menu-title"
          className="text-glow text-center font-display text-3xl sm:text-4xl"
        >
          {props.mode === "ai" ? "Paused" : "Match menu"}
        </h2>
        {props.mode === "online" && (
          <p className="glass mx-auto rounded-full px-3 py-1 text-xs text-neon-lime">
            Game is live · the match continues
          </p>
        )}
        {props.mode === "online" && (
          <h3 className="text-center font-display text-sm tracking-widest text-muted-foreground uppercase">
            Settings
          </h3>
        )}
        {props.mode === "ai" &&
          (props.countdown ? (
            <div className="flex w-full flex-col items-center gap-2">
              <button
                disabled
                className="neon-btn glow-lime min-h-14 w-full cursor-default px-6 py-3 font-display text-xl opacity-80"
              >
                Resuming in {props.countdown}
              </button>
              <button
                onClick={props.onCancelCountdown}
                className="min-h-11 px-5 text-sm text-muted-foreground underline underline-offset-4"
              >
                Stay paused
              </button>
            </div>
          ) : (
            <button
              onClick={props.onResume}
              className="neon-btn glow-lime min-h-14 w-full px-6 py-3 font-display text-xl"
            >
              Resume
            </button>
          ))}
        <div className="flex w-full flex-col gap-4">
          <Setting label="Performance mode">
            <Seg
              options={["On", "Off"]}
              value={props.performanceMode ? "On" : "Off"}
              onPick={(value) => props.onPerformanceMode(value === "On")}
            />
          </Setting>
          <p className="-mt-3 text-right text-xs text-muted-foreground">
            Fewer particles &amp; shadows. Food, snakes and resolution stay the same.
          </p>
          <Setting label="Reduce motion">
            <Seg
              options={["On", "Off"]}
              value={props.reduceMotion ? "On" : "Off"}
              onPick={(value) => props.onReduceMotion(value === "On")}
            />
          </Setting>
          {props.joystickSize && props.onJoystickSize ? (
            <Setting label="Joystick size">
              <Seg
                options={["S", "M", "L"]}
                value={props.joystickSize}
                onPick={(value) => props.onJoystickSize?.(value as JoystickSize)}
              />
            </Setting>
          ) : (
            <Setting label="Control size">
              <div className="flex min-h-11 items-center gap-2">
                <input
                  type="range"
                  min={80}
                  max={130}
                  step={5}
                  value={Math.round(props.controlScale * 100)}
                  aria-label="Touch control size"
                  onChange={(event) => props.onControlScale(Number(event.target.value) / 100)}
                  className="w-28 accent-primary"
                />
                <span className="w-10 text-right text-xs font-semibold text-foreground tabular-nums">
                  {Math.round(props.controlScale * 100)}%
                </span>
              </div>
            </Setting>
          )}
          {props.joystickOpacity !== undefined && props.onJoystickOpacity && (
            <Setting label="Joystick opacity">
              <div className="flex min-h-11 items-center gap-2">
                <input
                  type="range"
                  min={20}
                  max={100}
                  step={5}
                  value={Math.round(props.joystickOpacity * 100)}
                  aria-label="Joystick opacity"
                  onChange={(event) => props.onJoystickOpacity?.(Number(event.target.value) / 100)}
                  className="w-28 accent-primary"
                />
                <span className="w-10 text-right text-xs font-semibold text-foreground tabular-nums">
                  {Math.round(props.joystickOpacity * 100)}%
                </span>
              </div>
            </Setting>
          )}
          <Setting label="Show FPS">
            <Seg
              options={["On", "Off"]}
              value={props.showFps ? "On" : "Off"}
              onPick={(value) => props.onShowFps(value === "On")}
            />
          </Setting>
          <Setting label="Sound">
            <Seg
              options={["On", "Off"]}
              value={props.muted ? "Off" : "On"}
              onPick={(value) => props.onMuted(value === "Off")}
            />
          </Setting>
          <Setting label="Volume">
            <div className="flex min-h-11 items-center gap-2">
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={Math.round(props.volume * 100)}
                aria-label="Volume"
                onChange={(event) => props.onVolume(Number(event.target.value) / 100)}
                className="w-28 accent-primary"
              />
              <span className="w-9 text-right text-xs font-semibold text-primary tabular-nums">
                {Math.round(props.volume * 100)}%
              </span>
            </div>
          </Setting>
          <Setting label="Vibration">
            <Seg
              options={["On", "Off"]}
              value={props.vibrationEnabled ? "On" : "Off"}
              onPick={(value) => props.onVibrationEnabled(value === "On")}
            />
          </Setting>
        </div>
        {props.mode === "ai" ? (
          <div className="grid w-full gap-3 sm:grid-cols-2">
            <button
              onClick={props.onRestart}
              className="neon-btn glow-cyan min-h-12 px-5 py-3 font-display"
            >
              Restart
            </button>
            <button
              onClick={props.onQuit}
              className="neon-btn glow-magenta min-h-12 px-5 py-3 font-display"
            >
              Main Menu
            </button>
          </div>
        ) : (
          <div className="grid w-full gap-3 sm:grid-cols-2">
            <button
              onClick={props.onClose}
              className="neon-btn glow-lime min-h-12 px-5 py-3 font-display"
            >
              Close menu
            </button>
            <button
              onClick={props.onQuit}
              className="neon-btn glow-magenta min-h-12 px-5 py-3 font-display"
            >
              Leave match
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function Setting({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-sm font-semibold tracking-wider uppercase">{label}</span>
      {children}
    </div>
  );
}

function Seg({
  options,
  value,
  onPick,
}: {
  options: string[];
  value: string;
  onPick: (v: string) => void;
}) {
  return (
    <div className="flex rounded-xl bg-background/60 p-1">
      {options.map((o) => (
        <button
          key={o}
          onClick={() => onPick(o)}
          aria-pressed={value === o}
          className={`min-h-11 min-w-11 flex-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition sm:px-3 sm:text-sm ${value === o ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
        >
          {o}
        </button>
      ))}
    </div>
  );
}

export function DeathScreen({
  stats,
  onPlayAgain,
  onMainMenu,
}: {
  stats: DeathStats;
  onPlayAgain: () => void;
  onMainMenu: () => void;
}) {
  const mm = Math.floor(stats.seconds / 60),
    ss = String(Math.floor(stats.seconds % 60)).padStart(2, "0");
  return (
    <Overlay dim>
      <p className="text-xs tracking-[0.4em] text-muted-foreground uppercase">Game over</p>
      <h2 className="mt-3 text-center font-display text-3xl text-accent drop-shadow-[0_0_22px_var(--neon-magenta)] sm:text-4xl">
        {stats.killedBy ? <>You were eaten by {stats.killedBy}</> : <>You hit the arena wall</>}
      </h2>
      <div className="mt-8 grid w-full grid-cols-2 gap-3">
        <Stat label="Length" value={stats.finalLength ?? "—"} />
        <Stat label="Kills" value={stats.kills} />
        <Stat label="Time alive" value={`${mm}:${ss}`} />
        <Stat label="Final rank" value={stats.rank ? `#${stats.rank}` : "—"} />
        <Stat label="Score" value={stats.finalScore} />
        <Stat label="Best score" value={stats.bestScore} />
      </div>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <button
          onClick={onPlayAgain}
          className="neon-btn glow-lime min-h-12 px-8 py-3 font-display text-lg"
        >
          Play Again
        </button>
        <button
          onClick={onMainMenu}
          className="neon-btn glow-cyan min-h-12 px-8 py-3 font-display text-lg"
        >
          Main Menu
        </button>
      </div>
    </Overlay>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-background/40 px-4 py-3 text-center">
      <p className="text-[10px] tracking-widest text-muted-foreground uppercase">{label}</p>
      <p className="font-display text-2xl text-primary tabular-nums">{value}</p>
    </div>
  );
}

export function PingBadge({ ping, status }: { ping: number; status: string }) {
  const tone =
    status !== "connected"
      ? "bg-destructive"
      : ping < 80
        ? "bg-neon-lime"
        : ping < 160
          ? "bg-amber-400"
          : "bg-accent";
  return (
    <div
      className="glass flex w-fit items-center gap-2 rounded-full px-3 py-1 text-xs tabular-nums"
      aria-label={
        status === "connected"
          ? `Online, ping ${ping} milliseconds${ping > 250 ? ", high latency" : ""}`
          : status
      }
      title={status === "connected" && ping > 250 ? "High latency may affect play" : undefined}
    >
      <span className={`h-2 w-2 rounded-full ${tone}`} />
      {status === "connected"
        ? `Online · ${ping} ms`
        : status === "disconnected"
          ? "Offline"
          : status}
      {status === "connected" && ping > 250 && <span className="text-amber-300">High ping</span>}
    </div>
  );
}

export function ReconnectingBanner() {
  return (
    <div
      role="status"
      className="glass pointer-events-none absolute top-16 left-1/2 z-30 -translate-x-1/2 animate-pulse rounded-full px-5 py-2 font-display text-sm text-glow"
    >
      Reconnecting...
    </div>
  );
}
