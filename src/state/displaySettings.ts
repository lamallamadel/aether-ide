/** How the editor looks, kept on this machine from one window to the next. */
const STORAGE_KEY = 'aether-ide.display'

export const DEFAULT_DISPLAY = {
  editorFontSizePx: 14,
  editorWordWrap: false,
  editorMinimap: true,
  editorTheme: 'Aether',
  editorFontFamily: 'JetBrains Mono',
  ideThemeColor: 'purple',
}
export type DisplaySettings = typeof DEFAULT_DISPLAY

const KEYS = Object.keys(DEFAULT_DISPLAY) as Array<keyof DisplaySettings>

const usable = (key: keyof DisplaySettings, value: unknown) =>
  typeof value === typeof DEFAULT_DISPLAY[key] && (typeof value !== 'number' || (value >= 8 && value <= 72))

const chosen = (from: object): DisplaySettings =>
  Object.fromEntries(
    KEYS.map((key) => {
      const value = (from as Record<string, unknown>)[key]
      return [key, usable(key, value) ? value : DEFAULT_DISPLAY[key]]
    })
  ) as DisplaySettings

export function storedDisplay(): DisplaySettings {
  try {
    return chosen(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {})
  } catch {
    return DEFAULT_DISPLAY
  }
}

export function keepDisplay(now: DisplaySettings, before: DisplaySettings) {
  if (KEYS.every((key) => now[key] === before[key])) return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(chosen(now)))
  } catch {
    // Without storage, the settings last until the window closes.
  }
}
