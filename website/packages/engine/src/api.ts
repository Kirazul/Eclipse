/**
 * What the site may call. The shape follows Khada's window API (docs/re/khada-re.md)
 * so the panels and shortcuts map one to one; loadModel takes a model id, and
 * clips are streamed, so playing one is async.
 */
export interface EngineOptions {
  /** Pack base URL, no trailing slash. */
  packBase: string;
  /** True on the viewer page: full controls, shortcuts. False for a hero preview. */
  interactable?: boolean;
  /** Preview: default clip only, nothing else fetched. */
  lite?: boolean;
  animated?: boolean;
  cameraStyle?: "default" | "mobile";
  shadow?: boolean;
  shortcuts?: boolean;
  lockCamera?: boolean;
}

export interface ViewerEngine {
  /** Creates the renderer and starts nothing until a model loads. */
  mount(canvas: HTMLCanvasElement): Promise<void>;
  /** Newest call wins: an in-flight load is aborted, the old model stays on screen until the new one is ready. */
  loadModel(modelId: string, lookText?: string): Promise<void>;
  dispose(): void;

  // Animation
  playNextAnimation(): Promise<void>;
  playPreviousAnimation(): Promise<void>;
  playAnimationByName(clipIdOrTPose: string): Promise<void>;
  togglePauseAnimation(): void;
  goToNextTimeScale(): void;
  setAnimationTime(seconds: number): void;

  // View
  fullscreen(): void;
  centerModel(transition?: boolean): void;


  // Customization (bodies). Only real choices can be worn: a look is option id -> choice
  // id. Its textures are ready before the swap, and geosets, composite, bone set and
  // skinned parts change inside one frame. The tree is fetched on first ask.
  loadCustomization(): Promise<import("@eclipse/format").CustomizationData | null>;
  setLook(look: import("@eclipse/format").Look): Promise<void>;
  /** Fetches what a look needs without showing it: a hovered choice's click is then instant. */
  prefetchLook(look: import("@eclipse/format").Look): void;

  // Dressing room (Eclipse's wardrobe). Hover tries on, click wears, ring releases.
  /** Commit a slot. null releases it. */
  equip(slot: import("@eclipse/format").SlotId, itemId: string | null): Promise<void>;
  /**
   * A body on a mount's seat (attachment 0), scaled and posed as retail does. null gets off.
   * Only a mount's stage has a seat.
   */
  setRider(bodyId: string | null): Promise<void>;

  // Export
  exportPNG(scale: number, trim: boolean): Promise<void>;


}

/**
 * Attached to `window` as `eclipse` so tests read the same numbers Khada's
 * `getFrameStats` gives, plus what the proofs need.
 */
export interface EngineDebug {
}
