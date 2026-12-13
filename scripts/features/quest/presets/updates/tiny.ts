import type { QuestChapterDefinition, QuestDefinitionV2, QuestPackDefinition } from "../../domain";
import { distinctCounterGoal, inventoryGoal, milestoneGoal, updateChapter, updatePresetQuest } from "../builders";

const PACK_ID = "preset.update.tiny" as const;
const CONTENT_CAP = "cap.content.minecraft.tiny_takeover.v1";

export const updateTinyChapter: QuestChapterDefinition = updateChapter(PACK_ID, {
  id: "update.tiny",
  title: "萌宠时光",
  description: "为可爱的幼年生物取名、以金色蒲公英留住稚嫩模样，并奏响铜制音符盒的清脆号声。",
  order: 1,
  unlockRule: { type: "always" },
  questIds: [
    "preset.update.tiny.name_tag",
    "preset.update.tiny.name_baby",
    "preset.update.tiny.golden_dandelion",
    "preset.update.tiny.baby_collection",
    "preset.update.tiny.trumpet",
  ],
});

export const updateTinyQuests: QuestDefinitionV2[] = [
  updatePresetQuest(PACK_ID, {
    id: "preset.update.tiny.name_tag",
    title: "镌刻名牌",
    description: "获取并拥有一张命名牌，准备在铁砧上为心爱的伙伴铭刻专属名字。",
    completionMessage: "命名牌已妥善收好，静待写下独特的名字。",
    chapterId: "update.tiny",
    order: 1,
    rarity: "common",
    reliability: "A",
    goals: [inventoryGoal("goal.possess_name_tag", "selector.item.name_tag", 1, "背包中拥有一张命名牌")],
    gold: 100,
    experience: 35,
    requiredCapabilities: [CONTENT_CAP, "cap.snapshot.inventory.v1"],
  }),
  updatePresetQuest(PACK_ID, {
    id: "preset.update.tiny.name_baby",
    title: "赐名幼崽",
    description: "使用刻好名字的命名牌，成功为一只幼年生物赋予独一无二的名字。",
    completionMessage: "小家伙从此有了属于自己的名字，永不迷失。",
    chapterId: "update.tiny",
    order: 2,
    rarity: "rare",
    reliability: "B",
    goals: [milestoneGoal("goal.name_baby_mob", "baby_mob.name_tagged", "成功给一只幼年生物命名")],
    gold: 180,
    experience: 60,
    requiredCapabilities: [CONTENT_CAP, "cap.event.baby_mob.name_tagged.v1"],
    unlockRule: { type: "quest", questId: "preset.update.tiny.name_tag", status: "completed" },
  }),
  updatePresetQuest(PACK_ID, {
    id: "preset.update.tiny.golden_dandelion",
    title: "永驻童真",
    description: "对一只受支持的幼年生物使用金色蒲公英，让它永远保持可爱的幼年形态。",
    completionMessage: "金色微光闪过，这份稚嫩与可爱被定格在时光里。",
    chapterId: "update.tiny",
    order: 3,
    rarity: "epic",
    reliability: "B",
    goals: [
      milestoneGoal("goal.use_golden_dandelion", "golden_dandelion.used_on_baby", "对幼年生物成功使用金色蒲公英"),
    ],
    gold: 300,
    experience: 100,
    requiredCapabilities: [CONTENT_CAP, "cap.event.golden_dandelion.used_on_baby.v1"],
  }),
  updatePresetQuest(PACK_ID, {
    id: "preset.update.tiny.baby_collection",
    title: "百兽幼园",
    description: "在旅途中与 5 种不同的幼年生物产生互动，结识各具特色的小生灵。",
    completionMessage: "已结识五种可爱的幼年生物，牧场充满欢声笑语。",
    chapterId: "update.tiny",
    order: 4,
    rarity: "epic",
    reliability: "B",
    goals: [
      distinctCounterGoal("goal.encounter_baby_species", "baby_mob.encounter", "species", 5, "接触 5 种不同幼年生物"),
    ],
    gold: 350,
    experience: 120,
    requiredCapabilities: [CONTENT_CAP, "cap.event.baby_mob.encounter.v1"],
  }),
  updatePresetQuest(PACK_ID, {
    id: "preset.update.tiny.trumpet",
    title: "铜号清鸣",
    description: "将音符盒安置在铜质方块之上并触发，奏响清亮悦耳的小号音色。",
    completionMessage: "悠扬清脆的号声在耳畔回响。",
    chapterId: "update.tiny",
    order: 5,
    rarity: "rare",
    reliability: "B",
    goals: [milestoneGoal("goal.play_trumpet_note", "note_block.trumpet_played", "让音符盒成功发出一次小号音色")],
    gold: 220,
    experience: 80,
    requiredCapabilities: [CONTENT_CAP, "cap.event.note_block.trumpet_played.v1"],
  }),
];

export const updateTinyPack: QuestPackDefinition = {
  id: PACK_ID,
  version: 1,
  title: "萌宠时光",
  description: "收录幼年生物命名、金色蒲公英与铜制小号等主题任务，由服主按需启用。",
  category: "update",
  defaultEnabled: false,
  releaseState: "active",
  requiredCapabilities: [CONTENT_CAP],
  requiredGameplayExperiments: [],
  chapterIds: [updateTinyChapter.id],
};
