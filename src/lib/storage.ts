import type { CopybookDoc, FontKey, GridKey, GridStrength, RowsPerPageSetting, ThemeKey } from "./types";

const DOCS_KEY = "suichao:docs:v1";
const PREFS_KEY = "suichao:prefs:v1";
const SYNC_CODE_KEY = "suichao:desk-code:v1";

export interface StoredPrefs {
  theme: ThemeKey;
  grid: GridKey;
  gridStrength: GridStrength;
  font: Exclude<FontKey, "custom">;
  opacity: number;
  cols: number;
  rowsPerPage: RowsPerPageSetting;
  indent: boolean;
}

export function loadStoredDocs(): CopybookDoc[] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(DOCS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    return parsed as CopybookDoc[];
  } catch {
    return null;
  }
}

export function saveStoredDocs(docs: CopybookDoc[]): void {
  if (typeof window === "undefined") return;
  try {
    // Cap at 30 recent docs to keep localStorage lightweight
    window.localStorage.setItem(DOCS_KEY, JSON.stringify(docs.slice(0, 30)));
  } catch {
    // Ignore quota errors in private browsing
  }
}

export function loadStoredPrefs(): Partial<StoredPrefs> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Partial<StoredPrefs>;
  } catch {
    return null;
  }
}

export function saveStoredPrefs(prefs: StoredPrefs): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota errors
  }
}

export function getOrCreateDeskSyncCode(): string {
  if (typeof window === "undefined") return "7392";
  try {
    const existing = window.localStorage.getItem(SYNC_CODE_KEY);
    if (existing && /^\d{4}$/.test(existing)) return existing;
    const next = String(1000 + Math.floor(Math.random() * 9000));
    window.localStorage.setItem(SYNC_CODE_KEY, next);
    return next;
  } catch {
    return String(1000 + Math.floor(Math.random() * 9000));
  }
}
