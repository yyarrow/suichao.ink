import type { BuiltinFontKey, CopybookDoc, GridKey, ThemeKey } from "./types";

export const BRAND = {
  name: "随抄帖",
  enMark: "SUICHAO",
  slogan: "所爱皆可临",
  topKanji: "随",
  bottomKanji: "帖",
  sealKanji: "随",
  domain: "suichao.warmbeing.com",
} as const;

export const PRESET_DOCS: CopybookDoc[] = [
  {
    id: "lesson",
    category: "教案",
    title: "背影 · 教学设计",
    specimenText: "反复朗读课文，抓住",
    recommendedGrid: "mi",
    recommendedCols: 12,
    recommendedFont: "kaishu",
    rawWithNoise:
      "第 3 页 / 共 12 页\n" +
      "一、教学目标：反复朗读课文，抓住人物在特定环境下的动作细节，体味父子之间深沉克制的亲情。\n" +
      "二、教学重点：精读望父买橘一段，圈画攀、缩、倾等动词，感受朴素白描背后直抵人心的力量。\n" +
      "三、板书思路：祸不单行引背影，车站送别刻背影，别后思念忆背影，以静制动，于无声处见深情。\n" +
      "— 教案备课本 —",
    content:
      "一、教学目标：反复朗读课文，抓住人物在特定环境下的动作细节，体味父子之间深沉克制的亲情。\n" +
      "二、教学重点：精读望父买橘一段，圈画攀、缩、倾等动词，感受朴素白描背后直抵人心的力量。\n" +
      "三、板书思路：祸不单行引背影，车站送别刻背影，别后思念忆背影，以静制动，于无声处见深情。",
    updatedAt: "示例",
  },
  {
    id: "civil",
    category: "考公",
    title: "以实干笃行书写时代答卷",
    specimenText: "大道至简，实干为要",
    recommendedGrid: "shenlun",
    recommendedCols: 20,
    recommendedFont: "xingkai",
    rawWithNoise:
      "人民日报评论精选 P.42\n" +
      "大道至简，实干为要。基层治理千头万绪，唯有把群众的急难愁盼放在心上，沉下身子察实情、出实招、求实效，方能把宏伟蓝图一步步化为美好现实。\n" +
      "青年干部当摒弃浮躁之气，涵养功成不必在我的境界与功成必定有我的担当，在平凡岗位上久久为功，以清醒头脑应对变局，以扎实作风赢得民心，让青春在为民服务的火热实践中绽放光彩。",
    content:
      "大道至简，实干为要。基层治理千头万绪，唯有把群众的急难愁盼放在心上，沉下身子察实情、出实招、求实效，方能把宏伟蓝图一步步化为美好现实。\n" +
      "青年干部当摒弃浮躁之气，涵养功成不必在我的境界与功成必定有我的担当，在平凡岗位上久久为功，以清醒头脑应对变局，以扎实作风赢得民心，让青春在为民服务的火热实践中绽放光彩。",
    updatedAt: "示例",
  },
  {
    id: "poem",
    category: "古诗",
    title: "山居秋暝",
    specimenText: "空山新雨后，天气晚",
    recommendedGrid: "mi",
    recommendedCols: 10,
    recommendedFont: "maoken",
    rawWithNoise:
      "部编版五年级上册 第 98 页\n" +
      "空山新雨后，天气晚来秋。明月松间照，清泉石上流。竹喧归浣女，莲动下渔舟。随意春芳歇，王孙自可留。\n" +
      "重点生字：暝、喧、浣、莲、歇、榆、畔、聒、碎、旷。",
    content:
      "空山新雨后，天气晚来秋。明月松间照，清泉石上流。竹喧归浣女，莲动下渔舟。随意春芳歇，王孙自可留。\n" +
      "重点生字：暝、喧、浣、莲、歇、榆、畔、聒、碎、旷。",
    updatedAt: "示例",
  },
];

export const PHONE_PUSH_SAMPLE: Omit<CopybookDoc, "id"> = {
  category: "实拍",
  title: "历史课板书提纲",
  recommendedGrid: "mi",
  recommendedCols: 12,
  recommendedFont: "kaishu",
  content:
    "贞观之治核心举措：政治上完善三省六部制，明确职权、互相牵制；经济上轻徭薄赋，劝课农桑；用人上唯才是举，虚心纳谏。\n" +
    "课堂小结：居安思危，戒奢以俭，水能载舟亦能覆舟，民本思想是盛世长治久安的根基。",
  updatedAt: "刚刚",
};

export const THEME_CONFIG: Record<ThemeKey, { label: string; desc: string }> = {
  feibai: { label: "素白", desc: "画廊素白 · 纯粹炭墨" },
  zhusi: { label: "朱丝", desc: "象牙宣笺 · 朱丝栏" },
  songke: { label: "宋刻", desc: "古籍竹纸 · 乌丝鱼尾" },
  celadon: { label: "青瓷", desc: "矿石灰宣 · 竹青色带" },
  songyan: { label: "松烟", desc: "深夜黛蓝 · 泥金格线" },
};

export const FONT_CONFIG: Record<
  BuiltinFontKey,
  { label: string; shortLabel: string; fontName: string; family: string }
> = {
  kaishu: {
    label: "张清平硬笔楷",
    shortLabel: "硬笔楷",
    fontName: "ZhangQingPingKai",
    family: '"ZhangQingPingKai", "Kaiti SC", serif',
  },
  xingkai: {
    label: "张清平硬笔行",
    shortLabel: "硬笔行",
    fontName: "ZhangQingPingXing",
    family: '"ZhangQingPingXing", "Kaiti SC", cursive',
  },
  maoken: {
    label: "猫啃硬笔楷",
    shortLabel: "猫啃楷",
    fontName: "MaokenYingBiKai",
    family: '"MaokenYingBiKai", "Kaiti SC", serif',
  },
};

export const GRID_LABELS: Record<GridKey, string> = {
  mi: "米字格",
  tian: "田字格",
  hui: "回宫格",
  shenlun: "申论格",
};

export const CHAR_GUIDES: Record<string, { tags: string[]; tip: string }> = {
  攀: {
    tags: ["上下结构", "重心稳固"],
    tip: "上部左右对称略紧凑，中部「大」字撇捺沿米字格斜线舒展如盖，下部「手」弯钩居竖中线托稳全字。",
  },
  影: {
    tags: ["左右结构", "左紧右展"],
    tip: "左部「景」居左半格、竖画挺直，右侧三撇由短到长、间距匀称，末撇顺左下斜线拉出。",
  },
  实: {
    tags: ["上下结构", "宝盖舒展"],
    tip: "宝盖头点居竖中线上端，两短点上下呼应，底部左撇右长点分立下两格稳住重心。",
  },
  干: {
    tags: ["独体字", "中竖挺拔"],
    tip: "上横短、下横长且压横中线略抗肩，悬针竖沿竖中线笔直垂落，切忌歪斜。",
  },
  教: {
    tags: ["左右结构", "穿插呼应"],
    tip: "左部「孝」横画紧凑、子字横变提向右上扬，右侧反文旁撇捺交叉舒展，左右高低错落。",
  },
  目: {
    tags: ["独体字", "瘦长端正"],
    tip: "两竖左右对称垂直居中，内部三横等距且略向右上方抗肩，左连右不连或轻接。",
  },
  标: {
    tags: ["左右结构", "左窄右宽"],
    tip: "木字旁竖画直挺、捺变点礼让右部，「示」字上短横、下长横居横中线，竖钩垂直居中。",
  },
  秋: {
    tags: ["左右结构", "左让右伸"],
    tip: "「禾」旁捺变短点收于竖中线左侧，「火」字长撇穿插向左下伸展，右捺舒展带锋。",
  },
  明: {
    tags: ["左右结构", "左小右大"],
    tip: "「日」字偏上收窄居左上格，「月」字高挑舒展，两横偏上留出下方空间。",
  },
  清: {
    tags: ["左右结构", "左窄右宽"],
    tip: "三点水呈弧形呼应，右部「青」三横等距且中横最短，月字底垂直端正立于右半格。",
  },
};

export const PUNCT_REGEX = /^[，。、；：！？“”‘’（）《》【】—…·,.!?;:()[\]]$/;

export function countValidChars(text: string): number {
  return (text || "").replace(/\s+/g, "").length;
}

export function cleanNoiseText(raw: string): string {
  return raw
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^(第\s*\d+\s*页|—.*—|P\.\d+|.*第\s*\d+\s*页$)/.test(l))
    .join("\n");
}
