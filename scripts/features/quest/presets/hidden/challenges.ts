import type { QuestChapterDefinition, QuestDefinitionV2, QuestPackDefinition } from "../../domain";
import { counterGoal, hiddenChapter, hiddenPresetQuest, milestoneGoal } from "../builders";

export const hiddenChallengesChapter: QuestChapterDefinition = hiddenChapter({
  id: "hidden.challenges",
  title: "隐秘壮举",
  description: "记录冒险旅途中鲜为人知的传奇壮举，完成前保持神秘，不计入主线进度。",
  order: 1,
  unlockRule: { type: "always" },
  questIds: [
    "preset.hidden.warden",
    "preset.hidden.dragon_again",
    "preset.hidden.mace_smash",
    "preset.hidden.happy_ghast_party",
    "preset.hidden.elytra_distance",
  ],
});

export const hiddenChallengeQuests: QuestDefinitionV2[] = [
  hiddenPresetQuest({
    id: "preset.hidden.warden",
    title: "深暗斩魔",
    description: "直面深暗之域的恐怖守卫，亲手击败一只监守者。",
    completionMessage: "幽暗深处的霸主终于倒下，唯有无畏者能见证此刻。",
    chapterId: "hidden.challenges",
    order: 1,
    rarity: "legendary",
    reliability: "A",
    goals: [
      milestoneGoal("goal.kill_warden", "entity.kill", "亲手击败一只监守者", {
        filters: { entity: { op: "eq", value: "minecraft:warden" } },
      }),
    ],
    gold: 1500,
    experience: 800,
    requiredCapabilities: ["cap.event.entity.kill.v1"],
  }),
  hiddenPresetQuest({
    id: "preset.hidden.dragon_again",
    title: "再临终末",
    description: "重塑末地水晶唤醒巨龙，累计两次亲手击败末影龙。",
    completionMessage: "再度斩落末影龙，终末之巅已印刻你的传奇。",
    chapterId: "hidden.challenges",
    order: 2,
    rarity: "legendary",
    reliability: "B",
    goals: [
      counterGoal("goal.kill_ender_dragon_twice", "entity.kill", 2, "累计击败末影龙两次", {
        filters: { entity: { op: "eq", value: "minecraft:ender_dragon" } },
        selectorId: "selector.counter.boss_kill_count",
        backfillPolicy: "historical",
      }),
    ],
    gold: 1200,
    experience: 600,
    requiredCapabilities: ["cap.event.entity.kill.v1", "cap.aggregate.boss_kill_count.v1"],
    unlockRule: { type: "quest", questId: "preset.core.end.kill_dragon", status: "completed" },
  }),
  hiddenPresetQuest({
    id: "preset.hidden.mace_smash",
    title: "雷霆重击",
    description: "手持重锤从高空俯冲而下，对目标完成一次极具威力的高坠猛击。",
    completionMessage: "自天穹倾泻的雷霆一击，足以震撼大地。",
    chapterId: "hidden.challenges",
    order: 3,
    rarity: "epic",
    reliability: "C",
    goals: [milestoneGoal("goal.complete_mace_high_fall_hit", "mace.high_fall_hit", "完成一次达标的重锤高坠攻击")],
    gold: 800,
    experience: 300,
    requiredCapabilities: ["cap.challenge.mace.high_fall_hit.v1"],
    unlockRule: { type: "quest", questId: "preset.world.trials.mace", status: "completed" },
  }),
  hiddenPresetQuest({
    id: "preset.hidden.happy_ghast_party",
    title: "云端同行",
    description: "与伙伴一同乘上同一只快乐恶魂，达成四名玩家同时共乘遨游天际。",
    completionMessage: "四人同乘快乐恶魂掠过云海，这趟旅程热闹非凡。",
    chapterId: "hidden.challenges",
    order: 4,
    rarity: "epic",
    reliability: "B",
    goals: [
      milestoneGoal("goal.fill_happy_ghast_passengers", "happy_ghast.passenger_count", "让快乐恶魂同时承载四名玩家", {
        filters: { passengerCount: { op: "gte", value: 4 } },
      }),
    ],
    gold: 800,
    experience: 300,
    requiredCapabilities: ["cap.content.minecraft.chase_the_skies.v1", "cap.challenge.happy_ghast.passenger_count.v1"],
    unlockRule: { type: "quest", questId: "preset.update.skies.ride", status: "completed" },
  }),
  hiddenPresetQuest({
    id: "preset.hidden.elytra_distance",
    title: "万里巡空",
    description: "装备鞘翅翱翔天际，累计滑翔飞行距离达到 10,000 格。",
    completionMessage: "累计飞行跨越万里山河，整片天空皆是你的航道。",
    chapterId: "hidden.challenges",
    order: 5,
    rarity: "legendary",
    reliability: "B",
    goals: [
      counterGoal("goal.glide_ten_thousand_blocks", "elytra.distance", 10000, "解锁后累计鞘翅飞行一万格", {
        aggregation: "sum",
        field: "distance",
      }),
    ],
    gold: 1000,
    experience: 400,
    requiredCapabilities: ["cap.event.elytra.distance.v1"],
    unlockRule: { type: "quest", questId: "preset.core.endcity.elytra", status: "completed" },
  }),
];

export const hiddenChallengesPack: QuestPackDefinition = {
  id: "preset.hidden",
  version: 1,
  title: "隐藏成就",
  description: "静默记录高难与稀有壮举，达成时自动揭晓，不计入主线完成度。",
  category: "hidden",
  defaultEnabled: true,
  releaseState: "active",
  requiredCapabilities: [],
  requiredGameplayExperiments: [],
  chapterIds: [hiddenChallengesChapter.id],
};
