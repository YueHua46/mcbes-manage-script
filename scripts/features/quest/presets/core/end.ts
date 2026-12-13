import type { QuestChapterDefinition, QuestDefinitionV2 } from "../../domain";
import { coreChapter, corePresetQuest, inventoryGoal, milestoneGoal } from "../builders";

export const coreEndChapter: QuestChapterDefinition = coreChapter({
  id: "core.end",
  title: "终末之战",
  description: "摧毁黑曜石柱上的末地水晶，迎战盘旋天际的末影龙，揭开外岛的帷幕。",
  order: 6,
  unlockRule: { type: "quest", questId: "preset.core.eye.enter_end", status: "completed" },
  questIds: ["preset.core.end.kill_dragon", "preset.core.end.dragon_breath", "preset.core.end.gateway"],
});

export const coreEndQuests: QuestDefinitionV2[] = [
  corePresetQuest({
    id: "preset.core.end.kill_dragon",
    title: "解放末地",
    description: "在末地主岛击败末影龙，终结它对这片维度的统治。",
    completionMessage: "巨龙陨落于虚空之上，终末诗篇为你奏响。",
    chapterId: "core.end",
    order: 1,
    rarity: "legendary",
    reliability: "A",
    goals: [
      milestoneGoal("goal.kill_ender_dragon", "entity.kill", "击败末影龙", {
        filters: { entity: { op: "eq", value: "minecraft:ender_dragon" } },
        evidenceProviderId: "evidence.boss.ender_dragon.kill",
      }),
    ],
    gold: 3000,
    experience: 2000,
    requiredCapabilities: ["cap.event.entity.kill.v1"],
  }),
  corePresetQuest({
    id: "preset.core.end.dragon_breath",
    title: "龙息采集",
    description: "在战斗中用玻璃瓶收集并拥有至少一瓶龙息，用于酿造滞留型药水。",
    completionMessage: "炽烈而神秘的龙息已被妥善封存进玻璃瓶中。",
    chapterId: "core.end",
    order: 2,
    rarity: "rare",
    reliability: "A",
    goals: [inventoryGoal("goal.possess_dragon_breath", "selector.item.dragon_breath", 1, "背包中拥有一瓶龙息")],
    gold: 300,
    experience: 120,
    requiredCapabilities: ["cap.snapshot.inventory.v1"],
  }),
  corePresetQuest({
    id: "preset.core.end.gateway",
    title: "折跃外岛",
    description: "击败末影龙后，穿过末地折跃门前往辽阔的末地外岛。",
    completionMessage: "穿越星光折跃门，末地外岛的奇景尽收眼底。",
    chapterId: "core.end",
    order: 3,
    rarity: "epic",
    reliability: "B",
    goals: [
      milestoneGoal("goal.travel_end_gateway", "player.end_gateway_travel", "通过末地折跃门前往外岛", {
        backfillPolicy: "current_state",
        evidenceProviderId: "evidence.region.end_outer_islands",
      }),
    ],
    gold: 500,
    experience: 180,
    requiredCapabilities: ["cap.event.player.end_gateway_travel.v1"],
    unlockRule: { type: "quest", questId: "preset.core.end.kill_dragon", status: "completed" },
  }),
];
