export type ThemeKey = "feibai" | "zhusi" | "songke" | "celadon" | "songyan";
export type FontKey = "kaishu" | "xingkai" | "maoken" | "custom";
export type BuiltinFontKey = Exclude<FontKey, "custom">;
export type GridKey = "mi" | "tian" | "hui" | "shenlun";
export type GridStrength = "soft" | "standard" | "bold";
export type RowsPerPageSetting = "auto" | number;

export interface CopybookDoc {
  id: string;
  category: string;
  title: string;
  content: string;
  specimenText?: string;
  rawWithNoise?: string;
  recommendedGrid?: GridKey;
  recommendedCols?: number;
  recommendedFont?: BuiltinFontKey;
  updatedAt: string;
}

export interface SyncPayload {
  code: string;
  title: string;
  content: string;
  category: string;
  grid?: GridKey;
  cols?: number;
  font?: BuiltinFontKey;
  indent?: boolean;
  createdAt: number;
}

export interface OcrApiResponse {
  title: string;
  text: string;
  rawText: string;
  recommendedGrid: GridKey;
  recommendedCols: number;
  recommendedFont: BuiltinFontKey;
  fallback?: boolean;
  notice?: string;
}
