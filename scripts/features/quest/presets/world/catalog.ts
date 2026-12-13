import type { QuestChapterDefinition, QuestDefinitionV2, QuestPackDefinition } from "../../domain";
import { worldArchaeologyChapter, worldArchaeologyQuests } from "./archaeology";
import { worldDeepdarkChapter, worldDeepdarkQuests } from "./deepdark";
import { worldFarmChapter, worldFarmQuests } from "./farm";
import { worldOceanChapter, worldOceanQuests } from "./ocean";
import { worldPaleGardenChapter, worldPaleGardenQuests } from "./pale-garden";
import { worldRedstoneChapter, worldRedstoneQuests } from "./redstone";
import { worldTrialsChapter, worldTrialsQuests } from "./trials";
import { worldVillageChapter, worldVillageQuests } from "./village";

export const worldPresetChapters: QuestChapterDefinition[] = [
  worldVillageChapter,
  worldOceanChapter,
  worldArchaeologyChapter,
  worldDeepdarkChapter,
  worldTrialsChapter,
  worldFarmChapter,
  worldRedstoneChapter,
  worldPaleGardenChapter,
];

export const worldPresetPack: QuestPackDefinition = {
  id: "preset.world",
  version: 1,
  title: "世界探索",
  description: "涵盖村庄、海洋、考古、深暗之域、试炼密室、农牧与红石等多元支线，自由开启你的探索之旅。",
  category: "world",
  defaultEnabled: false,
  releaseState: "active",
  requiredCapabilities: [],
  requiredGameplayExperiments: [],
  chapterIds: worldPresetChapters.map((chapter) => chapter.id),
};

export const worldPresetQuests: QuestDefinitionV2[] = [
  ...worldVillageQuests,
  ...worldOceanQuests,
  ...worldArchaeologyQuests,
  ...worldDeepdarkQuests,
  ...worldTrialsQuests,
  ...worldFarmQuests,
  ...worldRedstoneQuests,
  ...worldPaleGardenQuests,
];
