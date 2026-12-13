import type {
  QuestChapterDefinition,
  QuestDefinitionV2,
  QuestFilter,
  QuestGoalDefinitionV2,
  QuestPackDefinition,
  QuestRewardDefinitionV2,
  QuestRule,
} from "../../domain";
import { QuestPresetRegistry } from "../../catalog/preset-registry";

const DEFINITION_TIMESTAMP = Date.UTC(2026, 7, 24);
const ALWAYS: QuestRule = { type: "always" };

function rewards(gold: number, experience: number): QuestRewardDefinitionV2[] {
  return [
    { id: "reward.gold", action: "add_money", params: { amount: gold } },
    { id: "reward.exp", action: "add_exp", params: { amount: experience } },
  ];
}

function counterGoal(
  id: string,
  eventType: string,
  target: number,
  options: {
    filters?: Record<string, QuestFilter>;
    selectorId?: string;
    aggregation?: "count" | "sum";
    field?: string;
    displayText?: string;
  } = {}
): QuestGoalDefinitionV2 {
  return {
    id,
    displayText: options.displayText,
    semantics: "counter",
    eventType,
    filters: options.filters ?? {},
    selectorId: options.selectorId,
    aggregation: options.aggregation ?? "count",
    field: options.field,
    target,
    backfillPolicy: "none",
  };
}

function snapshotGoal(
  id: string,
  provider: "inventory" | "equipment",
  selectorId: string,
  query?: Record<string, unknown>,
  displayText?: string
): QuestGoalDefinitionV2 {
  return {
    id,
    displayText,
    semantics: "snapshot",
    provider,
    selectorId,
    query,
    target: 1,
    snapshotMode: "current",
  };
}

interface PresetQuestInput {
  id: string;
  title: string;
  description: string;
  chapterId: string;
  order: number;
  rarity: QuestDefinitionV2["rarity"];
  goals: QuestGoalDefinitionV2[];
  rewards: QuestRewardDefinitionV2[];
  unlockRule?: QuestRule;
  unlockEventPolicy?: QuestDefinitionV2["unlockEventPolicy"];
  requiredCapabilities: string[];
}

function quest(input: PresetQuestInput): QuestDefinitionV2 {
  return {
    id: input.id,
    source: "preset",
    definitionVersion: 1,
    title: input.title,
    description: input.description,
    packId: "preset.core",
    chapterId: input.chapterId,
    category: "core",
    order: input.order,
    rarity: input.rarity,
    reliability: "A",
    releaseState: "active",
    scope: "once",
    completeWhen: "all",
    acceptMode: "auto",
    claimMode: "manual",
    enabled: true,
    hidden: false,
    trackWhileHidden: false,
    contributesToProgress: true,
    unlockRule: input.unlockRule ?? ALWAYS,
    unlockEventPolicy: input.unlockEventPolicy ?? "exclude",
    requiredCapabilities: input.requiredCapabilities,
    requiredGameplayExperiments: [],
    goals: input.goals,
    rewards: input.rewards,
    createdAt: DEFINITION_TIMESTAMP,
    updatedAt: DEFINITION_TIMESTAMP,
  };
}

export const coreFirstSlicePack: QuestPackDefinition = {
  id: "preset.core",
  version: 1,
  title: "主线征程",
  description: "从荒野求生起步，一路深入矿脉、下界与末地，完整见证你的冒险历程。",
  category: "core",
  defaultEnabled: true,
  releaseState: "active",
  requiredCapabilities: [],
  requiredGameplayExperiments: [],
  chapterIds: ["core.survival", "core.mining", "core.nether"],
};

export const coreFirstSliceChapters: QuestChapterDefinition[] = [
  {
    id: "core.survival",
    packId: "preset.core",
    title: "初入荒野",
    description: "收集木材、打造工具与熔炉，在第一个夜晚降临前站稳脚跟。",
    order: 1,
    releaseState: "active",
    unlockRule: ALWAYS,
    questIds: [
      "preset.core.survival.first_log",
      "preset.core.survival.crafting_table",
      "preset.core.survival.stone_pickaxe",
      "preset.core.survival.furnace",
    ],
    progressPolicy: { includeHidden: false, includeUnavailable: false },
  },
  {
    id: "core.mining",
    packId: "preset.core",
    title: "深入矿脉",
    description: "向地底进发，冶炼铁器、铸造盔甲，寻找深层矿脉中的珍贵钻石。",
    order: 2,
    releaseState: "active",
    unlockRule: {
      type: "any",
      rules: [
        { type: "quest", questId: "preset.core.survival.stone_pickaxe", status: "completed" },
        { type: "fact", factId: "fact.item.iron_ingot", operator: "gte", value: 1 },
      ],
    },
    questIds: [
      "preset.core.mining.iron_ingots",
      "preset.core.mining.iron_pickaxe",
      "preset.core.mining.full_iron_armor",
      "preset.core.mining.first_diamond",
      "preset.core.mining.diamond_pickaxe",
      "preset.core.mining.obsidian",
    ],
    progressPolicy: { includeHidden: false, includeUnavailable: false },
  },
  {
    id: "core.nether",
    packId: "preset.core",
    title: "炽热下界",
    description: "点亮黑曜石传送门，踏入熔岩与要塞交织的下界维度。",
    order: 4,
    releaseState: "active",
    unlockRule: {
      type: "any",
      rules: [
        { type: "quest", questId: "preset.core.mining.obsidian", status: "completed" },
        { type: "fact", factId: "fact.dimension.nether.entered", operator: "eq", value: true },
      ],
    },
    questIds: ["preset.core.nether.enter", "preset.core.nether.blaze_hunter"],
    progressPolicy: { includeHidden: false, includeUnavailable: false },
  },
];

export const coreFirstSliceQuests: QuestDefinitionV2[] = [
  quest({
    id: "preset.core.survival.first_log",
    title: "初识原木",
    description: "采集并获得 4 块任意原木，迈出荒野生存的第一步。",
    chapterId: "core.survival",
    order: 1,
    rarity: "common",
    goals: [
      counterGoal("goal.obtain_logs", "item.obtain", 4, {
        selectorId: "selector.item.logs",
        aggregation: "sum",
        field: "amount",
        displayText: "收集任意原木",
      }),
    ],
    rewards: rewards(40, 10),
    requiredCapabilities: ["cap.event.item.obtain.v1"],
  }),
  quest({
    id: "preset.core.survival.crafting_table",
    title: "匠人之始",
    description: "制作并拥有一个工作台，解锁更多工具与建材的合成配方。",
    chapterId: "core.survival",
    order: 2,
    rarity: "common",
    goals: [
      snapshotGoal(
        "goal.possess_crafting_table",
        "inventory",
        "selector.item.crafting_table",
        undefined,
        "背包中拥有工作台"
      ),
    ],
    rewards: rewards(30, 10),
    requiredCapabilities: ["cap.snapshot.inventory.v1"],
  }),
  quest({
    id: "preset.core.survival.stone_pickaxe",
    title: "石器时代",
    description: "制作并拥有一把石镐，开始采集更坚硬的岩石与矿物。",
    chapterId: "core.survival",
    order: 3,
    rarity: "common",
    goals: [
      snapshotGoal(
        "goal.possess_stone_pickaxe",
        "inventory",
        "selector.item.stone_pickaxe",
        undefined,
        "背包中拥有石镐"
      ),
    ],
    rewards: rewards(50, 15),
    requiredCapabilities: ["cap.snapshot.inventory.v1"],
  }),
  quest({
    id: "preset.core.survival.furnace",
    title: "炉火初燃",
    description: "制作并拥有一座熔炉，用于烧制食物与冶炼金属矿石。",
    chapterId: "core.survival",
    order: 4,
    rarity: "common",
    goals: [snapshotGoal("goal.possess_furnace", "inventory", "selector.item.furnace", undefined, "背包中拥有熔炉")],
    rewards: rewards(50, 15),
    requiredCapabilities: ["cap.snapshot.inventory.v1"],
  }),
  quest({
    id: "preset.core.mining.iron_ingots",
    title: "冶炼生铁",
    description: "累计获得 16 个铁锭，为升级工具与防具储备基础金属。",
    chapterId: "core.mining",
    order: 1,
    rarity: "common",
    goals: [
      {
        id: "goal.obtain_iron_ingots",
        displayText: "累计获得铁锭",
        semantics: "counter",
        eventType: "item.obtain",
        filters: { item: { op: "eq", value: "minecraft:iron_ingot" } },
        aggregation: "sum",
        field: "amount",
        target: 16,
        backfillPolicy: "none",
      },
    ],
    rewards: rewards(80, 25),
    unlockEventPolicy: "include_once",
    requiredCapabilities: ["cap.event.item.obtain.v1"],
  }),
  quest({
    id: "preset.core.mining.iron_pickaxe",
    title: "铁器开矿",
    description: "制作并拥有一把铁镐，获得开采金矿、红石与钻石的能力。",
    chapterId: "core.mining",
    order: 2,
    rarity: "common",
    goals: [
      snapshotGoal("goal.possess_iron_pickaxe", "inventory", "selector.item.iron_pickaxe", undefined, "背包中拥有铁镐"),
    ],
    rewards: rewards(70, 20),
    requiredCapabilities: ["cap.snapshot.inventory.v1"],
  }),
  quest({
    id: "preset.core.mining.full_iron_armor",
    title: "全副武装",
    description: "同时穿戴全套铁质盔甲（头盔、胸甲、护腿与靴子），稳固自身防护。",
    chapterId: "core.mining",
    order: 3,
    rarity: "rare",
    goals: [
      snapshotGoal(
        "goal.equip_iron_helmet",
        "equipment",
        "selector.equipment.iron_helmet",
        { slot: "Head" },
        "穿上铁头盔"
      ),
      snapshotGoal(
        "goal.equip_iron_chestplate",
        "equipment",
        "selector.equipment.iron_chestplate",
        {
          slot: "Chest",
        },
        "穿上铁胸甲"
      ),
      snapshotGoal(
        "goal.equip_iron_leggings",
        "equipment",
        "selector.equipment.iron_leggings",
        { slot: "Legs" },
        "穿上铁护腿"
      ),
      snapshotGoal(
        "goal.equip_iron_boots",
        "equipment",
        "selector.equipment.iron_boots",
        { slot: "Feet" },
        "穿上铁靴子"
      ),
    ],
    rewards: rewards(180, 60),
    requiredCapabilities: ["cap.snapshot.equipment.v1"],
  }),
  quest({
    id: "preset.core.mining.first_diamond",
    title: "深层微光",
    description: "在矿洞深处获得你的第一颗钻石，正式步入高阶装备阶段。",
    chapterId: "core.mining",
    order: 4,
    rarity: "rare",
    goals: [
      {
        id: "goal.obtain_first_diamond",
        displayText: "获得钻石",
        semantics: "counter",
        eventType: "item.obtain",
        filters: { item: { op: "eq", value: "minecraft:diamond" } },
        aggregation: "sum",
        field: "amount",
        target: 1,
        backfillPolicy: "none",
      },
    ],
    rewards: rewards(150, 60),
    requiredCapabilities: ["cap.event.item.obtain.v1"],
  }),
  quest({
    id: "preset.core.mining.diamond_pickaxe",
    title: "钻石之锋",
    description: "制作并拥有一把钻石镐，足以开采最坚硬的黑曜石。",
    chapterId: "core.mining",
    order: 5,
    rarity: "rare",
    goals: [
      snapshotGoal(
        "goal.possess_diamond_pickaxe",
        "inventory",
        "selector.item.diamond_pickaxe",
        undefined,
        "背包中拥有钻石镐"
      ),
    ],
    rewards: rewards(180, 70),
    unlockRule: { type: "quest", questId: "preset.core.mining.first_diamond", status: "completed" },
    requiredCapabilities: ["cap.snapshot.inventory.v1"],
  }),
  quest({
    id: "preset.core.mining.obsidian",
    title: "黑曜之门",
    description: "累计开采并获得 10 块黑曜石，集齐搭建下界传送门所需的材料。",
    chapterId: "core.mining",
    order: 6,
    rarity: "rare",
    goals: [
      {
        id: "goal.obtain_obsidian",
        displayText: "累计获得黑曜石",
        semantics: "counter",
        eventType: "item.obtain",
        filters: { item: { op: "eq", value: "minecraft:obsidian" } },
        aggregation: "sum",
        field: "amount",
        target: 10,
        backfillPolicy: "none",
      },
    ],
    rewards: rewards(200, 80),
    unlockRule: { type: "quest", questId: "preset.core.mining.diamond_pickaxe", status: "completed" },
    requiredCapabilities: ["cap.event.item.obtain.v1"],
  }),
  quest({
    id: "preset.core.nether.enter",
    title: "初入下界",
    description: "穿越下界传送门，首次踏足炽热危险的下界维度。",
    chapterId: "core.nether",
    order: 1,
    rarity: "rare",
    goals: [
      {
        id: "goal.enter_nether",
        displayText: "进入下界一次",
        semantics: "milestone",
        eventType: "player.dimension_enter",
        filters: { dimension: { op: "eq", value: "nether" } },
        backfillPolicy: "current_state",
      },
    ],
    rewards: rewards(250, 100),
    unlockEventPolicy: "include_once",
    requiredCapabilities: ["cap.event.player.dimension_enter.v1"],
  }),
  quest({
    id: "preset.core.nether.blaze_hunter",
    title: "烈焰猎手",
    description: "在下界要塞中击败 5 只烈焰人，夺取通往下一阶段的火焰之力。",
    chapterId: "core.nether",
    order: 2,
    rarity: "rare",
    goals: [
      {
        id: "goal.kill_blazes",
        displayText: "击杀烈焰人",
        semantics: "counter",
        eventType: "entity.kill",
        filters: { entity: { op: "eq", value: "minecraft:blaze" } },
        aggregation: "count",
        target: 5,
        backfillPolicy: "none",
      },
    ],
    rewards: rewards(200, 80),
    unlockRule: { type: "quest", questId: "preset.core.nether.enter", status: "completed" },
    requiredCapabilities: ["cap.event.entity.kill.v1"],
  }),
];

export function registerCoreFirstSlice(registry: QuestPresetRegistry): void {
  registry.registerPack(coreFirstSlicePack);
  coreFirstSliceChapters.forEach((chapter) => registry.registerChapter(chapter));
  coreFirstSliceQuests.forEach((definition) => registry.registerQuest(definition));
}
