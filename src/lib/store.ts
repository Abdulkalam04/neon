import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { DEFAULT_SKIN, type SnakeSkin } from "@/game/render/drawSnake";
import { gameStorage } from "@/lib/platform";

export type { SnakeSkin };

interface GameState {
  nickname: string;
  customServerUrl: string;
  vibrationEnabled: boolean;
  musicVolume: number;
  skin: SnakeSkin;
  muted: boolean;
  volume: number;
  showFps: boolean;
  /** Opt-in only: thins decorative particles/shadows. Never chosen automatically. */
  performanceMode: boolean;
  tutorialSeen: boolean;
  reduceMotion: boolean;
  controlScale: number;
  joystickSize: JoystickSize;
  joystickOpacity: number;
  /** Ids of favourited skin presets ("skin:tiger"). */
  favorites: string[];
  /** The snake last chosen on the Snakes tab; the Style tab's "Default" design restores it. */
  basePresetId: string;
  setBasePresetId: (id: string) => void;
  toggleFavorite: (id: string) => void;
  setNickname: (n: string) => void;
  setCustomServerUrl: (url: string) => void;
  setVibrationEnabled: (enabled: boolean) => void;
  setMusicVolume: (volume: number) => void;
  setSkin: (s: Partial<SnakeSkin>) => void;
  setEyes: (e: Partial<SnakeSkin["eyes"]>) => void;
  replaceSkin: (s: SnakeSkin) => void;
  setMuted: (m: boolean) => void;
  setVolume: (v: number) => void;
  setShowFps: (s: boolean) => void;
  setPerformanceMode: (enabled: boolean) => void;
  setTutorialSeen: (s: boolean) => void;
  setReduceMotion: (enabled: boolean) => void;
  setControlScale: (scale: number) => void;
  setJoystickSize: (size: JoystickSize) => void;
  setJoystickOpacity: (opacity: number) => void;
}

export type JoystickSize = "S" | "M" | "L";

export const JOYSTICK_SIZE_SCALES: Record<JoystickSize, number> = {
  S: 0.85,
  M: 1.0,
  L: 1.2,
};

/** Accessories were removed from the game: never keep one, even from an old saved skin. */
const noAccessories = (skin: SnakeSkin): SnakeSkin => ({
  ...skin,
  hat: "none",
  back: "none",
  wings: "none",
});

export const useGameStore = create<GameState>()(
  persist(
    (set) => ({
      nickname: "",
      customServerUrl: "",
      vibrationEnabled: true,
      musicVolume: 0.8,
      skin: DEFAULT_SKIN,
      muted: false,
      volume: 0.8,
      showFps: false,
      performanceMode: false,
      tutorialSeen: false,
      reduceMotion: false,
      controlScale: 1,
      joystickSize: "M",
      joystickOpacity: 0.8,
      favorites: [],
      basePresetId: "neon",
      setBasePresetId: (basePresetId) => set({ basePresetId }),
      toggleFavorite: (id) =>
        set((st) => ({
          favorites: st.favorites.includes(id)
            ? st.favorites.filter((f) => f !== id)
            : [...st.favorites, id],
        })),
      setNickname: (nickname) => set({ nickname: nickname.slice(0, 16) }),
      setCustomServerUrl: (customServerUrl) =>
        set({ customServerUrl: customServerUrl.slice(0, 256) }),
      setVibrationEnabled: (vibrationEnabled) => set({ vibrationEnabled }),
      setMusicVolume: (musicVolume) => set({ musicVolume: Math.max(0, Math.min(1, musicVolume)) }),
      setSkin: (s) => set((st) => ({ skin: noAccessories({ ...st.skin, ...s }) })),
      setEyes: (e) => set((st) => ({ skin: { ...st.skin, eyes: { ...st.skin.eyes, ...e } } })),
      replaceSkin: (skin) => set({ skin: noAccessories(skin) }),
      setMuted: (muted) => set({ muted }),
      setVolume: (volume) => set({ volume: Math.max(0, Math.min(1, volume)) }),
      setShowFps: (showFps) => set({ showFps }),
      setPerformanceMode: (performanceMode) => set({ performanceMode }),
      setTutorialSeen: (tutorialSeen) => set({ tutorialSeen }),
      setReduceMotion: (reduceMotion) => set({ reduceMotion }),
      setControlScale: (controlScale) => {
        const clamped = Math.max(0.8, Math.min(1.3, controlScale));
        const size: JoystickSize = clamped < 0.92 ? "S" : clamped > 1.1 ? "L" : "M";
        set({ controlScale: clamped, joystickSize: size });
      },
      setJoystickSize: (joystickSize) =>
        set({
          joystickSize,
          controlScale: JOYSTICK_SIZE_SCALES[joystickSize] ?? 1.0,
        }),
      setJoystickOpacity: (joystickOpacity) =>
        set({ joystickOpacity: Math.max(0.2, Math.min(1, joystickOpacity)) }),
    }),
    {
      name: "neon-serpent",
      version: 4,
      storage: createJSONStorage(() => gameStorage),
      skipHydration: true,
      // Old saved skins may lack newer fields (hat/back/wings...): fill them from defaults.
      merge: (persisted, current) => {
        const p = {
          ...((persisted ?? {}) as Partial<GameState> & {
            lockLandscape?: boolean;
            quality?: unknown;
            batterySaver?: unknown;
          }),
        };
        // Old device-tier settings are dropped: every device now uses the same look.
        delete p.lockLandscape;
        delete p.quality;
        delete p.batterySaver;
        const skin = noAccessories({ ...DEFAULT_SKIN, ...(p.skin ?? {}) });
        skin.eyes = { ...DEFAULT_SKIN.eyes, ...(p.skin?.eyes ?? {}) };
        return {
          ...current,
          ...p,
          skin,
          customServerUrl:
            typeof p.customServerUrl === "string" ? p.customServerUrl.slice(0, 256) : "",
          vibrationEnabled: typeof p.vibrationEnabled === "boolean" ? p.vibrationEnabled : true,
          musicVolume:
            typeof p.musicVolume === "number" ? Math.max(0, Math.min(1, p.musicVolume)) : 0.8,
          favorites: Array.isArray(p.favorites) ? p.favorites : [],
          basePresetId: typeof p.basePresetId === "string" ? p.basePresetId : "neon",
          performanceMode: typeof p.performanceMode === "boolean" ? p.performanceMode : false,
          reduceMotion: typeof p.reduceMotion === "boolean" ? p.reduceMotion : false,
          controlScale:
            typeof p.controlScale === "number" ? Math.max(0.8, Math.min(1.3, p.controlScale)) : 1,
          joystickSize:
            p.joystickSize === "S" || p.joystickSize === "M" || p.joystickSize === "L"
              ? p.joystickSize
              : p.controlScale
                ? p.controlScale < 0.92
                  ? "S"
                  : p.controlScale > 1.1
                    ? "L"
                    : "M"
                : "M",
          joystickOpacity:
            typeof p.joystickOpacity === "number"
              ? Math.max(0.2, Math.min(1, p.joystickOpacity))
              : 0.8,
        };
      },
      migrate: (persisted) => {
        const p = { ...((persisted ?? {}) as Record<string, unknown>) };
        delete p["quality"];
        delete p["batterySaver"];
        return { ...p, performanceMode: false } as Partial<GameState>;
      },
    },
  ),
);
