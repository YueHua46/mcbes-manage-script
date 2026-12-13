/**
 * 系统设置服务
 * 完整迁移自 Modules/System/Setting.ts (120行)
 */

import { system } from "@minecraft/server";
import { SystemLog } from "../../../shared/utils/common";
import { Database } from "../../../shared/database/database";

// 导入试玩模式（自动注册事件）
import "./trial-mode";

export type IModules =
  | "player"
  | "land"
  | "wayPoint"
  | "economy"
  | "other"
  | "help"
  | "sm"
  | "setting"
  | "killItem"
  | "killItemAmount"
  | "randomTpRange"
  | "maxLandPerPlayer"
  | "maxLandBlocks"
  | "landSnapshotMaxChunks"
  | "landSnapshotAutoEnabled"
  | "landSnapshotAutoIntervalMinutes"
  | "landSnapshotAutoMaxPerLand"
  | "landSnapshotAutoIncludeEntities"
  | "maxPrivatePointsPerPlayer"
  | "maxPublicPointsPerPlayer"
  | "playerNameColor"
  | "playerChatColor"
  | "trialMode"
  | "trialModeDuration"
  | "randomTeleport"
  | "randomTeleportCost"
  | "backToDeath"
  | "backToDeathCost"
  | "tpaTeleportCost"
  | "waypointTeleportCost"
  | "landTeleportCost"
  | "enableTreeCutOneClick"
  | "enableDigOreOneClick"
  /** 下蹲连锁收割作物（默认开） */
  | "enableCropHarvestOneClick"
  /** 右键楼梯/半砖原生坐下（默认开，基于 1.26.70 startPassengerOfBlock） */
  | "enableBlockSit"
  /** 下蹲一键连锁播种（默认开） */
  | "enableCropPlantOneClick"
  /** 一键挖矿是否连锁破坏黑曜石/哭泣黑曜石（默认开；关闭则仅连锁矿石等，不连锁黑曜石类） */
  | "digOreChainObsidian"
  | "land1BlockPerPrice"
  | "daily_gold_limit"
  | "startingGold"
  | "monsterKillGoldReward"
  /** 怪物击杀金币自定义范围，JSON 对象：实体短 ID -> [最小值, 最大值] */
  | "monsterKillRewardRanges"
  | "deathGoldPenaltyEnabled"
  | "deathGoldPenaltyAmount"
  | "deathGoldPenaltyAllowNegativeBalance"
  | "allowPlayerDisplaySettings"
  | "pvp"
  | "pvpMode"
  | "pvpEnabled"
  /** 关闭 PVP 功能开关前暂存的模式，重新开启时恢复（vanilla/plugin/forced/off） */
  | "pvpSuspendedMode"
  | "pvpSeizeAmount"
  | "pvpMinProtection"
  | "pvpToggleCooldown"
  | "pvpCombatTagDuration"
  | "pvpForcedIgnoreLandProtection"
  | "serverName"
  | "welcomeMessage"
  | "joinPopupAnnouncements"
  | "blacklistEnabled"
  | "behaviorLogEnabled"
  | "behaviorLogMaxEntries"
  | "itemWatchSnapshotMaxEntries"
  | "behaviorLogLocationIntervalSec"
  | "behaviorLogInspectorRadius"
  | "logPlayerJoin"
  | "logPlayerLeave"
  | "logPlayerChat"
  | "logPlayerDeath"
  | "logPvpHit"
  | "logPlaceWater"
  | "logPlaceLava"
  | "logIgniteFire"
  | "logPlaceTnt"
  | "logPlaceEndCrystal"
  | "logSummonWither"
  | "logEnterLand"
  | "logLeaveLand"
  | "logLandBreakAttempt"
  | "logLandPistonAttempt"
  | "logAttackMobInLand"
  | "logOpenChest"
  | "logOpenBarrel"
  | "logOpenShulker"
  | "logOpenOtherContainers"
  | "logLocationSnapshot"
  | "logItemWatchSnapshot"
  | "guild"
  | "guildCreateCost"
  | "guildMaxMembers"
  | "guildTagMaxLen"
  | "guildNameMaxLen"
  | "guildShowTagInChat"
  | "guildShowTagInName"
  | "guildInviteExpireSec"
  | "guildLeaveOnBlacklist"
  | "guildBankOfficerWithdraw"
  | "logGuildEvents"
  | "guildMaxLandsPerGuild"
  | "guildMaxWaypointsPerGuild"
  | "guildTreasuryCostLandCreate"
  | "guildTreasuryCostLandBind"
  | "guildTreasuryCostWaypointCreate"
  /** 创建公会所需累计在线小时数，0 为不限制 */
  | "guildCreateMinOnlineHours"
  /** 悬浮文字系统入口与管理员管理开关 */
  | "floatingText"
  /** 是否允许普通玩家创建和管理自己的悬浮文字 */
  | "floatingTextAllowMembers"
  /** 普通玩家最多可创建的悬浮文字数量 */
  | "floatingTextMaxPerPlayer"
  /** 所有玩家每次创建悬浮文字消耗金币；0 表示免费 */
  | "floatingTextCreateCost"
  /** 假人模拟玩家系统入口与实体维护开关 */
  | "fakePlayer"
  /** 普通玩家最多可创建的假人数量 */
  | "fakePlayerMaxPerPlayer"
  /** 每次创建假人消耗金币；0 表示免费 */
  | "fakePlayerCreateCost"
  /** 复活已死亡的新版模拟玩家消耗金币；0 表示免费 */
  | "fakePlayerReviveCost"
  /** 保留键（兼容旧库）；在线时长不由本键控制，仅「stats」控制数据统计入口 */
  | "onlineTime"
  /** 服务器主菜单「数据统计」入口；子榜单不再单独设开关 */
  | "stats"
  /** 任务系统玩家入口、进度、自动接取与通知总开关 */
  | "quest"
  /** 官方预设任务总开关；关闭后自定义任务仍可运行 */
  | "questPresets"
  /** 全服红包有效时长（小时），过期未领退回发送者 */
  | "redPacketExpiryHours"
  /** 领地内飞行：总开关（默认开） */
  | "landFlightEnabled"
  /** 领地内飞行：飞行中是否按周期扣金币 */
  | "landFlightUseEconomy"
  /** 领地内飞行：扣费周期间隔（秒，字符串存整数） */
  | "landFlightBillingIntervalSec"
  /** 领地内飞行：每个周期扣除金币（字符串存整数） */
  | "landFlightGoldPerInterval"
  /** 领地内飞行：离开领地后宽限秒数（0=立即收回，建议 0～30） */
  | "landFlightLeaveGraceSec"
  /** 领地常显粒子档位：off / low / balanced / high */
  | "landBoundaryParticleLevel"
  /** 普通玩家是否可以使用领地传送；管理员不受此开关限制 */
  | "landTeleportEnabled"
  /** 防刷物品：总开关（功能开关管理；关则所有防刷逻辑与白名单登记不运行） */
  | "antiDupeEnabled"
  /** 防刷物品：禁止收纳袋放入非常规容器（子项，受总开关约束） */
  | "antiDupeBundleRestrictEnabled"
  /** 防刷物品：防刷白名单玩家名（JSON 字符串数组，存储键名历史兼容） */
  | "antiDupeTrustedPlacers";

export type IValueType = boolean | string;
export type SettingChangeListener = (value: IValueType, previousValue: IValueType) => void;

export const defaultSetting = {
  player: true,
  land: true,
  wayPoint: true,
  economy: true,
  other: true,
  help: true,
  sm: true,
  setting: true,
  killItem: true,
  killItemAmount: "1500",
  randomTpRange: "50000",
  maxLandPerPlayer: "5",
  maxLandBlocks: "30000",
  landSnapshotMaxChunks: "10",
  landSnapshotAutoEnabled: false,
  landSnapshotAutoIntervalMinutes: "360",
  landSnapshotAutoMaxPerLand: "3",
  landSnapshotAutoIncludeEntities: false,
  maxPrivatePointsPerPlayer: "10",
  maxPublicPointsPerPlayer: "10",
  playerNameColor: "§f",
  playerChatColor: "§f",
  trialMode: false,
  trialModeDuration: "3600",
  randomTeleport: true,
  randomTeleportCost: "300",
  backToDeath: true,
  backToDeathCost: "200",
  tpaTeleportCost: "50",
  waypointTeleportCost: "100",
  landTeleportCost: "100",
  enableTreeCutOneClick: true,
  enableDigOreOneClick: true,
  enableCropHarvestOneClick: true,
  enableCropPlantOneClick: true,
  enableBlockSit: true,
  digOreChainObsidian: true,
  land1BlockPerPrice: "2",
  daily_gold_limit: "100000",
  startingGold: "500",
  monsterKillGoldReward: true,
  monsterKillRewardRanges: "{}",
  deathGoldPenaltyEnabled: true,
  deathGoldPenaltyAmount: "100",
  deathGoldPenaltyAllowNegativeBalance: false,
  allowPlayerDisplaySettings: true, // 允许玩家编辑名字显示设置
  pvp: true, // PVP系统菜单显示开关
  pvpMode: "vanilla", // PVP模式：vanilla=原版，plugin=插件，forced=强制大乱斗，off=禁止
  pvpEnabled: false, // 旧版兼容开关：true=插件接管模式，false=原版模式
  pvpSuspendedMode: "", // 功能开关关闭前暂存的 pvpMode
  pvpSeizeAmount: "100", // 固定夺取金额
  pvpMinProtection: "100", // 最低金币保护
  pvpToggleCooldown: "30", // 切换冷却时间（秒）
  pvpCombatTagDuration: "30", // 战斗标签持续时间（秒）
  pvpForcedIgnoreLandProtection: false, // 强制大乱斗模式是否无视领地保护，默认关闭
  serverName: "服务器", // 服务器名称
  welcomeMessage:
    "§a欢迎使用苦力怕菜单~\\n§a此插件由 §eYuehua §a制作，B站ID： §e月花zzZ\\n§a管理员请输入命令 §b/tag @s add admin §a来获取苦力怕菜单管理员权限", // 进服欢迎消息
  joinPopupAnnouncements: "[]", // 进服弹窗公告，JSON 字符串数组，最多 5 条
  blacklistEnabled: false, // 黑名单进服前拦截开关（仅 BDS 增强版有效）
  behaviorLogEnabled: true, // 玩家行为日志
  behaviorLogMaxEntries: "20000", // 行为日志最大保留条数
  itemWatchSnapshotMaxEntries: "500", // 物品监控背包快照最大保留条数
  behaviorLogLocationIntervalSec: "60", // 玩家坐标采样间隔（秒）
  behaviorLogInspectorRadius: "3", // 行为日志查询器点击方块时的查询半径
  logPlayerJoin: true,
  logPlayerLeave: true,
  logPlayerChat: true,
  logPlayerDeath: true,
  logPvpHit: false,
  logPlaceWater: true,
  logPlaceLava: true,
  logIgniteFire: true,
  logPlaceTnt: true,
  logPlaceEndCrystal: true,
  logSummonWither: true,
  logEnterLand: true,
  logLeaveLand: true,
  logLandBreakAttempt: true,
  logLandPistonAttempt: true,
  logAttackMobInLand: true,
  logOpenChest: true,
  logOpenBarrel: true,
  logOpenShulker: true,
  logOpenOtherContainers: true,
  logLocationSnapshot: false,
  logItemWatchSnapshot: true,
  guild: true,
  guildCreateCost: "100000",
  guildMaxMembers: "50",
  guildTagMaxLen: "6",
  guildNameMaxLen: "16",
  guildShowTagInChat: true,
  guildShowTagInName: true,
  guildInviteExpireSec: "86400",
  guildLeaveOnBlacklist: true,
  guildBankOfficerWithdraw: true,
  logGuildEvents: true,
  /** 每个公会最多可登记几块公会领地（与个人 maxLandPerPlayer 独立） */
  guildMaxLandsPerGuild: "5",
  /** 每个公会最多可保存多少个公会坐标（不占成员私人路点名额） */
  guildMaxWaypointsPerGuild: "20",
  /** 新建公会领地时从金库扣除（0 为不扣）；不扣领主个人方块费 */
  guildTreasuryCostLandCreate: "10000",
  /** 将已有领地首次登记为公会领地时从金库扣除（0 为不扣） */
  guildTreasuryCostLandBind: "0",
  /** 新增公会坐标时从金库扣除（0 为不扣） */
  guildTreasuryCostWaypointCreate: "0",
  guildCreateMinOnlineHours: "0",
  floatingText: true,
  floatingTextAllowMembers: false,
  floatingTextMaxPerPlayer: "3",
  floatingTextCreateCost: "0",
  fakePlayer: true,
  fakePlayerMaxPerPlayer: "3",
  fakePlayerCreateCost: "0",
  fakePlayerReviveCost: "100",
  onlineTime: true,
  stats: true,
  quest: true,
  questPresets: true,
  /** 红包从发放到过期的小时数（默认 24 小时即 1 天） */
  redPacketExpiryHours: "24",
  /** 领地内飞行（/ability mayfly），默认开启 */
  landFlightEnabled: true,
  /** 飞行中是否按周期扣金币（关闭则领地内飞行不花钱） */
  landFlightUseEconomy: false,
  /** 扣费周期间隔（秒） */
  landFlightBillingIntervalSec: "60",
  /** 每个周期扣除的金币（0 为不扣） */
  landFlightGoldPerInterval: "0",
  /** 离开领地后仍可飞行的宽限秒数；0 表示一出领地立即收回 */
  landFlightLeaveGraceSec: "5",
  /** 默认使用均衡档，保留清晰边界的同时降低扫描频率与渲染距离 */
  landBoundaryParticleLevel: "balanced",
  /** 默认允许普通玩家使用领地传送；关闭后仅管理员可用 */
  landTeleportEnabled: true,
  /** 防刷物品总开关（默认开；仅「功能开关管理」中切换） */
  antiDupeEnabled: true,
  /** 收纳袋防刷：不得放入漏斗/投掷器等（默认开；总开关关则不生效） */
  antiDupeBundleRestrictEnabled: true,
  /** 防刷白名单玩家 JSON，如 ["Steve","Alex"]（键名 antiDupeTrustedPlacers 为兼容保留） */
  antiDupeTrustedPlacers: "[]",
};

export class ServerSetting {
  private db?: Database<IValueType>;
  private readonly pending = new Map<IModules, IValueType>();
  private readonly listeners = new Map<IModules, Set<SettingChangeListener>>();
  private readonly readyListeners = new Set<() => void>();

  constructor() {
    system.run(() => {
      this.db = new Database<IValueType>("setting");
      for (const [module, state] of this.pending) this.db.set(module, state);
      if (this.pending.size > 0) this.db.save();
      this.pending.clear();
      for (const listener of this.readyListeners) listener();
      this.readyListeners.clear();
    });
  }

  turnOn(module: IModules): void {
    console.log(`Turn on ${module}`);
    this.setState(module, true);
  }

  turnOff(module: IModules): void {
    console.log(`Turn off ${module}`);
    this.setState(module, false);
  }

  getState(module: IModules): IValueType {
    if (this.pending.has(module)) return this.pending.get(module)!;
    if (!this.db) return defaultSetting[module];
    if (this.db.get(module) === undefined) {
      this.setState(module, defaultSetting[module]);
    }
    return this.db.get(module);
  }

  setState(module: IModules, state: IValueType): void {
    SystemLog.info(`setState: ${module} = ${state}`);
    const previousValue = this.pending.get(module) ?? this.db?.get(module) ?? defaultSetting[module];
    if (!this.db) {
      this.pending.set(module, state);
    } else {
      this.db.set(module, state);
      this.db.save();
    }
    if (previousValue !== state) {
      for (const listener of this.listeners.get(module) ?? []) listener(state, previousValue);
    }
  }

  subscribe(module: IModules, listener: SettingChangeListener): () => void {
    const listeners = this.listeners.get(module) ?? new Set<SettingChangeListener>();
    listeners.add(listener);
    this.listeners.set(module, listeners);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) this.listeners.delete(module);
    };
  }

  whenReady(listener: () => void): () => void {
    if (this.db) {
      listener();
      return () => undefined;
    }
    this.readyListeners.add(listener);
    return () => this.readyListeners.delete(listener);
  }
}

export default new ServerSetting();
