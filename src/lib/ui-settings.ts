import {
  DEFAULT_USER_PROFILE,
  normalizeUserProfile,
  type UserInstructionProfile,
} from "@/lib/extensions/customization";

export type ConversationLayoutMode = "workspace" | "chat";
export type StatusSurfaceMode = "thread" | "hybrid";

export interface AppSettings {
  sendOnEnter: boolean;
  compactMessages: boolean;
  autoOpenCanvas: boolean;
  instructionProfile: UserInstructionProfile;
  conversationLayout: ConversationLayoutMode;
  showAssistantAvatar: boolean;
  assistantBubbles: boolean;
  contextualActions: boolean;
  focusMode: boolean;
  statusSurface: StatusSurfaceMode;
  /** The bee on the message box, and the snow at the end of the year. */
  showMascot: boolean;
}

export const SETTINGS_KEY = "quill-settings";

export const DEFAULT_SETTINGS: AppSettings = {
  sendOnEnter: true,
  compactMessages: false,
  autoOpenCanvas: true,
  instructionProfile: DEFAULT_USER_PROFILE,
  conversationLayout: "workspace",
  showAssistantAvatar: false,
  assistantBubbles: false,
  contextualActions: true,
  focusMode: false,
  statusSurface: "thread",
  showMascot: true,
};

export function loadAppSettings(): AppSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    const stored = localStorage.getItem(SETTINGS_KEY);
    if (!stored) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(stored) as Partial<AppSettings>;
    // A profile saved before a field existed gets that field's default.
    return { ...DEFAULT_SETTINGS, ...parsed, instructionProfile: normalizeUserProfile(parsed.instructionProfile) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveAppSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    // Browsers send "storage" to the other tabs only: tell this one too, so an open chat applies the change.
    window.dispatchEvent(new StorageEvent("storage", { key: SETTINGS_KEY }));
  } catch {
    // ignore persistence failures in private mode / blocked storage
  }
}
