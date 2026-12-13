/**
 * 玩家个人一键连锁偏好配置
 * 优先级规则：服主/管理员系统总开关拥有最高优先级；
 * 若管理员在系统设置中禁用了某项一键功能，即便玩家个人开启也不会生效。
 */

import type { Player } from "@minecraft/server";
import setting, { type IModules } from "../system/services/setting";

export type OneClickFeatureKey = "treeCut" | "digOre" | "cropHarvest" | "cropPlant";

export interface OneClickFeatureMeta {
  key: OneClickFeatureKey;
  label: string;
  usageHint: string;
  serverSettingKey: Extract<
    IModules,
    "enableTreeCutOneClick" | "enableDigOreOneClick" | "enableCropHarvestOneClick" | "enableCropPlantOneClick"
  >;
  playerPropKey: string;
}

export const ONE_CLICK_FEATURES: readonly OneClickFeatureMeta[] = [
  {
    key: "treeCut",
    label: "一键砍树",
    usageHint: "潜行 + 斧头砍伐相邻原木与树叶",
    serverSettingKey: "enableTreeCutOneClick",
    playerPropKey: "OneClickTreeCutEnabled",
  },
  {
    key: "digOre",
    label: "一键挖矿",
    usageHint: "潜行 + 镐子连锁挖掘相邻矿脉",
    serverSettingKey: "enableDigOreOneClick",
    playerPropKey: "OneClickDigOreEnabled",
  },
  {
    key: "cropHarvest",
    label: "一键收割农作物",
    usageHint: "潜行破坏或剪收成熟农作物时连锁收割",
    serverSettingKey: "enableCropHarvestOneClick",
    playerPropKey: "OneClickCropHarvestEnabled",
  },
  {
    key: "cropPlant",
    label: "一键种植农作物",
    usageHint: "潜行手持种子右键耕地/种植面时连锁播种",
    serverSettingKey: "enableCropPlantOneClick",
    playerPropKey: "OneClickCropPlantEnabled",
  },
];

const FEATURE_MAP = new Map<OneClickFeatureKey, OneClickFeatureMeta>(
  ONE_CLICK_FEATURES.map((meta) => [meta.key, meta])
);

export function getOneClickFeatureMeta(key: OneClickFeatureKey): OneClickFeatureMeta {
  return FEATURE_MAP.get(key)!;
}

/** 管理员是否全局开启该项一键功能 */
export function isOneClickServerEnabled(key: OneClickFeatureKey): boolean {
  const meta = getOneClickFeatureMeta(key);
  return setting.getState(meta.serverSettingKey) === true;
}

/** 获取玩家个人开关偏好（默认开启） */
export function getPlayerOneClickPreference(player: Player, key: OneClickFeatureKey): boolean {
  const meta = getOneClickFeatureMeta(key);
  const value = player.getDynamicProperty(meta.playerPropKey);
  if (typeof value === "boolean") return value;
  if (value === "false") return false;
  return true;
}

/** 保存玩家个人开关偏好 */
export function setPlayerOneClickPreference(player: Player, key: OneClickFeatureKey, enabled: boolean): void {
  const meta = getOneClickFeatureMeta(key);
  player.setDynamicProperty(meta.playerPropKey, enabled);
}

/**
 * 综合判定该玩家此刻是否允许触发指定一键功能：
 * 管理员全局开关优先；仅当管理员允许且玩家个人开启时才返回 true。
 */
export function isOneClickEnabledForPlayer(player: Player, key: OneClickFeatureKey): boolean {
  if (!isOneClickServerEnabled(key)) return false;
  return getPlayerOneClickPreference(player, key);
}
