import type { QuestChapterDefinition, QuestDefinitionV2, QuestPackDefinition } from "../../domain";
import { inventoryGoal, milestoneGoal, updateChapter, updatePresetQuest } from "../builders";

const PACK_ID = "preset.update.skies" as const;
const CONTENT_CAP = "cap.content.minecraft.chase_the_skies.v1";

export const updateSkiesChapter: QuestChapterDefinition = updateChapter(PACK_ID, {
  id: "update.skies",
  title: "逐云之旅",
  description: "在水中唤醒干枯恶魂，见证它成长为快乐恶魂，系上缰绳一同翱翔于云海之上。",
  order: 1,
  unlockRule: { type: "always" },
  questIds: [
    "preset.update.skies.dried_ghast",
    "preset.update.skies.revive",
    "preset.update.skies.ghastling",
    "preset.update.skies.happy_ghast",
    "preset.update.skies.harness",
    "preset.update.skies.ride",
  ],
});

export const updateSkiesQuests: QuestDefinitionV2[] = [
  updatePresetQuest(PACK_ID, {
    id: "preset.update.skies.dried_ghast",
    title: "干枯恶魂",
    description: "寻获并拥有一个干枯恶魂方块，它正等待清泉唤醒沉睡的生机。",
    completionMessage: "干枯恶魂已妥善收好，只待浸入清水中复苏。",
    chapterId: "update.skies",
    order: 1,
    rarity: "rare",
    reliability: "A",
    goals: [inventoryGoal("goal.possess_dried_ghast", "selector.item.dried_ghast", 1, "背包中拥有干枯恶魂方块")],
    gold: 180,
    experience: 60,
    requiredCapabilities: [CONTENT_CAP, "cap.snapshot.inventory.v1"],
  }),
  updatePresetQuest(PACK_ID, {
    id: "preset.update.skies.revive",
    title: "清泉复苏",
    description: "将干枯恶魂浸入水中，成功启动它的湿润复苏进程。",
    completionMessage: "水分悄然滋养，干枯恶魂正逐渐重焕生机。",
    chapterId: "update.skies",
    order: 2,
    rarity: "rare",
    reliability: "B",
    goals: [
      milestoneGoal("goal.start_dried_ghast_hydration", "dried_ghast.hydration_started", "启动干枯恶魂水中复苏流程"),
    ],
    gold: 250,
    experience: 90,
    requiredCapabilities: [CONTENT_CAP, "cap.event.dried_ghast.hydration_started.v1"],
    unlockRule: { type: "quest", questId: "preset.update.skies.dried_ghast", status: "completed" },
  }),
  updatePresetQuest(PACK_ID, {
    id: "preset.update.skies.ghastling",
    title: "小恶魂诞生",
    description: "耐心照料浸水复苏的干枯恶魂，成功迎接一只可爱的小恶魂诞生。",
    completionMessage: "小恶魂轻盈浮起，发出了欢快的呼唤。",
    chapterId: "update.skies",
    order: 3,
    rarity: "epic",
    reliability: "B",
    goals: [
      milestoneGoal("goal.spawn_ghastling", "ghastling.spawn_from_dried_ghast", "让复苏链成功生成一只小恶魂", {
        backfillPolicy: "historical",
        evidenceProviderId: "evidence.ghastling.owner",
      }),
    ],
    gold: 300,
    experience: 100,
    requiredCapabilities: [CONTENT_CAP, "cap.event.ghastling.spawn_from_dried_ghast.v1"],
    unlockRule: { type: "quest", questId: "preset.update.skies.revive", status: "completed" },
  }),
  updatePresetQuest(PACK_ID, {
    id: "preset.update.skies.happy_ghast",
    title: "快乐恶魂",
    description: "陪伴你复苏的小恶魂茁壮成长，最终蜕变为友善庞大的快乐恶魂。",
    completionMessage: "快乐恶魂展露笑颜，准备载你飞向高空。",
    chapterId: "update.skies",
    order: 4,
    rarity: "epic",
    reliability: "B",
    goals: [
      milestoneGoal("goal.grow_happy_ghast", "happy_ghast.grow", "让关联的小恶魂成长为快乐恶魂", {
        backfillPolicy: "historical",
        evidenceProviderId: "evidence.happy_ghast.owner",
      }),
    ],
    gold: 500,
    experience: 180,
    requiredCapabilities: [CONTENT_CAP, "cap.event.happy_ghast.grow.v1"],
    unlockRule: { type: "quest", questId: "preset.update.skies.ghastling", status: "completed" },
  }),
  updatePresetQuest(PACK_ID, {
    id: "preset.update.skies.harness",
    title: "云端挽具",
    description: "制作并拥有一副恶魂缰绳，为驾驭快乐恶魂遨游天际做好准备。",
    completionMessage: "恶魂缰绳已备齐，随时可以起飞。",
    chapterId: "update.skies",
    order: 5,
    rarity: "rare",
    reliability: "A",
    goals: [inventoryGoal("goal.possess_harness", "selector.item.happy_ghast_harness", 1, "背包中拥有恶魂缰绳")],
    gold: 220,
    experience: 80,
    requiredCapabilities: [CONTENT_CAP, "cap.snapshot.inventory.v1"],
  }),
  updatePresetQuest(PACK_ID, {
    id: "preset.update.skies.ride",
    title: "御云翱翔",
    description: "为快乐恶魂戴上缰绳并成功骑乘，驾驭它缓缓升入澄澈云端。",
    completionMessage: "乘风破云，整片苍穹尽在眼前。",
    chapterId: "update.skies",
    order: 6,
    rarity: "legendary",
    reliability: "B",
    goals: [
      milestoneGoal("goal.ride_happy_ghast", "player.ride", "成功骑乘一只快乐恶魂", {
        filters: { entity: { op: "eq", value: "minecraft:happy_ghast" } },
      }),
    ],
    gold: 700,
    experience: 260,
    requiredCapabilities: [CONTENT_CAP, "cap.event.player.ride.v1"],
    unlockRule: { type: "quest", questId: "preset.update.skies.happy_ghast", status: "completed" },
  }),
];

export const updateSkiesPack: QuestPackDefinition = {
  id: PACK_ID,
  version: 1,
  title: "逐云之旅",
  description: "收录干枯恶魂复苏、小恶魂养成与快乐恶魂骑乘等主题任务，由服主按需启用。",
  category: "update",
  defaultEnabled: false,
  releaseState: "active",
  requiredCapabilities: [CONTENT_CAP],
  requiredGameplayExperiments: [],
  chapterIds: [updateSkiesChapter.id],
};
