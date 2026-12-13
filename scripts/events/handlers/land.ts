/**
 * 领地相关事件处理器
 * 完整迁移自 Modules/Land/Event.ts (504行)
 */

import {
  world,
  system,
  Entity,
  Player,
  BlockVolume,
  EntityEquippableComponent,
  EquipmentSlot,
  EntityDamageCause,
  StructureSaveMode,
  BlockPistonState,
  type Dimension,
  type BlockPistonComponent,
  type EntityItemComponent,
} from "@minecraft/server";
import { eventRegistry } from "../registry";
import { color } from "../../shared/utils/color";
import { debounce, isAdmin, SystemLog } from "../../shared/utils/common";
import landManager from "../../features/land/services/land-manager";
import landParticle, {
  type LandSelectionGuideInfo,
  type LandSelectionOverlapInfo,
} from "../../features/land/services/land-particle";
import {
  selectNearestBoundaryCandidates,
  type BoundaryDetail,
} from "../../features/land/services/land-boundary-render-plan";
import { FRAME_PROFILES, FRAME_REFRESH_TICKS } from "../../features/land/services/land-boundary-frame";
import { useNotify } from "../../shared/hooks";
import { MinecraftBlockTypes } from "@minecraft/vanilla-data";
import type { ILand, Vector3 } from "../../core/types";
import { guildFacade } from "../../features/guild/services/guild-facade";
import behaviorLog from "../../features/behavior-log/services/behavior-log";
import { subscribePreviewEvent } from "../../features/platform/sapi-capabilities";
import { taskScheduler } from "../../features/platform/scheduler";
import setting from "../../features/system/services/setting";
import economic from "../../features/economic/services/economic";
import PlayerSetting from "../../features/player/services/player-settings";
import { getOnlineRealPlayers } from "../../shared/utils/online-players";
import { findDeniedPistonMove } from "../../features/land/services/piston-boundary-policy";
import {
  PISTON_FACING_DIRECTIONS,
  planPistonMovement,
  type PistonBlockMove,
  type PistonMovePlanFailureReason,
  type PistonMovementPhase,
  type PistonRollbackTransaction,
} from "../../features/land/services/piston-movement-plan";
import fragileBlockCache, {
  isFragilePistonAffectedBlock,
  purgeOrphanedDestroyedContainerSnapshots,
} from "../../features/land/services/fragile-block-cache";
import { isPistonDestroyedContainerType } from "../../features/land/services/piston-destroyed-container";
import { iterateBoundaryShell } from "../../features/land/services/land-boundary-shell";
import { executePistonRollbackCommit } from "../../features/land/services/piston-rollback-transaction";
import { pruneExpiredEntries } from "../../shared/utils/expiring-map";

/** 避免玩家名/领地名的 § 破坏标题与 actionbar */
function stripLandDisplaySection(s: string): string {
  return s.replace(/§./g, "");
}

type LandBoundaryParticleLevel = "off" | "low" | "balanced" | "high";

function getLandParticleLevel(): LandBoundaryParticleLevel {
  const value = String(setting.getState("landBoundaryParticleLevel"));
  return value === "off" || value === "low" || value === "high" ? value : "balanced";
}

interface LandArea {
  start?: Vector3;
  end?: Vector3;
  lastChangeTime: number;
}

/**
 * 检查实体是否在移动
 */
const isMoving = (entity: Entity): boolean => {
  const MathRound = (x: number) => Math.round(x * 1000) / 1000;

  const vector = {
    x: MathRound(entity.getVelocity().x),
    y: MathRound(entity.getVelocity().y),
    z: MathRound(entity.getVelocity().z),
  };

  return !(vector.x === 0 && vector.y === 0 && vector.z === 0);
};

// 领地标记区域存储
export const landAreas = new Map<string, LandArea>();

function getNearbyLandsForBoundaryDisplay(player: Player, detail: BoundaryDetail): ILand[] {
  const profile = FRAME_PROFILES[detail];
  const candidates = Object.values(landManager.getLandList()).map((land) => ({
    value: land,
    start: land.vectors.start,
    end: land.vectors.end,
    dimension: land.dimension,
    priority: land.dimension === player.dimension.id && landManager.isInsideLand(player.location, land).isInside,
  }));
  return selectNearestBoundaryCandidates(
    candidates,
    player.dimension.id,
    player.location,
    profile.distance,
    profile.maxLands
  );
}

function getLandBoundaryVariantForPlayer(
  land: ILand,
  player: Player
): "owner" | "trusted" | "guild" | "public" | "foreign" {
  if (land.owner === player.name) return "owner";
  if (land.guildId) {
    if (landManager.isPlayerTrustedOnLand(land, player.name)) return "guild";
    return "foreign";
  }
  if (landManager.isPlayerTrustedOnLand(land, player.name)) return "trusted";
  if (land.public_auth.allowEnter === true) return "public";
  return "foreign";
}

function showUnifiedLandBoundary(player: Player, land: ILand): void {
  landParticle.createLandAmbientBoundaryBurst(player, [land.vectors.start, land.vectors.end], {
    seed: `${land.name}:${land.owner}`,
    variant: getLandBoundaryVariantForPlayer(land, player),
  });
}

// 玩家当前所在领地记录
const LandLog = new Map<string, ILand>();

// 领地内受保护实体的火焰来源追踪：entityId → 被玩家攻击的时间戳
// 用于拦截 fireTick（damagingEntity 为空）造成的持续燃烧伤害
const landEntityFireSourceMap = new Map<string, number>();
const LAND_FIRE_SOURCE_TIMEOUT_MS = 15_000;
const landBreakWarningState = new Map<string, string>();
const recentLandBreakAttemptLog = new Map<string, number>();
const LAND_BREAK_ATTEMPT_LOG_COOLDOWN_MS = 1500;
const LAND_PISTON_ROLLBACK_MAX_WAIT_TICKS = 8;
const LAND_PISTON_EVENT_COOLDOWN_TICKS = 6;
const LAND_PISTON_MAX_ACTIVE_TRANSACTIONS = 128;
const LAND_PISTON_MAX_TRANSACTION_STRUCTURES = 25;
const LAND_PISTON_ATTRIBUTION_RETENTION_TICKS = 400;
const LAND_PISTON_ATTRIBUTION_MAX_RECORDS = 512;
const WITHER_BOSS_TYPE_ID = "minecraft:wither";
const WITHER_BOSS_EJECT_MARGIN = 4;
const WITHER_BOSS_CHECK_INTERVAL_TICKS = 10;
const LAND_DIMENSION_IDS = ["overworld", "nether", "the_end"] as const;
const LAND_SENSITIVE_ENTITY_PLACE_ITEMS = new Map<string, string[]>([
  ["minecraft:end_crystal", ["minecraft:ender_crystal", "minecraft:end_crystal"]],
  ["minecraft:armor_stand", ["minecraft:armor_stand"]],
  ["minecraft:item_frame", ["minecraft:item_frame"]],
  ["minecraft:glow_item_frame", ["minecraft:glow_item_frame"]],
  ["minecraft:painting", ["minecraft:painting"]],
  ["minecraft:oak_boat", ["minecraft:boat"]],
  ["minecraft:spruce_boat", ["minecraft:boat"]],
  ["minecraft:birch_boat", ["minecraft:boat"]],
  ["minecraft:jungle_boat", ["minecraft:boat"]],
  ["minecraft:acacia_boat", ["minecraft:boat"]],
  ["minecraft:dark_oak_boat", ["minecraft:boat"]],
  ["minecraft:mangrove_boat", ["minecraft:boat"]],
  ["minecraft:cherry_boat", ["minecraft:boat"]],
  ["minecraft:bamboo_raft", ["minecraft:boat"]],
  ["minecraft:minecart", ["minecraft:minecart"]],
  ["minecraft:chest_minecart", ["minecraft:chest_minecart", "minecraft:minecart"]],
  ["minecraft:hopper_minecart", ["minecraft:hopper_minecart", "minecraft:minecart"]],
  ["minecraft:tnt_minecart", ["minecraft:tnt_minecart", "minecraft:minecart"]],
  ["minecraft:command_block_minecart", ["minecraft:command_block_minecart", "minecraft:minecart"]],
]);
for (const wood of [
  "oak",
  "spruce",
  "birch",
  "jungle",
  "acacia",
  "dark_oak",
  "mangrove",
  "cherry",
  "pale_oak",
  "poplar",
]) {
  LAND_SENSITIVE_ENTITY_PLACE_ITEMS.set("minecraft:" + wood + "_boat", ["minecraft:boat"]);
  LAND_SENSITIVE_ENTITY_PLACE_ITEMS.set("minecraft:" + wood + "_chest_boat", ["minecraft:chest_boat"]);
}
LAND_SENSITIVE_ENTITY_PLACE_ITEMS.set("minecraft:bamboo_chest_raft", ["minecraft:chest_boat"]);
for (const color of [
  "white",
  "orange",
  "magenta",
  "light_blue",
  "yellow",
  "lime",
  "pink",
  "gray",
  "light_gray",
  "cyan",
  "purple",
  "blue",
  "brown",
  "green",
  "red",
  "black",
]) {
  LAND_SENSITIVE_ENTITY_PLACE_ITEMS.set("minecraft:" + color + "_cushion", ["minecraft:cushion"]);
}
const LAND_BREAK_PROTECTED_ENTITY_TYPE_IDS = new Set<string>();
for (const entityTypeIds of LAND_SENSITIVE_ENTITY_PLACE_ITEMS.values()) {
  for (const entityTypeId of entityTypeIds) {
    LAND_BREAK_PROTECTED_ENTITY_TYPE_IDS.add(entityTypeId);
  }
}
const LAND_SENSITIVE_ENTITY_SPAWN_TRACK_TICKS = 10;
const LAND_SENSITIVE_FLUID_ITEMS = new Map<string, string[]>([
  ["minecraft:water_bucket", ["minecraft:water", "minecraft:flowing_water"]],
  ["minecraft:lava_bucket", ["minecraft:lava", "minecraft:flowing_lava"]],
  ["minecraft:powder_snow_bucket", ["minecraft:powder_snow"]],
]);
const CONTAINER_BLOCK_KEYWORDS = ["chest", "barrel", "shulker_box", "dispenser", "dropper", "hopper", "crafter"];
const DOOR_BLOCK_KEYWORDS = ["door", "trapdoor", "fence_gate"];
const recentDeniedPistonEvents = new Map<string, number>();
const activePistonRollbackTransactions = new Map<string, PistonRollbackTransaction>();
let pistonRollbackSequence = 0;

type PistonAttributionAction = "placePiston" | "useLever" | "useButton" | "placeRedstone" | "breakRedstone";

interface PistonAttributionRecord {
  playerName: string;
  dimensionId: string;
  location: Vector3;
  blockTypeId: string;
  localizationKey?: string;
  action: PistonAttributionAction;
  tick: number;
}

interface PistonAttributionResult {
  playerName?: string;
  confidence: "高" | "中" | "低" | "未知";
  meta: string;
  evidenceLocalizationKey?: string;
}

const recentPistonAttributionRecords: PistonAttributionRecord[] = [];
const warmedFragileCacheLandKeys = new Set<string>();
let fragileCacheWarmupActive = false;

interface SensitiveEntitySpawnRecord {
  id: string;
  typeId: string;
  dimensionId: string;
  location: Vector3;
  tick: number;
  entity: Entity;
}

interface PistonDestroyedContainerDropRecord {
  id: string;
  typeId: string;
  dimensionId: string;
  location: Vector3;
  tick: number;
  entity: Entity;
}

interface DeniedSensitivePlacementRecord {
  playerName: string;
  ownerName: string;
  itemTypeId: string;
  dimensionId: string;
  targetLocation: Vector3;
  tick: number;
}

const recentSensitiveEntitySpawns: SensitiveEntitySpawnRecord[] = [];
const pendingDeniedSensitivePlacements: DeniedSensitivePlacementRecord[] = [];
const recentPistonDestroyedContainerDrops: PistonDestroyedContainerDropRecord[] = [];

function getCurrentPreviewPoint(player: Player): Vector3 {
  return {
    x: Math.floor(player.location.x),
    y: Math.floor(player.location.y),
    z: Math.floor(player.location.z),
  };
}

function getSelectionOverlaps(start: Vector3, end: Vector3, dimensionId: string): LandSelectionOverlapInfo[] {
  const volume = new BlockVolume(start, end);
  const min = volume.getMin();
  const max = volume.getMax();
  const overlaps: LandSelectionOverlapInfo[] = [];

  for (const land of Object.values(landManager.getLandList())) {
    if (land.dimension !== dimensionId) continue;
    const existingVolume = new BlockVolume(land.vectors.start, land.vectors.end);
    const existingMin = existingVolume.getMin();
    const existingMax = existingVolume.getMax();
    const separated =
      max.x < existingMin.x ||
      existingMax.x < min.x ||
      max.y < existingMin.y ||
      existingMax.y < min.y ||
      max.z < existingMin.z ||
      existingMax.z < min.z;
    if (!separated) {
      overlaps.push({
        name: stripLandDisplaySection(land.name),
        owner: stripLandDisplaySection(land.owner),
        start: land.vectors.start,
        end: land.vectors.end,
      });
    }
  }

  return overlaps;
}

function getSelectionSize(start: Vector3, end: Vector3): Vector3 {
  return {
    x: Math.abs(end.x - start.x) + 1,
    y: Math.abs(end.y - start.y) + 1,
    z: Math.abs(end.z - start.z) + 1,
  };
}

function buildLandSelectionGuide(player: Player, landArea: LandArea): LandSelectionGuideInfo {
  const start = landArea.start;
  const end = landArea.end;
  const preview = start && !end ? getCurrentPreviewPoint(player) : undefined;
  const activeEnd = end ?? preview;

  if (!start || !activeEnd) {
    return {
      start,
      end,
      complete: false,
      status: "preview",
      hint: start ? "潜行并用木棍点击方块设置终点" : "用木棍点击方块设置起点",
    };
  }

  const blockCount = landManager.calculateBlockCount(start, activeEnd);
  const maxBlocks = Number(setting.getState("maxLandBlocks") || "30000");
  const overlaps = getSelectionOverlaps(start, activeEnd, player.dimension.id);
  const overlapCount = overlaps.length;
  const economyOn = setting.getState("economy") === true;
  const cost = economyOn ? economic.calculateLandPrice(start, activeEnd) : 0;
  const balance = economyOn ? economic.getWallet(player.name).gold : undefined;
  const tooLarge = Number.isFinite(maxBlocks) && blockCount > maxBlocks;
  const cannotAfford = economyOn && typeof balance === "number" && balance < cost;
  const hasOverlap = overlapCount > 0;
  const complete = !!end;
  const status: LandSelectionGuideInfo["status"] =
    tooLarge || hasOverlap || cannotAfford ? "invalid" : complete ? "valid" : "preview";
  const size = getSelectionSize(start, activeEnd);
  const hints: string[] = [];

  if (tooLarge) {
    hints.push(`超出上限 ${blockCount}/${maxBlocks}`);
  } else {
    hints.push(`${blockCount}/${maxBlocks} 格`);
  }
  if (hasOverlap) {
    const overlapNames = overlaps
      .slice(0, 3)
      .map((land) => `${land.name}/${land.owner}`)
      .join("、");
    hints.push(`重叠：${overlapNames}${overlapCount > 3 ? ` 等${overlapCount}块` : ""}`);
  }
  if (economyOn) hints.push(cannotAfford ? `金币不足 ${cost}/${balance}` : `费用 ${cost} 金币`);
  hints.push(complete ? "打开领地申请确认创建" : "移动预览，潜行点击锁定终点");
  hints.push("取消：潜行手持木棍长按空气");

  player.onScreenDisplay.setActionBar(
    [
      color.aqua(complete ? "领地范围已锁定" : "圈地预览"),
      color.white(`${size.x}x${size.y}x${size.z}`),
      status === "invalid" ? color.red(hints.join(" · ")) : color.gray(hints.join(" · ")),
    ].join("  ")
  );

  return {
    start,
    end,
    preview,
    blockCount,
    maxBlocks,
    cost: economyOn ? cost : undefined,
    balance,
    overlapCount,
    overlaps,
    complete,
    status,
    hint: hints.join(" · "),
  };
}

function cancelLandSelection(player: Player): boolean {
  if (!landAreas.has(player.name)) return false;
  landAreas.delete(player.name);
  landParticle.clearLandSelectionGuide(player);
  player.onScreenDisplay.setActionBar(color.gray("已取消圈地模式"));
  player.sendMessage(color.gray("已取消圈地模式，领地点已清除。"));
  try {
    player.playSound("random.pop", { pitch: 0.75 });
  } catch {
    // 忽略音效不可用。
  }
  return true;
}

function blockTypeContainsAny(blockTypeId: string, keywords: readonly string[]): boolean {
  return keywords.some((keyword) => blockTypeId.includes(keyword));
}

function isLandBreakAllowed(player: Player, land: ILand): boolean {
  if (land.owner === player.name) return true;
  if (isAdmin(player)) return true;
  if (land.public_auth.break) return true;
  if (landManager.isPlayerTrustedOnLand(land, player.name)) return true;
  return false;
}

interface PistonRollbackBlock {
  structureId: string;
  location: Vector3;
  typeId?: string;
  cacheOwned?: boolean;
}

interface PistonMovedBlockSnapshot extends PistonRollbackBlock {
  source: Vector3;
}

function addVector(location: Vector3, direction: Vector3): Vector3 {
  return {
    x: Math.floor(location.x + direction.x),
    y: Math.floor(location.y + direction.y),
    z: Math.floor(location.z + direction.z),
  };
}

function blockLocationKey(location: Vector3): string {
  return `${Math.floor(location.x)},${Math.floor(location.y)},${Math.floor(location.z)}`;
}

function readPistonDiagnosticBlockType(dimension: Dimension, location: Vector3): string {
  try {
    return dimension.getBlock(location)?.typeId ?? "<unloaded>";
  } catch {
    return "<read-error>";
  }
}

function reconcileExpansionAttachedLocations(
  dimension: Dimension,
  pistonLocation: Vector3,
  facingDirection: Vector3,
  apiAttachedLocations: readonly Vector3[]
): Vector3[] {
  const locations = new Map<string, Vector3>();
  for (const location of apiAttachedLocations) {
    const normalized = {
      x: Math.floor(location.x),
      y: Math.floor(location.y),
      z: Math.floor(location.z),
    };
    locations.set(blockLocationKey(normalized), normalized);
  }

  for (let distance = 1; distance <= 13; distance++) {
    const location = {
      x: pistonLocation.x + facingDirection.x * distance,
      y: pistonLocation.y + facingDirection.y * distance,
      z: pistonLocation.z + facingDirection.z * distance,
    };
    const typeId = readPistonDiagnosticBlockType(dimension, location);
    if (!typeId.includes("moving_block")) continue;
    const key = blockLocationKey(location);
    if (locations.has(key)) continue;
    locations.set(key, location);
  }
  return [...locations.values()];
}

function logRejectedPistonObservation(options: {
  pistonLocation: Vector3;
  phase: PistonMovementPhase;
  attachedCount: number;
  reason: PistonMovePlanFailureReason;
}): void {
  const { pistonLocation, phase, attachedCount, reason } = options;
  SystemLog.warn(
    `[Land] 忽略不可信活塞事件：阶段=${phase} 原因=${reason} 附着=${attachedCount}` +
      ` @ ${blockLocationKey(pistonLocation)}`
  );
}

function landProtectionKey(land: ILand): string {
  return land.id || `${land.dimension}:${land.owner}:${land.name}`;
}

function isPistonBlockType(typeId: string): boolean {
  return typeId === "minecraft:piston" || typeId === "minecraft:sticky_piston";
}

function isDirectPistonActivator(typeId: string): "useLever" | "useButton" | null {
  if (typeId === "minecraft:lever") return "useLever";
  if (typeId.endsWith("_button") || typeId === "minecraft:stone_button" || typeId === "minecraft:wooden_button") {
    return "useButton";
  }
  return null;
}

function isPistonRedstoneComponent(typeId: string): boolean {
  return (
    typeId.includes("redstone") ||
    typeId.includes("repeater") ||
    typeId.includes("comparator") ||
    typeId.includes("observer") ||
    typeId.includes("daylight_detector") ||
    typeId.includes("pressure_plate") ||
    typeId.includes("tripwire") ||
    typeId === "minecraft:lever" ||
    typeId.endsWith("_button") ||
    typeId === "minecraft:stone_button" ||
    typeId === "minecraft:wooden_button"
  );
}

function cleanupPistonAttributionRecords(): void {
  const minTick = system.currentTick - LAND_PISTON_ATTRIBUTION_RETENTION_TICKS;
  while (recentPistonAttributionRecords.length > 0 && recentPistonAttributionRecords[0].tick < minTick) {
    recentPistonAttributionRecords.shift();
  }
  if (recentPistonAttributionRecords.length > LAND_PISTON_ATTRIBUTION_MAX_RECORDS) {
    recentPistonAttributionRecords.splice(
      0,
      recentPistonAttributionRecords.length - LAND_PISTON_ATTRIBUTION_MAX_RECORDS
    );
  }
}

function recordPistonAttributionAction(
  player: Player,
  location: Vector3,
  dimensionId: string,
  blockTypeId: string,
  action: PistonAttributionAction,
  localizationKey?: string
): void {
  cleanupPistonAttributionRecords();
  recentPistonAttributionRecords.push({
    playerName: player.name,
    dimensionId,
    location: { x: Math.floor(location.x), y: Math.floor(location.y), z: Math.floor(location.z) },
    blockTypeId,
    localizationKey,
    action,
    tick: system.currentTick,
  });
  cleanupPistonAttributionRecords();
}

function pistonAttributionEvidenceLabel(record: PistonAttributionRecord): string {
  switch (record.action) {
    case "placePiston":
      return "放置";
    case "useLever":
      return "操作";
    case "useButton":
      return "操作";
    case "placeRedstone":
      return "放置";
    case "breakRedstone":
      return "破坏";
  }
}

function scorePistonAttributionRecord(
  record: PistonAttributionRecord,
  pistonLocation: Vector3,
  dimensionId: string
): { score: number; age: number; distance: number } | null {
  if (record.dimensionId !== dimensionId) return null;
  const age = system.currentTick - record.tick;
  if (age < 0 || age > LAND_PISTON_ATTRIBUTION_RETENTION_TICKS) return null;
  const distance = Math.sqrt(locationDistanceSq(record.location, pistonLocation));

  if (record.action === "placePiston") {
    if (blockLocationKey(record.location) !== blockLocationKey(pistonLocation) || age > 200) return null;
    // 只有放下后立即自激活才把“放置者”视为高置信证据；稍后由别人接线启动时应优先归因给操作者。
    return { score: age <= 2 ? 100 : Math.max(55, 78 - age * 0.12), age, distance: 0 };
  }
  if (record.action === "useLever" || record.action === "useButton") {
    if (age > 40 || distance > 24) return null;
    return { score: 98 - distance * 2.2 - age * 0.55, age, distance };
  }
  if (age > 60 || distance > 24) return null;
  return { score: 92 - distance * 2.4 - age * 0.65, age, distance };
}

function resolvePistonAttribution(pistonLocation: Vector3, dimensionId: string): PistonAttributionResult {
  cleanupPistonAttributionRecords();
  const bestByPlayer = new Map<
    string,
    { record: PistonAttributionRecord; score: number; age: number; distance: number }
  >();
  for (const record of recentPistonAttributionRecords) {
    const scored = scorePistonAttributionRecord(record, pistonLocation, dimensionId);
    if (!scored) continue;
    const previous = bestByPlayer.get(record.playerName);
    if (!previous || scored.score > previous.score) {
      bestByPlayer.set(record.playerName, { record, ...scored });
    }
  }

  const candidates = [...bestByPlayer.values()].sort((a, b) => b.score - a.score || a.age - b.age);
  const best = candidates[0];
  if (!best || best.score < 35) {
    return { confidence: "未知", meta: "置信=未知 证据=自动红石或无近期玩家操作" };
  }

  const second = candidates[1];
  const ambiguous = Boolean(second && best.score - second.score < 8);
  let confidence: PistonAttributionResult["confidence"];
  if (ambiguous) confidence = "低";
  else if (best.score >= 82) confidence = "高";
  else if (best.score >= 55) confidence = "中";
  else confidence = "低";

  const evidence = pistonAttributionEvidenceLabel(best.record);
  const distance = best.distance.toFixed(1);
  const competing = ambiguous && second ? ` 竞争候选=${second.record.playerName}` : "";
  return {
    playerName: best.record.playerName,
    confidence,
    meta: `置信=${confidence} 证据=${evidence} 间隔=${best.age}tick 距离=${distance}${competing}`,
    evidenceLocalizationKey: best.record.localizationKey,
  };
}

/**
 * 每次活塞事件只遍历一次领地表，按本次实际移动的包围盒筛选候选领地。
 * 避免为最多 12 个附着方块的来源/目标坐标重复全表查找。
 */
function getPistonCandidateLands(
  pistonLocation: Vector3,
  moves: readonly PistonBlockMove[],
  dimensionId: string
): ILand[] {
  let minX = pistonLocation.x;
  let maxX = pistonLocation.x;
  let minY = pistonLocation.y;
  let maxY = pistonLocation.y;
  let minZ = pistonLocation.z;
  let maxZ = pistonLocation.z;
  for (const move of moves) {
    for (const location of [move.source, move.destination]) {
      minX = Math.min(minX, location.x);
      maxX = Math.max(maxX, location.x);
      minY = Math.min(minY, location.y);
      maxY = Math.max(maxY, location.y);
      minZ = Math.min(minZ, location.z);
      maxZ = Math.max(maxZ, location.z);
    }
  }

  return Object.values(landManager.getLandList()).filter((land) => {
    if (normalizeDimensionId(land.dimension) !== normalizeDimensionId(dimensionId)) return false;
    const landMinX = Math.min(land.vectors.start.x, land.vectors.end.x);
    const landMaxX = Math.max(land.vectors.start.x, land.vectors.end.x);
    const landMinY = Math.min(land.vectors.start.y, land.vectors.end.y) - 1;
    const landMaxY = Math.max(land.vectors.start.y, land.vectors.end.y);
    const landMinZ = Math.min(land.vectors.start.z, land.vectors.end.z);
    const landMaxZ = Math.max(land.vectors.start.z, land.vectors.end.z);
    return !(
      landMaxX < minX ||
      landMinX > maxX ||
      landMaxY < minY ||
      landMinY > maxY ||
      landMaxZ < minZ ||
      landMinZ > maxZ
    );
  });
}

function getPistonProtectedLandFromCandidates(location: Vector3, candidates: readonly ILand[]): ILand | null {
  return (
    candidates.find((land) => land.public_auth.break !== true && landManager.isInsideLand(location, land).isInside) ??
    null
  );
}

function shouldCacheFragileBlockAt(location: Vector3, dimensionId: string): boolean {
  const { isInside, insideLand } = landManager.testLand(location, dimensionId);
  return Boolean(isInside && insideLand && insideLand.public_auth.break !== true);
}

function* warmFragileBlockCacheJob(lands: readonly ILand[]): Generator<void, void, void> {
  try {
    for (const land of lands) {
      const landKey = landProtectionKey(land);
      if (land.public_auth.break === true) {
        warmedFragileCacheLandKeys.add(landKey);
        continue;
      }
      let dimension: Dimension;
      try {
        dimension = world.getDimension(normalizeDimensionId(land.dimension) as any);
      } catch {
        warmedFragileCacheLandKeys.add(landKey);
        continue;
      }

      const minX = Math.floor(Math.min(land.vectors.start.x, land.vectors.end.x));
      const maxX = Math.floor(Math.max(land.vectors.start.x, land.vectors.end.x));
      const minY = Math.floor(Math.min(land.vectors.start.y, land.vectors.end.y) - 1);
      const maxY = Math.floor(Math.max(land.vectors.start.y, land.vectors.end.y));
      const minZ = Math.floor(Math.min(land.vectors.start.z, land.vectors.end.z));
      const maxZ = Math.floor(Math.max(land.vectors.start.z, land.vectors.end.z));

      // 外部活塞最多影响 12 个方块。直接枚举 13 层边界壳，避免扫描大型领地内部体积。
      for (const location of iterateBoundaryShell({ minX, maxX, minY, maxY, minZ, maxZ }, 12)) {
        try {
          const block = dimension.getBlock(location);
          if (block) fragileBlockCache.captureBlock(block);
        } catch {
          /* unloaded chunks are refreshed later by placement/corridor events */
        }
        yield;
      }
      warmedFragileCacheLandKeys.add(landKey);
    }
  } finally {
    fragileCacheWarmupActive = false;
  }
}

function scheduleFragileBlockCacheWarmup(): void {
  if (fragileCacheWarmupActive || !landManager.db) return;
  const pending = Object.values(landManager.getLandList()).filter(
    (land) => !warmedFragileCacheLandKeys.has(landProtectionKey(land))
  );
  if (pending.length === 0) return;
  fragileCacheWarmupActive = true;
  system.runJob(warmFragileBlockCacheJob(pending));
}

function collectRollbackLocations(moves: readonly PistonBlockMove[]): Vector3[] {
  const locations = new Map<string, Vector3>();
  for (const move of moves) {
    locations.set(blockLocationKey(move.source), move.source);
    locations.set(blockLocationKey(move.destination), move.destination);
  }
  return [...locations.values()];
}

function collectNearbyItemEntityIds(dimension: Dimension, locations: readonly Vector3[]): Set<string> {
  const ids = new Set<string>();
  for (const location of locations) {
    try {
      const center = { x: location.x + 0.5, y: location.y + 0.5, z: location.z + 0.5 };
      for (const entity of dimension.getEntities({ type: "minecraft:item", location: center, maxDistance: 2 })) {
        ids.add(entity.id);
      }
    } catch {
      /* ignore unloaded/invalid positions */
    }
  }
  return ids;
}

function trackPistonDestroyedContainerDrop(entity: Entity): void {
  if (entity.typeId !== "minecraft:item") return;
  try {
    const item = entity.getComponent("minecraft:item") as EntityItemComponent | undefined;
    const typeId = item?.itemStack.typeId;
    if (!typeId || !isPistonDestroyedContainerType(typeId)) return;
    recentPistonDestroyedContainerDrops.push({
      id: entity.id,
      typeId,
      dimensionId: entity.dimension.id,
      location: { ...entity.location },
      tick: system.currentTick,
      entity,
    });
    const oldestTick = system.currentTick - 20;
    while (recentPistonDestroyedContainerDrops[0]?.tick < oldestTick) {
      recentPistonDestroyedContainerDrops.shift();
    }
  } catch {
    /* entity may already have been collected or removed */
  }
}

function removeTransactionDestroyedContainerDrops(
  dimension: Dimension,
  restoredSnapshots: readonly PistonRollbackBlock[],
  transactionStartedTick: number
): number {
  let removed = 0;
  const handled = new Set<string>();
  for (const record of recentPistonDestroyedContainerDrops) {
    if (record.tick < transactionStartedTick - 1 || record.dimensionId !== dimension.id) continue;
    if (handled.has(record.id)) continue;
    const matchesRestoredSnapshot = restoredSnapshots.some(
      (snapshot) => snapshot.typeId === record.typeId && locationDistanceSq(snapshot.location, record.location) <= 9
    );
    if (!matchesRestoredSnapshot) continue;
    handled.add(record.id);
    try {
      if (!record.entity.isValid) continue;
      record.entity.remove();
      removed += 1;
    } catch {
      /* item was collected or removed between observation and cleanup */
    }
  }
  return removed;
}

function scheduleDestroyedContainerDropCleanup(
  dimension: Dimension,
  restoredSnapshots: readonly PistonRollbackBlock[],
  transactionStartedTick: number
): void {
  if (restoredSnapshots.length === 0) return;
  const runCleanup = (): void => {
    removeTransactionDestroyedContainerDrops(dimension, restoredSnapshots, transactionStartedTick);
  };
  runCleanup();
  system.runTimeout(runCleanup, 1);
  system.runTimeout(runCleanup, 2);
  system.runTimeout(runCleanup, 4);
}

function removeNewPistonDrops(
  dimension: Dimension,
  locations: readonly Vector3[],
  existingItemIds: ReadonlySet<string>
): void {
  const handled = new Set<string>();
  for (const location of locations) {
    try {
      const center = { x: location.x + 0.5, y: location.y + 0.5, z: location.z + 0.5 };
      for (const entity of dimension.getEntities({ type: "minecraft:item", location: center, maxDistance: 2 })) {
        if (handled.has(entity.id) || existingItemIds.has(entity.id)) continue;
        handled.add(entity.id);
        try {
          entity.remove();
        } catch {
          /* ignore entities removed by another handler */
        }
      }
    } catch {
      /* ignore unloaded/invalid positions */
    }
  }
}

function deletePistonRollbackStructures(snapshots: readonly PistonRollbackBlock[]): void {
  for (const snapshot of snapshots) {
    try {
      world.structureManager.delete(snapshot.structureId);
    } catch {
      /* ignore cleanup errors */
    }
  }
}

function isPistonTransientBlock(typeId: string): boolean {
  return typeId.includes("moving_block") || typeId.includes("piston_arm_collision");
}

function createPistonRollbackStructure(
  structureId: string,
  dimension: Dimension,
  location: Vector3,
  to: Vector3 = location
): PistonRollbackBlock {
  const typeId = blockLocationKey(location) === blockLocationKey(to) ? dimension.getBlock(location)?.typeId : undefined;
  world.structureManager.createFromWorld(structureId, dimension, location, to, {
    includeBlocks: true,
    includeEntities: false,
    saveMode: StructureSaveMode.Memory,
  });
  return { structureId, location, typeId };
}

function isPistonAirBlock(typeId: string): boolean {
  return typeId === "minecraft:air" || typeId === "minecraft:cave_air" || typeId === "minecraft:void_air";
}

function isPistonFluidBlock(typeId: string): boolean {
  return (
    typeId === "minecraft:water" ||
    typeId === "minecraft:flowing_water" ||
    typeId === "minecraft:lava" ||
    typeId === "minecraft:flowing_lava"
  );
}

function isValidPistonTerminalBlock(typeId: string): boolean {
  return (
    isPistonAirBlock(typeId) ||
    isPistonFluidBlock(typeId) ||
    isPistonTransientBlock(typeId) ||
    isFragilePistonAffectedBlock(typeId)
  );
}

function getPistonState(
  dimension: Dimension,
  pistonLocation: Vector3,
  expectedTypeId: string
): { state: BlockPistonState; isMoving: boolean } | null {
  try {
    const block = dimension.getBlock(pistonLocation);
    if (!block || block.typeId !== expectedTypeId) return null;
    const piston = block.getComponent("minecraft:piston") as BlockPistonComponent | undefined;
    if (!piston) return null;
    return { state: piston.state, isMoving: piston.isMoving };
  } catch {
    return null;
  }
}

function getLocationBounds(locations: readonly Vector3[]): { from: Vector3; to: Vector3 } {
  const first = locations[0];
  let minX = first.x;
  let maxX = first.x;
  let minY = first.y;
  let maxY = first.y;
  let minZ = first.z;
  let maxZ = first.z;
  for (const location of locations.slice(1)) {
    minX = Math.min(minX, location.x);
    maxX = Math.max(maxX, location.x);
    minY = Math.min(minY, location.y);
    maxY = Math.max(maxY, location.y);
    minZ = Math.min(minZ, location.z);
    maxZ = Math.max(maxZ, location.z);
  }
  return { from: { x: minX, y: minY, z: minZ }, to: { x: maxX, y: maxY, z: maxZ } };
}

function reportPistonTransactionFailure(
  transaction: PistonRollbackTransaction,
  pistonLocation: Vector3,
  moves: readonly PistonBlockMove[],
  reason: string,
  error?: unknown
): void {
  const message =
    `[Land] 活塞回滚事务终止：阶段=${transaction.phase} 移动=${moves.length} 结果=${reason}` +
    ` @ ${blockLocationKey(pistonLocation)}`;
  if (error !== undefined) SystemLog.error(message, error);
  else SystemLog.warn(message);
}

function rollbackDeniedPistonMovement(
  dimension: Dimension,
  pistonLocation: Vector3,
  facingDirection: Vector3,
  pistonTypeId: string,
  moves: readonly PistonBlockMove[],
  terminalLocations: readonly Vector3[],
  protectedLand: ILand,
  transaction: PistonRollbackTransaction
): void {
  const rollbackLocations = collectRollbackLocations(moves);
  const existingItemIds = collectNearbyItemEntityIds(dimension, rollbackLocations);
  const rollbackId = `${system.currentTick}_${++pistonRollbackSequence}`;
  const terminalSnapshots: PistonRollbackBlock[] = [];
  const cachedDestroyedContainerSnapshots = fragileBlockCache
    .getDestroyedContainerSnapshots(dimension, terminalLocations)
    .map((snapshot) => ({ ...snapshot, cacheOwned: true }));
  const cachedDestroyedContainerByLocation = new Map(
    cachedDestroyedContainerSnapshots.map((snapshot) => [blockLocationKey(snapshot.location), snapshot])
  );
  const movedSnapshots: PistonMovedBlockSnapshot[] = [];
  let checkpoint: PistonRollbackBlock | undefined;
  let keepCheckpoint = false;

  const cleanup = (): void => {
    deletePistonRollbackStructures(movedSnapshots);
    deletePistonRollbackStructures(terminalSnapshots.filter((snapshot) => !snapshot.cacheOwned));
    if (checkpoint && !keepCheckpoint) deletePistonRollbackStructures([checkpoint]);
    if (activePistonRollbackTransactions.get(transaction.key) === transaction) {
      activePistonRollbackTransactions.delete(transaction.key);
    }
  };

  const abortBeforeMutation = (reason: string, error?: unknown): void => {
    transaction.status = "aborted";
    reportPistonTransactionFailure(transaction, pistonLocation, moves, reason, error);
    cleanup();
  };

  // 末端原位置在任何世界写入之前验证。实体方块不可能是合法的活塞末端，
  // 因此容器、基岩或命令方块出现在这里意味着坐标模型不可信，必须零写入退出。
  try {
    for (let index = 0; index < terminalLocations.length; index++) {
      const location = terminalLocations[index];
      const typeId = dimension.getBlock(location)?.typeId;
      if (!typeId) throw new Error(`无法读取末端方块 ${blockLocationKey(location)}`);
      const cachedDestroyedContainer = cachedDestroyedContainerByLocation.get(blockLocationKey(location));
      if (cachedDestroyedContainer && (isPistonAirBlock(typeId) || isPistonTransientBlock(typeId))) {
        terminalSnapshots.push(cachedDestroyedContainer);
        continue;
      }
      if (!isValidPistonTerminalBlock(typeId)) {
        abortBeforeMutation(`invalid-terminal:${typeId}`);
        return;
      }
      if (!isPistonAirBlock(typeId) && !isPistonTransientBlock(typeId)) {
        terminalSnapshots.push(
          createPistonRollbackStructure(`creeper_menu:piston_terminal_${rollbackId}_${index}`, dimension, location)
        );
      }
    }
  } catch (error) {
    abortBeforeMutation("terminal-snapshot-failed", error);
    return;
  }

  const finishRollback = (waitedTicks: number): void => {
    if (transaction.status === "aborted") {
      abortBeforeMutation("conflicting-event");
      return;
    }
    const pistonState = getPistonState(dimension, pistonLocation, pistonTypeId);
    const expectedState = transaction.phase === "expanding" ? BlockPistonState.Expanded : BlockPistonState.Retracted;
    const settled = Boolean(pistonState && !pistonState.isMoving && pistonState.state === expectedState);
    if (!settled) {
      if (waitedTicks < LAND_PISTON_ROLLBACK_MAX_WAIT_TICKS) {
        transaction.status = "waiting";
        system.runTimeout(() => finishRollback(waitedTicks + 1), 1);
        return;
      }
      abortBeforeMutation("settle-timeout");
      return;
    }

    if (moves.length + terminalSnapshots.length + 1 > LAND_PISTON_MAX_TRANSACTION_STRUCTURES) {
      abortBeforeMutation("transaction-structure-limit");
      return;
    }
    const clearLocationMap = new Map<string, Vector3>();
    for (const location of [pistonLocation, addVector(pistonLocation, facingDirection), ...rollbackLocations]) {
      clearLocationMap.set(blockLocationKey(location), location);
    }
    const clearLocations = [...clearLocationMap.values()];
    transaction.status = "committing";
    const commitResult = executePistonRollbackCommit(
      {
        moves,
        terminalSnapshots,
        clearLocations,
        checkpointLocations: clearLocations,
      },
      {
        captureMoved(move, index): PistonMovedBlockSnapshot {
          const destinationTypeId = dimension.getBlock(move.destination)?.typeId;
          if (!destinationTypeId || isPistonAirBlock(destinationTypeId) || isPistonTransientBlock(destinationTypeId)) {
            throw new Error(
              `移动目标尚未稳定 ${blockLocationKey(move.destination)} (${destinationTypeId ?? "missing"})`
            );
          }
          const snapshot = createPistonRollbackStructure(
            `creeper_menu:piston_moved_${rollbackId}_${index}`,
            dimension,
            move.destination
          );
          return { ...snapshot, source: move.source };
        },
        captureCheckpoint(locations): PistonRollbackBlock {
          const bounds = getLocationBounds(locations);
          return createPistonRollbackStructure(
            `creeper_menu:piston_checkpoint_${rollbackId}`,
            dimension,
            bounds.from,
            bounds.to
          );
        },
        clear(location): void {
          const block = dimension.getBlock(location);
          if (!block) throw new Error(`无法清理回滚坐标 ${blockLocationKey(location)}`);
          block.setType("minecraft:air");
        },
        restoreMoved(snapshot, move): void {
          world.structureManager.place(snapshot.structureId, dimension, move.source, {
            includeBlocks: true,
            includeEntities: false,
          });
        },
        restoreTerminal(snapshot): void {
          world.structureManager.place(snapshot.structureId, dimension, snapshot.location, {
            includeBlocks: true,
            includeEntities: false,
          });
        },
        verifyMoved(snapshot, move): void {
          const restoredTypeId = dimension.getBlock(move.source)?.typeId;
          if (!restoredTypeId || restoredTypeId !== snapshot.typeId) {
            throw new Error(`移动方块校验失败 ${blockLocationKey(move.source)}`);
          }
        },
        verifyTerminal(snapshot): void {
          const restoredTypeId = dimension.getBlock(snapshot.location)?.typeId;
          if (!restoredTypeId || restoredTypeId !== snapshot.typeId) {
            throw new Error(`末端方块校验失败 ${blockLocationKey(snapshot.location)}`);
          }
        },
        restoreCheckpoint(savedCheckpoint): void {
          world.structureManager.place(savedCheckpoint.structureId, dimension, savedCheckpoint.location, {
            includeBlocks: true,
            includeEntities: false,
          });
        },
      }
    );
    movedSnapshots.push(...commitResult.movedSnapshots);
    checkpoint = commitResult.checkpoint;
    transaction.mutated = commitResult.mutated;

    if (commitResult.status === "completed") {
      const restoredFragileBlocks = fragileBlockCache.restoreAffected(dimension, rollbackLocations);
      const restoredDestroyedContainers = terminalSnapshots.filter((snapshot) => snapshot.cacheOwned);
      removeNewPistonDrops(dimension, rollbackLocations, existingItemIds);
      scheduleDestroyedContainerDropCleanup(dimension, restoredDestroyedContainers, transaction.startedTick);
      transaction.status = "completed";
      SystemLog.warn(
        `[Land] 已阻止跨领地活塞移动：${protectedLand.name} (${protectedLand.owner}) @ ${blockLocationKey(pistonLocation)}` +
          `，阶段=${transaction.phase} 移动=${moves.length} 结果=completed` +
          `，恢复脆弱方块 ${restoredFragileBlocks} 个，恢复特殊容器 ${restoredDestroyedContainers.length} 个`
      );
    } else if (commitResult.status === "precommit-failed") {
      transaction.status = "aborted";
      reportPistonTransactionFailure(
        transaction,
        pistonLocation,
        moves,
        "precommit-snapshot-failed",
        commitResult.error
      );
    } else if (commitResult.status === "commit-reverted") {
      transaction.status = "aborted";
      reportPistonTransactionFailure(transaction, pistonLocation, moves, "commit-reverted", commitResult.error);
    } else {
      transaction.status = "aborted";
      keepCheckpoint = true;
      reportPistonTransactionFailure(
        transaction,
        pistonLocation,
        moves,
        `checkpoint-restore-failed:${checkpoint?.structureId ?? "missing"}`,
        commitResult.checkpointError
      );
    }
    cleanup();
  };

  transaction.status = "waiting";
  system.runTimeout(() => finishRollback(1), 1);
}

function landBreakAttemptKey(player: Player, block: { location: Vector3; dimension: { id: string } }): string {
  const { location } = block;
  return `${player.id}:${block.dimension.id}:${Math.floor(location.x)},${Math.floor(location.y)},${Math.floor(location.z)}`;
}

function logLandBreakAttemptOnce(player: Player, block: any, land: ILand): void {
  const key = landBreakAttemptKey(player, block);
  const now = Date.now();
  const prev = recentLandBreakAttemptLog.get(key) ?? 0;
  if (now - prev < LAND_BREAK_ATTEMPT_LOG_COOLDOWN_MS) return;

  recentLandBreakAttemptLog.set(key, now);
  pruneExpiredEntries(recentLandBreakAttemptLog, now, LAND_BREAK_ATTEMPT_LOG_COOLDOWN_MS);
  behaviorLog.logLandBreakAttempt(player, block.typeId, block.location, block.dimension.id, {
    name: land.name,
    owner: land.owner,
  });
}

function warnDeniedLandBreaking(player: Player, block: any, land: ILand): void {
  const key = landBreakAttemptKey(player, block);
  landBreakWarningState.set(player.id, key);
  logLandBreakAttemptOnce(player, block, land);

  system.run(() => {
    const p = getOnlineRealPlayers().find((pl) => pl.id === player.id);
    if (!p) return;
    useNotify("actionbar", p, color.red(`无权限破坏 ${color.yellow(stripLandDisplaySection(land.owner))} 的领地方块`));
  });
}

function warnDeniedLandEntityBreaking(player: Player, entity: Entity, land: ILand): void {
  const pseudoBlock = {
    typeId: entity.typeId,
    location: entity.location,
    dimension: entity.dimension,
  };
  logLandBreakAttemptOnce(player, pseudoBlock, land);

  system.run(() => {
    const p = getOnlineRealPlayers().find((pl) => pl.id === player.id);
    if (!p) return;
    useNotify(
      "actionbar",
      p,
      color.red(`无权限破坏 ${color.yellow(stripLandDisplaySection(land.owner))} 的领地展示实体`)
    );
  });
}

function ensureLandAuthDefaults(landData: ILand): void {
  // 修复旧存档burn权限初始化问题
  if (landData.public_auth.burn === undefined) {
    landData.public_auth.burn = false;
  }

  // 修复旧存档attackNeutralMobs权限初始化问题
  if (landData.public_auth.attackNeutralMobs === undefined) {
    landData.public_auth.attackNeutralMobs = false;
  }

  // 修复旧存档allowEnter权限初始化问题
  if (landData.public_auth.allowEnter === undefined) {
    landData.public_auth.allowEnter = true;
  }

  // 修复旧存档allowWater权限初始化问题
  if (landData.public_auth.allowWater === undefined) {
    landData.public_auth.allowWater = true;
  }

  // 修复旧存档allowWitherBoss权限初始化问题：默认不允许凋零BOSS进入领地
  if (landData.public_auth.allowWitherBoss === undefined) {
    landData.public_auth.allowWitherBoss = false;
  }

  if (landData.config_public_auth && landData.config_public_auth.allowWitherBoss === undefined) {
    landData.config_public_auth.allowWitherBoss = false;
  }
}

function getNearestOutsideLandPosition(location: Vector3, land: ILand): Vector3 {
  const minX = Math.min(land.vectors.start.x, land.vectors.end.x);
  const maxX = Math.max(land.vectors.start.x, land.vectors.end.x);
  const minZ = Math.min(land.vectors.start.z, land.vectors.end.z);
  const maxZ = Math.max(land.vectors.start.z, land.vectors.end.z);

  const candidates = [
    { distance: Math.abs(location.x - minX), position: { ...location, x: minX - WITHER_BOSS_EJECT_MARGIN } },
    { distance: Math.abs(location.x - maxX), position: { ...location, x: maxX + WITHER_BOSS_EJECT_MARGIN } },
    { distance: Math.abs(location.z - minZ), position: { ...location, z: minZ - WITHER_BOSS_EJECT_MARGIN } },
    { distance: Math.abs(location.z - maxZ), position: { ...location, z: maxZ + WITHER_BOSS_EJECT_MARGIN } },
  ];

  candidates.sort((a, b) => a.distance - b.distance);
  return candidates[0].position;
}

function ejectWitherBossFromLand(wither: Entity, land: ILand): void {
  try {
    const target = getNearestOutsideLandPosition(wither.location, land);
    wither.teleport(target, { dimension: wither.dimension });
    wither.clearVelocity();
  } catch (error) {
    SystemLog.warn(`[Land] failed to eject wither boss from protected land: ${error}`);
  }
}

function enforceWitherBossLandAccess(): void {
  for (const dimensionId of LAND_DIMENSION_IDS) {
    let withers: Entity[] = [];
    try {
      withers = world.getDimension(dimensionId).getEntities({ type: WITHER_BOSS_TYPE_ID });
    } catch (error) {
      continue;
    }

    for (const wither of withers) {
      try {
        const { isInside, insideLand } = landManager.testLand(wither.location, wither.dimension.id);
        if (!isInside || !insideLand) continue;
        if (insideLand.public_auth.allowWitherBoss === true) continue;
        ejectWitherBossFromLand(wither, insideLand);
      } catch (error) {
        // 忽略实体失效、维度卸载等瞬时错误
      }
    }
  }
}

function registerLandBreakingPreviewEvents(): void {
  subscribePreviewEvent(
    "playerStartBreakingBlock",
    (event: any) => {
      const { player, block } = event;
      if (!player || !block) return;

      const { isInside, insideLand } = landManager.testLand(block.location, block.dimension.id);
      if (!isInside || !insideLand || isLandBreakAllowed(player, insideLand)) return;

      warnDeniedLandBreaking(player, block, insideLand);
    },
    "playerStartBreakingBlock"
  );

  subscribePreviewEvent(
    "playerCancelBreakingBlock",
    (event: any) => {
      const { player, block } = event;
      if (!player) return;

      const activeKey = landBreakWarningState.get(player.id);
      if (!activeKey) return;
      if (block && activeKey !== landBreakAttemptKey(player, block)) return;

      landBreakWarningState.delete(player.id);
      system.run(() => {
        const p = getOnlineRealPlayers().find((pl) => pl.id === player.id);
        p?.onScreenDisplay.setActionBar("");
      });
    },
    "playerCancelBreakingBlock"
  );
}

function getTargetLocationFromUseOn(blockLocation: Vector3, blockFace: string | number): Vector3 {
  const face = String(blockFace).toLowerCase();
  if (face === "up" || blockFace === 1) return { x: blockLocation.x, y: blockLocation.y + 1, z: blockLocation.z };
  if (face === "down" || blockFace === 0) return { x: blockLocation.x, y: blockLocation.y - 1, z: blockLocation.z };
  if (face === "north" || blockFace === 2) return { x: blockLocation.x, y: blockLocation.y, z: blockLocation.z - 1 };
  if (face === "south" || blockFace === 3) return { x: blockLocation.x, y: blockLocation.y, z: blockLocation.z + 1 };
  if (face === "west" || blockFace === 4) return { x: blockLocation.x - 1, y: blockLocation.y, z: blockLocation.z };
  if (face === "east" || blockFace === 5) return { x: blockLocation.x + 1, y: blockLocation.y, z: blockLocation.z };
  return { x: blockLocation.x, y: blockLocation.y + 1, z: blockLocation.z };
}

function isLandPlaceAllowed(player: Player, land: ILand): boolean {
  if (land.owner === player.name) return true;
  if (isAdmin(player)) return true;
  if (landManager.isPlayerTrustedOnLand(land, player.name)) return true;
  return land.public_auth.place === true;
}

function warnDeniedLandUse(player: Player, ownerName: string): void {
  useNotify("chat", player, color.red(`这里是 ${color.yellow(ownerName)} ${color.red("的领地，你没有权限这么做！")}`));
}

function locationDistanceSq(a: Vector3, b: Vector3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

function normalizeDimensionId(dimensionId: string): string {
  return dimensionId.replace(/^minecraft:/, "");
}

function isSensitivePlacedEntityType(typeId: string): boolean {
  for (const types of LAND_SENSITIVE_ENTITY_PLACE_ITEMS.values()) {
    if (types.includes(typeId)) return true;
  }
  return false;
}

function cleanupSensitivePlacementRecords(): void {
  const minTick = system.currentTick - LAND_SENSITIVE_ENTITY_SPAWN_TRACK_TICKS;
  for (let i = recentSensitiveEntitySpawns.length - 1; i >= 0; i--) {
    if (recentSensitiveEntitySpawns[i].tick < minTick) {
      recentSensitiveEntitySpawns.splice(i, 1);
    }
  }
  for (let i = pendingDeniedSensitivePlacements.length - 1; i >= 0; i--) {
    if (pendingDeniedSensitivePlacements[i].tick < minTick) {
      pendingDeniedSensitivePlacements.splice(i, 1);
    }
  }
}

function removeDeniedSpawnedEntities(record: DeniedSensitivePlacementRecord): void {
  const entityTypes = LAND_SENSITIVE_ENTITY_PLACE_ITEMS.get(record.itemTypeId);
  if (!entityTypes) return;

  const dimId = normalizeDimensionId(record.dimensionId);
  for (const spawn of recentSensitiveEntitySpawns) {
    if (spawn.dimensionId !== dimId) continue;
    if (!entityTypes.includes(spawn.typeId)) continue;
    if (locationDistanceSq(spawn.location, record.targetLocation) > 4) continue;
    try {
      if (spawn.entity.isValid) spawn.entity.remove();
    } catch (_) {}
  }
}

function registerDeniedSensitivePlacement(record: DeniedSensitivePlacementRecord): void {
  pendingDeniedSensitivePlacements.push(record);
  system.run(() => {
    removeDeniedSpawnedEntities(record);
    const index = pendingDeniedSensitivePlacements.indexOf(record);
    if (index >= 0) pendingDeniedSensitivePlacements.splice(index, 1);
  });
}

function handleSensitiveEntitySpawn(entity: Entity): void {
  if (!isSensitivePlacedEntityType(entity.typeId)) return;

  cleanupSensitivePlacementRecords();
  const spawn: SensitiveEntitySpawnRecord = {
    id: entity.id,
    typeId: entity.typeId,
    dimensionId: normalizeDimensionId(entity.dimension.id),
    location: { ...entity.location },
    tick: system.currentTick,
    entity,
  };
  recentSensitiveEntitySpawns.push(spawn);

  for (const record of pendingDeniedSensitivePlacements) {
    if (record.dimensionId !== spawn.dimensionId) continue;
    const entityTypes = LAND_SENSITIVE_ENTITY_PLACE_ITEMS.get(record.itemTypeId);
    if (!entityTypes?.includes(spawn.typeId)) continue;
    if (locationDistanceSq(record.targetLocation, spawn.location) > 4) continue;
    try {
      entity.remove();
    } catch (_) {}
    break;
  }
}

function cleanupDeniedSensitivePlacement(
  playerName: string,
  ownerName: string,
  dimensionId: string,
  targetLocation: Vector3,
  itemTypeId: string
): void {
  system.run(() => {
    const dimension = world.getDimension(normalizeDimensionId(dimensionId) as any);

    const fluidTypes = LAND_SENSITIVE_FLUID_ITEMS.get(itemTypeId);
    if (fluidTypes) {
      const block = dimension.getBlock(targetLocation);
      if (block && fluidTypes.includes(block.typeId)) {
        try {
          block.setType("minecraft:air");
        } catch (_) {}
      }
    }

    if (LAND_SENSITIVE_ENTITY_PLACE_ITEMS.has(itemTypeId)) {
      registerDeniedSensitivePlacement({
        playerName,
        ownerName,
        itemTypeId,
        dimensionId: normalizeDimensionId(dimensionId),
        targetLocation,
        tick: system.currentTick,
      });
    }

    const player = getOnlineRealPlayers().find((p) => p.name === playerName);
    if (player) warnDeniedLandUse(player, ownerName);
  });
}

/**
 * 判断实体是否为敌对生物（会主动攻击玩家的生物）
 */
function isMonster(entity: Entity): boolean {
  // 检查实体是否有 'minecraft:type_family' 组件 (通常都有)
  const familiesComponent = entity.getComponent("minecraft:type_family");

  if (familiesComponent) {
    // 获取实体所属的族群列表
    const families: string[] = familiesComponent.getTypeFamilies();

    // 常见的敌对生物族群 ID
    const monsterFamilies = [
      "monster", // 几乎所有标准敌对生物都属于这个族群 (如僵尸, 骷髅, 蜘蛛)
      "undead", // 亡灵生物 (僵尸, 骷髅, 尸壳等)
      "arthropod", // 节肢动物 (蜘蛛, 洞穴蜘蛛等)
    ];

    // 检查实体是否属于任何一个怪物族群
    return families.some((family) => monsterFamilies.includes(family));
  }

  return false; // 如果无法获取族群信息，则认为不是
}

/**
 * 清除领地内的燃烧方块（通过getBlocks）
 */
function clearLandFireByGetBlocks(landData: ILand): void {
  const landArea = new BlockVolume(landData.vectors.start, landData.vectors.end);
  const blocks = world.getDimension(landData.dimension).getBlocks(landArea, {
    includeTypes: ["minecraft:lava", "minecraft:flowing_lava", "minecraft:fire", "minecraft:soul_fire"],
  });

  const blocksIterator = blocks.getBlockLocationIterator();
  for (const blockLocation of blocksIterator) {
    const block = world.getDimension(landData.dimension).getBlock(blockLocation);
    if (block) {
      block.setType("minecraft:air");
    }
  }
}

/**
 * 清除领地内的水方块（通过getBlocks）
 */
function clearLandWaterByGetBlocks(landData: ILand): void {
  const landArea = new BlockVolume(landData.vectors.start, landData.vectors.end);
  const blocks = world.getDimension(landData.dimension).getBlocks(landArea, {
    includeTypes: ["minecraft:water", "minecraft:flowing_water"],
  });

  const blocksIterator = blocks.getBlockLocationIterator();
  for (const blockLocation of blocksIterator) {
    const block = world.getDimension(landData.dimension).getBlock(blockLocation);
    if (block) {
      block.setType("minecraft:air");
    }
  }
}

/**
 * 注册领地事件处理器
 */
export function registerLandEvents(): void {
  registerLandBreakingPreviewEvents();
  system.runTimeout(() => {
    purgeOrphanedDestroyedContainerSnapshots();
  }, 40);

  // ==================== 定时任务 ====================

  taskScheduler.register({
    id: "land.fragileBlockCacheWarmup",
    label: "领地脆弱方块缓存预热",
    category: "land",
    intervalTicks: 1200,
    skipIfRunning: true,
    // BDS 1.26.61.1 会为 runJob 中的大量方块句柄保留原生内存；脆弱
    // 方块缓存改为在实际活塞/方块事件中懒捕获，避免后台预热造成持续膨胀。
    when: () => false,
    run: scheduleFragileBlockCacheWarmup,
  });

  /**
   * 领地标记点管理和燃烧方块清理
   */
  taskScheduler.register({
    id: "land.markerCleanup",
    label: "领地标记与方块清理",
    category: "land",
    intervalTicks: 100,
    when: () => setting.getState("land") === true && getOnlineRealPlayers().length > 0,
    run: () => {
      // 1. 清除过期的领地标记坐标点
      landAreas.forEach((landArea, playerId) => {
        if (landArea.lastChangeTime < Date.now() - 1000 * 60 * 10) {
          const player = getOnlineRealPlayers().find((p) => p.name === playerId);
          player?.sendMessage(color.red("领地标记坐标点已过期，请重新设置"));
          if (player) {
            landParticle.clearLandSelectionGuide(player);
          }
          landAreas.delete(playerId);
        }

        const player = getOnlineRealPlayers().find((p) => p.name === playerId);
        if (player) {
          landParticle.createLandSelectionGuide(player, buildLandSelectionGuide(player, landArea));
        }
      });

      // 2. 清除所有领地内的燃烧方块
      const lands = landManager.getLandList();
      for (const landName in lands) {
        const landData = lands[landName];
        ensureLandAuthDefaults(landData);

        // 清除燃烧方块
        if (!landData.public_auth.burn) {
          try {
            clearLandFireByGetBlocks(landData);
          } catch (error) {
            // 忽略区块未加载等错误
          }
        }

        // 清除水方块
        if (!landData.public_auth.allowWater) {
          try {
            clearLandWaterByGetBlocks(landData);
          } catch (error) {
            // 忽略区块未加载等错误
          }
        }
      }
    },
  });

  /**
   * 凋零BOSS进入权限检查
   */
  taskScheduler.register({
    id: "land.witherBossCheck",
    label: "凋零 BOSS 权限检查",
    category: "land",
    intervalTicks: Math.max(100, WITHER_BOSS_CHECK_INTERVAL_TICKS),
    when: () => setting.getState("land") === true && getOnlineRealPlayers().length > 0,
    run: () => {
      enforceWitherBossLandAccess();
    },
  });

  /** 玩家个人开关：按距离和总预算显示附近领地，优先当前领地。 */
  taskScheduler.register({
    id: "land.boundaryParticleDisplay",
    label: "领地范围常显",
    category: "land",
    intervalTicks: 20,
    when: () => setting.getState("land") === true,
    run: () => {
      const level = getLandParticleLevel();
      if (level === "off" || system.currentTick % FRAME_REFRESH_TICKS >= 20) return;
      const detail: BoundaryDetail = level;
      getOnlineRealPlayers().forEach((p) => {
        if (!PlayerSetting.getLandBoundaryParticlesEnabled(p)) {
          return;
        }

        const lands = getNearbyLandsForBoundaryDisplay(p, detail);
        const perLandBudget = Math.floor(FRAME_PROFILES[detail].particles / Math.max(1, lands.length));
        for (const land of lands) {
          const budget = { remaining: perLandBudget };
          try {
            landParticle.createLandAmbientBoundary(p, [land.vectors.start, land.vectors.end], {
              seed: `${land.name}:${land.owner}`,
              variant: getLandBoundaryVariantForPlayer(land, p),
              detail,
              budget,
              active: () =>
                setting.getState("land") === true &&
                getLandParticleLevel() === detail &&
                PlayerSetting.getLandBoundaryParticlesEnabled(p),
            });
          } catch (error) {
            // 忽略粒子生成错误
          }
        }
      });
    },
  });

  /**
   * 玩家进入/离开领地提示和权限检查
   */
  taskScheduler.register({
    id: "land.enterLeaveDetect",
    label: "领地进入离开检测",
    category: "land",
    intervalTicks: 5,
    when: () => setting.getState("land") === true,
    run: () => {
      getOnlineRealPlayers().forEach((p) => {
        if (!isMoving(p)) return;
        if (p.location.y <= -63) return;

        const location = p.dimension.getBlock(p.location)?.location;
        const { isInside, insideLand } = landManager.testLand(location ?? p.location, p.dimension.id);

        // 进入领地
        if (isInside && insideLand && !LandLog.get(p.name)) {
          // 检查是否允许进入
          if (!insideLand.public_auth.allowEnter) {
            // 非管理员且非领地信任对象（含公会领地同公会成员）则传送出去
            if (!isAdmin(p) && !landManager.isPlayerTrustedOnLand(insideLand, p.name)) {
              // 计算领地外最近的安全位置
              const landMin = {
                x: Math.min(insideLand.vectors.start.x, insideLand.vectors.end.x),
                y: Math.min(insideLand.vectors.start.y, insideLand.vectors.end.y),
                z: Math.min(insideLand.vectors.start.z, insideLand.vectors.end.z),
              };
              const landMax = {
                x: Math.max(insideLand.vectors.start.x, insideLand.vectors.end.x),
                y: Math.max(insideLand.vectors.start.y, insideLand.vectors.end.y),
                z: Math.max(insideLand.vectors.start.z, insideLand.vectors.end.z),
              };

              // 找到最近的边界点
              const playerPos = p.location;
              let teleportPos = { ...playerPos };

              // 计算到各边界的距离，选择最近的边界
              const distToMinX = Math.abs(playerPos.x - landMin.x);
              const distToMaxX = Math.abs(playerPos.x - landMax.x);
              const distToMinZ = Math.abs(playerPos.z - landMin.z);
              const distToMaxZ = Math.abs(playerPos.z - landMax.z);

              if (distToMinX <= distToMaxX && distToMinX <= distToMinZ && distToMinX <= distToMaxZ) {
                teleportPos.x = landMin.x - 1;
              } else if (distToMaxX <= distToMinZ && distToMaxX <= distToMaxZ) {
                teleportPos.x = landMax.x + 1;
              } else if (distToMinZ <= distToMaxZ) {
                teleportPos.z = landMin.z - 1;
              } else {
                teleportPos.z = landMax.z + 1;
              }

              // 确保Y坐标在合理范围内
              teleportPos.y = Math.max(landMin.y, Math.min(landMax.y + 1, playerPos.y));

              // 先显示统一的领地边界，让玩家知道领地范围（传送前显示一次）
              try {
                showUnifiedLandBoundary(p, insideLand);
              } catch (error) {
                // 忽略粒子生成错误
              }

              // 传送玩家
              try {
                p.teleport(teleportPos, { dimension: p.dimension });
                useNotify(
                  "chat",
                  p,
                  color.red(`这里是 ${color.yellow(insideLand.owner)} ${color.red("的领地，您没有权限进入！")}`)
                );

                // 传送后再次显示轮廓，确保玩家在领地外也能看到
                system.runTimeout(() => {
                  try {
                    const playerAfterTeleport = getOnlineRealPlayers().find((pl) => pl.name === p.name);
                    if (playerAfterTeleport) {
                      showUnifiedLandBoundary(playerAfterTeleport, insideLand);
                    }
                  } catch (error) {
                    // 忽略粒子生成错误
                  }
                }, 5); // 延迟5 tick，确保传送完成
              } catch (error) {
                // 传送失败，忽略
              }
              return;
            }
          }

          if (insideLand.guildId) {
            const guildInfo = guildFacade.getGuildTagAndNameById(insideLand.guildId);
            // 仅 actionbar，不弹全屏 titleraw（音效与个人领地进入相同）
            try {
              p.playSound("random.pop", { volume: 0.45, pitch: 1.0 });
            } catch {
              /* ignore */
            }
            const ab = guildInfo
              ? `${color.gray("▸")} ${color.gold("公会领地")} ${color.aqua("[")}${color.yellow(stripLandDisplaySection(guildInfo.tag))}${color.aqua("]")} ${color.white(
                  stripLandDisplaySection(guildInfo.name)
                )} ${color.darkGray("·")} ${color.lightPurple("『")}${stripLandDisplaySection(insideLand.name)}${color.lightPurple("』")} ${color.gray("◂")}`
              : `${color.gray("▸")} ${color.gold("公会领地")} ${color.lightPurple("『")}${stripLandDisplaySection(insideLand.name)}${color.lightPurple("』")} ${color.gray("(数据异常)")}`;
            useNotify("actionbar", p, ab);
          } else {
            try {
              p.playSound("random.pop", { volume: 0.45, pitch: 1.0 });
            } catch {
              /* ignore */
            }
            const ownerDisp = stripLandDisplaySection(insideLand.owner);
            const landDisp = stripLandDisplaySection(insideLand.name);
            const ab = `${color.gray("▸")} ${color.gold("个人领地")} ${color.aqua("[")}${color.yellow(ownerDisp)}${color.aqua("]")} ${color.darkGray("·")} ${color.lightPurple("『")}${landDisp}${color.lightPurple("』")} ${color.gray("◂")}`;
            useNotify("actionbar", p, ab);
          }

          try {
            showUnifiedLandBoundary(p, insideLand);
          } catch (error) {}

          LandLog.set(p.name, insideLand);
        }
        // 离开领地
        else if (!isInside && LandLog.get(p.name)) {
          const landData = LandLog.get(p.name);
          if (landData) {
            if (landData.guildId) {
              const guildInfo = guildFacade.getGuildTagAndNameById(landData.guildId);
              // 仅 actionbar，不弹全屏 titleraw（音效与个人领地离开相同）
              try {
                p.playSound("random.click", { volume: 0.4, pitch: 1.0 });
              } catch {
                /* ignore */
              }
              const ab = guildInfo
                ? `${color.gray("▹")} ${color.darkGray("已离开")} ${color.aqua("[")}${color.yellow(stripLandDisplaySection(guildInfo.tag))}${color.aqua("]")} ${color.white(
                    stripLandDisplaySection(guildInfo.name)
                  )} ${color.darkGray("·")} ${color.lightPurple("『")}${stripLandDisplaySection(landData.name)}${color.lightPurple("』")} ${color.gray("▸")}`
                : `${color.gray("▹")} ${color.darkGray("已离开")} ${color.lightPurple("『")}${stripLandDisplaySection(landData.name)}${color.lightPurple("』")} ${color.gray("(数据异常)")}`;
              useNotify("actionbar", p, ab);
            } else {
              try {
                p.playSound("random.click", { volume: 0.4, pitch: 1.0 });
              } catch {
                /* ignore */
              }
              const ownerDisp = stripLandDisplaySection(landData.owner);
              const landDisp = stripLandDisplaySection(landData.name);
              const ab = `${color.gray("▹")} ${color.darkGray("已离开")} ${color.aqua("[")}${color.yellow(ownerDisp)}${color.aqua("]")} ${color.darkGray("·")} ${color.lightPurple("『")}${landDisp}${color.lightPurple("』")} ${color.gray("▸")}`;
              useNotify("actionbar", p, ab);
            }

            try {
              showUnifiedLandBoundary(p, landData);
            } catch (error) {}

            LandLog.delete(p.name);
          }
        }
      });
    },
  });

  // ==================== 领地标记事件 ====================

  /**
   * 使用木棍标记领地坐标点
   */
  world.afterEvents.entityHitBlock.subscribe((event) => {
    const { damagingEntity, hitBlock: block } = event;

    if (damagingEntity.typeId !== "minecraft:player") return;
    const source = damagingEntity as Player;

    // @ts-ignore
    const itemTypeId = source?.getComponent("minecraft:equippable")?.getEquipment("Mainhand")?.typeId;
    if (itemTypeId !== "minecraft:stick") return;

    debounce(
      () => {
        const playerId = source.name;
        let landArea = landAreas.get(playerId) || { lastChangeTime: Date.now() };

        if (source.isSneaking) {
          // 潜行 + 木棍 = 设置结束点
          const endPos = {
            x: block.location.x,
            y: block.location.y + 1,
            z: block.location.z,
          };
          source.sendMessage(color.yellow(`已设置领地结束点：${endPos.x} ${endPos.y} ${endPos.z}`));
          source.sendMessage(color.gray("领地范围已锁定，可打开领地申请确认创建。"));
          landArea.end = endPos;
          landArea.lastChangeTime = Date.now();
        } else {
          // 木棍 = 设置起始点
          const startPos = {
            x: block.location.x,
            y: block.location.y + 1,
            z: block.location.z,
          };
          source.sendMessage(color.yellow(`已设置领地起始点：${startPos.x} ${startPos.y} ${startPos.z}`));
          source.sendMessage(color.gray("移动时会实时预览范围；潜行并用木棍点击方块设置终点。"));
          source.sendMessage(color.aqua("取消圈地：潜行并手持木棍长按空气（不要对着方块）。"));
          landArea.start = startPos;
          landArea.lastChangeTime = Date.now();
        }

        landAreas.set(playerId, landArea);
        landParticle.createLandSelectionGuide(source, buildLandSelectionGuide(source, landArea));
        try {
          source.playSound(source.isSneaking ? "random.orb" : "random.click");
        } catch {
          // 忽略音效不可用。
        }
      },
      1000,
      source
    );
  });

  world.afterEvents.itemUse.subscribe((event) => {
    const { source, itemStack } = event;
    if (!source || source.typeId !== "minecraft:player") return;
    if (itemStack?.typeId !== "minecraft:stick") return;
    const player = source as Player;
    if (player.isSneaking) {
      cancelLandSelection(player);
      return;
    }

    // 1.26.70 精准射线远程圈地选点：非潜行手持木棍右键指向远处方块，依次设置起点/终点
    if (setting.getState("land") !== true) return;
    const hit = player.getBlockFromViewDirection({ maxDistance: 32, usePreciseRaycast: true });
    if (!hit?.block) return;

    const loc = { x: hit.block.location.x, y: hit.block.location.y + 1, z: hit.block.location.z };
    const playerId = player.name;
    const landArea = landAreas.get(playerId) || {
      lastChangeTime: Date.now(),
    };

    if (!landArea.start || (landArea.start && landArea.end)) {
      landArea.start = loc;
      landArea.end = undefined;
      landArea.lastChangeTime = Date.now();
      useNotify(
        "chat",
        player,
        color.green(`已通过精准射线设置领地起点：${color.yellow(`${loc.x}, ${loc.y}, ${loc.z}`)}（再次右键设置终点）`)
      );
    } else {
      landArea.end = loc;
      landArea.lastChangeTime = Date.now();
      useNotify(
        "chat",
        player,
        color.green(`已通过精准射线设置领地终点：${color.yellow(`${loc.x}, ${loc.y}, ${loc.z}`)}`)
      );
    }

    landAreas.set(playerId, landArea);
    landParticle.createLandSelectionGuide(player, buildLandSelectionGuide(player, landArea));
    try {
      player.playSound(landArea.end ? "random.orb" : "random.click");
    } catch {
      // ignore sound failures
    }
  });

  const itemStartUseOn = (world.afterEvents as any).itemStartUseOn;
  if (typeof itemStartUseOn?.subscribe === "function") {
    itemStartUseOn.subscribe((event: any) => {
      const player = event.source as Player | undefined;
      const itemTypeId = event.itemStack?.typeId as string | undefined;
      const block = event.block;
      if (!player || player.typeId !== "minecraft:player" || !itemTypeId || !block?.location || !block.dimension?.id) {
        return;
      }
      if (!LAND_SENSITIVE_ENTITY_PLACE_ITEMS.has(itemTypeId) && !LAND_SENSITIVE_FLUID_ITEMS.has(itemTypeId)) return;

      const targetLocation = getTargetLocationFromUseOn(block.location, event.blockFace);
      const { isInside, insideLand } = landManager.testLand(targetLocation, block.dimension.id);
      if (!isInside || !insideLand) return;
      if (isLandPlaceAllowed(player, insideLand)) return;

      cleanupDeniedSensitivePlacement(player.name, insideLand.owner, block.dimension.id, targetLocation, itemTypeId);
    });
  }

  world.afterEvents.entitySpawn.subscribe((event) => {
    trackPistonDestroyedContainerDrop(event.entity);
    handleSensitiveEntitySpawn(event.entity);
  });

  world.afterEvents.blockContainerClosed.subscribe((event) => {
    if (!isPistonDestroyedContainerType(event.block.typeId)) return;
    if (shouldCacheFragileBlockAt(event.block.location, event.block.dimension.id)) {
      fragileBlockCache.captureBlock(event.block);
    } else {
      fragileBlockCache.remove(event.block.dimension.id, event.block.location);
    }
  });

  // 仅记录成功发生的红石相关操作，用于非法活塞事件的“疑似操作者”审计归因。
  world.afterEvents.playerPlaceBlock.subscribe((event) => {
    const typeId = event.block.typeId;
    if (shouldCacheFragileBlockAt(event.block.location, event.block.dimension.id)) {
      fragileBlockCache.captureBlock(event.block);
    } else {
      fragileBlockCache.remove(event.block.dimension.id, event.block.location);
    }
    if (isPistonBlockType(typeId)) {
      recordPistonAttributionAction(
        event.player,
        event.block.location,
        event.block.dimension.id,
        typeId,
        "placePiston",
        event.block.localizationKey
      );
      try {
        const facingState = event.block.permutation.getState("facing_direction");
        const direction = typeof facingState === "number" ? PISTON_FACING_DIRECTIONS[facingState] : undefined;
        if (direction) {
          const corridorEnd = {
            x: event.block.location.x + direction.x * 13,
            y: event.block.location.y + direction.y * 13,
            z: event.block.location.z + direction.z * 13,
          };
          const corridorCandidates = getPistonCandidateLands(
            event.block.location,
            [
              {
                source: { x: corridorEnd.x - 1, y: corridorEnd.y - 1, z: corridorEnd.z - 1 },
                destination: { x: corridorEnd.x + 1, y: corridorEnd.y + 1, z: corridorEnd.z + 1 },
              },
            ],
            event.block.dimension.id
          );
          fragileBlockCache.refreshPistonCorridor(
            event.block.dimension,
            event.block.location,
            direction,
            (location) => getPistonProtectedLandFromCandidates(location, corridorCandidates) !== null
          );
        }
      } catch {
        /* piston activation fallback still uses the warmed land cache */
      }
    } else if (isPistonRedstoneComponent(typeId)) {
      recordPistonAttributionAction(
        event.player,
        event.block.location,
        event.block.dimension.id,
        typeId,
        "placeRedstone",
        event.block.localizationKey
      );
    }
  });

  world.afterEvents.playerBreakBlock.subscribe((event) => {
    const typeId = event.brokenBlockPermutation.type.id;
    fragileBlockCache.remove(event.block.dimension.id, event.block.location);
    if (!isPistonRedstoneComponent(typeId)) return;
    recordPistonAttributionAction(
      event.player,
      event.block.location,
      event.block.dimension.id,
      typeId,
      "breakRedstone",
      event.brokenBlockPermutation.localizationKey
    );
  });

  world.afterEvents.playerInteractWithBlock.subscribe((event) => {
    if (isFragilePistonAffectedBlock(event.block.typeId) || isPistonDestroyedContainerType(event.block.typeId)) {
      const dimension = event.block.dimension;
      const location = { ...event.block.location };
      // 告示牌编辑界面会晚于交互事件提交；延迟刷新可取得最终文字。
      system.runTimeout(
        () => {
          try {
            const block = dimension.getBlock(location);
            if (block && shouldCacheFragileBlockAt(location, dimension.id)) fragileBlockCache.captureBlock(block);
            else fragileBlockCache.remove(dimension.id, location);
          } catch {
            /* ignore unloaded blocks */
          }
        },
        event.block.typeId.includes("sign") ? 20 : 1
      );
    }
    const action = isDirectPistonActivator(event.block.typeId);
    if (!action) return;
    recordPistonAttributionAction(
      event.player,
      event.block.location,
      event.block.dimension.id,
      event.block.typeId,
      action,
      event.block.localizationKey
    );
  });

  // ==================== 领地保护事件 ====================

  /**
   * 玩家放置方块
   */
  world.beforeEvents.playerPlaceBlock.subscribe((event) => {
    const { player, block } = event;
    const { isInside, insideLand } = landManager.testLand(block.location, block.dimension.id);

    if (!isInside || !insideLand) return;
    if (insideLand.owner === player.name) return;
    if (isAdmin(player)) return;
    if (landManager.isPlayerTrustedOnLand(insideLand, player.name)) return;
    if (insideLand.public_auth.place) return;

    // 检查是否是水方块
    const blockTypeId = block.typeId;
    if (blockTypeId === "minecraft:water" || blockTypeId === "minecraft:flowing_water") {
      // 如果不允许水，则取消放置
      if (!insideLand.public_auth.allowWater) {
        event.cancel = true;
        const playerName = player.name;
        const ownerName = insideLand.owner;
        system.run(() => {
          const p = getOnlineRealPlayers().find((pl) => pl.name === playerName);
          if (p) {
            useNotify("chat", p, color.red(`这里是 ${color.yellow(ownerName)} ${color.red("的领地，不允许放置水！")}`));
          }
        });
        return;
      }
    }

    event.cancel = true;
    // 必须延迟发送消息，beforeEvents 中直接调用 sendMessage 可能导致事件处理异常
    const playerName = player.name;
    const ownerName = insideLand.owner;
    system.run(() => {
      const p = getOnlineRealPlayers().find((pl) => pl.name === playerName);
      if (p) {
        useNotify("chat", p, color.red(`这里是 ${color.yellow(ownerName)} ${color.red("的领地，你没有权限这么做！")}`));
      }
    });
  });

  /**
   * 玩家破坏方块
   */
  world.beforeEvents.playerBreakBlock.subscribe((event) => {
    const { player, block } = event;
    const { isInside, insideLand } = landManager.testLand(block.location, block.dimension.id);

    if (!isInside || !insideLand) return;
    if (isLandBreakAllowed(player, insideLand)) return;

    event.cancel = true;
    warnDeniedLandBreaking(player, block, insideLand);
    // 必须延迟发送消息，beforeEvents 中直接调用 sendMessage 可能导致事件处理异常
    const playerName = player.name;
    const ownerName = insideLand.owner;
    system.run(() => {
      const p = getOnlineRealPlayers().find((pl) => pl.name === playerName);
      if (p) {
        useNotify("chat", p, color.red(`这里是 ${color.yellow(ownerName)} ${color.red("的领地，你没有权限这么做！")}`));
      }
    });
  });

  /**
   * 玩家与方块交互
   */
  world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
    const { player, block, itemStack } = event;
    // 实体物品不会触发 playerPlaceBlock；检查实际放置点，覆盖从领地外向内放置。
    if (itemStack && LAND_SENSITIVE_ENTITY_PLACE_ITEMS.has(itemStack.typeId)) {
      const targetLocation = getTargetLocationFromUseOn(block.location, event.blockFace);
      const targetLand = landManager.testLand(targetLocation, block.dimension.id).insideLand;
      if (targetLand && !isLandPlaceAllowed(player, targetLand)) {
        event.cancel = true;
        const ownerName = targetLand.owner;
        system.run(() => warnDeniedLandUse(player, ownerName));
        return;
      }
    }
    const { isInside, insideLand } = landManager.testLand(block.location, block.dimension.id);

    if (!isInside || !insideLand) return;
    if (insideLand.owner === player.name) return;
    if (isAdmin(player)) return;
    if (landManager.isPlayerTrustedOnLand(insideLand, player.name)) return;

    // 检查是否是副手物品交互（防止使用副手放置方块）
    const equippableComponent = player.getComponent(EntityEquippableComponent.componentId) as EntityEquippableComponent;
    if (equippableComponent) {
      const offhandItem = equippableComponent.getEquipmentSlot(EquipmentSlot.Offhand);
      if (offhandItem && offhandItem.hasItem()) {
        const offhandItemStack = offhandItem.getItem();
        // 如果副手有物品且主手没有物品，或者副手物品是可以放置方块的物品（如水桶、岩浆桶等）
        if (offhandItemStack) {
          const offhandTypeId = offhandItemStack.typeId;
          // 检查是否是可能用于放置方块的物品
          if (
            offhandTypeId.includes("bucket") ||
            offhandTypeId.includes("water") ||
            offhandTypeId.includes("lava") ||
            offhandTypeId.includes("torch") ||
            offhandTypeId.includes("sign") ||
            offhandTypeId.includes("boat")
          ) {
            // 检查主手是否有物品
            const mainhandItem = equippableComponent.getEquipmentSlot(EquipmentSlot.Mainhand);
            if (!mainhandItem || !mainhandItem.hasItem()) {
              // 主手没有物品，可能是用副手放置的，需要检查权限
              if (!insideLand.public_auth.place) {
                event.cancel = true;
                const playerName = player.name;
                const ownerName = insideLand.owner;
                system.run(() => {
                  const p = getOnlineRealPlayers().find((pl) => pl.name === playerName);
                  if (p) {
                    useNotify(
                      "chat",
                      p,
                      color.red(
                        `这里是 ${color.yellow(ownerName)} ${color.red("的领地，你没有权限使用副手放置方块！")}`
                      )
                    );
                  }
                });
                return;
              }
            }
          }
        }
      }
    }

    // 延迟发送领地警告消息的辅助函数
    const sendLandWarning = (playerName: string, ownerName: string) => {
      system.run(() => {
        const p = getOnlineRealPlayers().find((pl) => pl.name === playerName);
        if (p) {
          useNotify(
            "chat",
            p,
            color.red(`这里是 ${color.yellow(ownerName)} ${color.red("的领地，你没有权限这么做！")}`)
          );
        }
      });
    };

    // 方块类型分类
    const chests = [
      MinecraftBlockTypes.Chest,
      MinecraftBlockTypes.EnderChest,
      MinecraftBlockTypes.Beehive,
      MinecraftBlockTypes.TrappedChest,
      MinecraftBlockTypes.Barrel,
      MinecraftBlockTypes.RedShulkerBox,
      MinecraftBlockTypes.OrangeShulkerBox,
      MinecraftBlockTypes.YellowShulkerBox,
      MinecraftBlockTypes.LimeShulkerBox,
      MinecraftBlockTypes.GreenShulkerBox,
      MinecraftBlockTypes.LightBlueShulkerBox,
      MinecraftBlockTypes.CyanShulkerBox,
      MinecraftBlockTypes.BlueShulkerBox,
      MinecraftBlockTypes.PurpleShulkerBox,
      MinecraftBlockTypes.MagentaShulkerBox,
      MinecraftBlockTypes.PinkShulkerBox,
      MinecraftBlockTypes.GrayShulkerBox,
      MinecraftBlockTypes.LightGrayShulkerBox,
      MinecraftBlockTypes.BlackShulkerBox,
      MinecraftBlockTypes.BrownShulkerBox,
      MinecraftBlockTypes.WhiteShulkerBox,
      MinecraftBlockTypes.UndyedShulkerBox,
    ];

    const buttons = [
      MinecraftBlockTypes.StoneButton,
      MinecraftBlockTypes.BambooButton,
      MinecraftBlockTypes.SpruceButton,
      MinecraftBlockTypes.BirchButton,
      MinecraftBlockTypes.CherryButton,
      MinecraftBlockTypes.JungleButton,
      MinecraftBlockTypes.AcaciaButton,
      MinecraftBlockTypes.DarkOakButton,
      MinecraftBlockTypes.CrimsonButton,
      MinecraftBlockTypes.WarpedButton,
      MinecraftBlockTypes.MangroveButton,
      MinecraftBlockTypes.PolishedBlackstoneButton,
      MinecraftBlockTypes.WoodenButton,
      MinecraftBlockTypes.Lever,
    ];

    const smelting = [
      MinecraftBlockTypes.Furnace,
      MinecraftBlockTypes.BlastFurnace,
      MinecraftBlockTypes.Smoker,
      MinecraftBlockTypes.Campfire,
      MinecraftBlockTypes.SmithingTable,
      MinecraftBlockTypes.Anvil,
      MinecraftBlockTypes.Grindstone,
      MinecraftBlockTypes.CartographyTable,
      MinecraftBlockTypes.Loom,
      MinecraftBlockTypes.EnchantingTable,
      MinecraftBlockTypes.Jukebox,
      MinecraftBlockTypes.Beacon,
      MinecraftBlockTypes.CraftingTable,
      MinecraftBlockTypes.RespawnAnchor,
      MinecraftBlockTypes.BrewingStand,
      MinecraftBlockTypes.Bed,
      // MinecraftBlockTypes.Stonecutter,
    ];

    const redstone = [
      MinecraftBlockTypes.Observer,
      MinecraftBlockTypes.DaylightDetector,
      MinecraftBlockTypes.DaylightDetectorInverted,
      MinecraftBlockTypes.UnpoweredRepeater,
      MinecraftBlockTypes.UnpoweredComparator,
    ];

    const fireItems = [
      "minecraft:fire_charge",
      "minecraft:flint_and_steel",
      "minecraft:water_bucket",
      "minecraft:lava_bucket",
    ];
    const blockTypeId = block.typeId;
    const itemTypeId = itemStack?.typeId ?? "";

    // 预先保存玩家名和领地主人名，避免在 system.run 中访问 beforeEvent 的对象
    const playerName = player.name;
    const ownerName = insideLand.owner;

    if (fireItems.includes(itemTypeId) && !insideLand.public_auth.burn) {
      event.cancel = true;
      sendLandWarning(playerName, ownerName);
      return;
    }

    // 检查箱子权限（兼容 1.26.70 自定义方块容器 BlockInventoryComponent、雕纹书架与唱片机联动箱子）
    let hasGenericInventory = false;
    try {
      hasGenericInventory = block.getComponent("minecraft:inventory") !== undefined;
    } catch {
      hasGenericInventory = false;
    }
    if (
      chests.includes(blockTypeId as MinecraftBlockTypes) ||
      blockTypeContainsAny(blockTypeId, CONTAINER_BLOCK_KEYWORDS) ||
      blockTypeId === "minecraft:chiseled_bookshelf" ||
      hasGenericInventory
    ) {
      if (!insideLand.public_auth.isChestOpen) {
        event.cancel = true;
        sendLandWarning(playerName, ownerName);
      }
      return;
    }

    // 1.26.70 脆冰与冰柱交互保护（防止无破坏权限访客触发碎裂或状态变动）
    if (blockTypeId === "minecraft:brittle_ice" || blockTypeId === "minecraft:icicle") {
      if (!isLandBreakAllowed(player, insideLand)) {
        event.cancel = true;
        sendLandWarning(playerName, ownerName);
        return;
      }
    }

    // 检查按钮权限
    if (
      buttons.includes(blockTypeId as MinecraftBlockTypes) ||
      blockTypeId.endsWith("_button") ||
      blockTypeContainsAny(blockTypeId, DOOR_BLOCK_KEYWORDS)
    ) {
      if (!insideLand.public_auth.useButton) {
        event.cancel = true;
        sendLandWarning(playerName, ownerName);
      }
      return;
    }

    // 检查告示牌权限
    if (blockTypeId.endsWith("sign")) {
      if (!insideLand.public_auth.useSign) {
        event.cancel = true;
        sendLandWarning(playerName, ownerName);
      }
      return;
    }

    // 检查红石权限
    if (redstone.includes(blockTypeId as MinecraftBlockTypes)) {
      if (!insideLand.public_auth.useRedstone) {
        event.cancel = true;
        sendLandWarning(playerName, ownerName);
      }
      return;
    }

    // 检查锻造类权限
    if (smelting.includes(blockTypeId as MinecraftBlockTypes) || blockTypeId.endsWith("_bed")) {
      if (!insideLand.public_auth.useSmelting) {
        event.cancel = true;
        sendLandWarning(playerName, ownerName);
      }
      return;
    }

    // 检查火焰物品权限
    if (!insideLand.public_auth.useBlock) {
      event.cancel = true;
      sendLandWarning(playerName, ownerName);
      return;
    }
  });

  /**
   * 玩家与实体交互
   */
  world.beforeEvents.playerInteractWithEntity.subscribe((event) => {
    const { player, target } = event;
    const { isInside, insideLand } = landManager.testLand(target.location, target.dimension.id);

    if (!isInside || !insideLand) return;
    if (
      target.typeId !== "minecraft:cushion" &&
      LAND_BREAK_PROTECTED_ENTITY_TYPE_IDS.has(target.typeId) &&
      !isLandBreakAllowed(player, insideLand)
    ) {
      event.cancel = true;
      warnDeniedLandEntityBreaking(player, target, insideLand);
      return;
    }
    if (insideLand.owner === player.name) return;
    if (isAdmin(player)) return;
    if (insideLand.public_auth.useEntity) return;
    if (landManager.isPlayerTrustedOnLand(insideLand, player.name)) return;

    event.cancel = true;
    // 必须延迟发送消息，beforeEvents 中直接调用 sendMessage 可能导致事件处理异常
    const playerName = player.name;
    const ownerName = insideLand.owner;
    system.run(() => {
      const p = getOnlineRealPlayers().find((pl) => pl.name === playerName);
      if (p) {
        useNotify("chat", p, color.red(`这里是 ${color.yellow(ownerName)} ${color.red("的领地，你没有权限这么做！")}`));
      }
    });
  });

  /**
   * 活塞跨领地保护。
   * Script API 目前没有可取消的 piston before-event，因此在活塞开始移动时保存实际附着方块，
   * 对非法跨边界移动移除活塞并在短延迟后恢复原方块（结构快照会保留容器等方块实体数据）。
   */
  world.afterEvents.pistonActivate.subscribe((event) => {
    const pistonBlock = event.block;
    const pistonLocation = {
      x: Math.floor(pistonBlock.location.x),
      y: Math.floor(pistonBlock.location.y),
      z: Math.floor(pistonBlock.location.z),
    };
    const dimension = pistonBlock.dimension;
    const dimensionId = dimension.id;

    let facingDirection: Vector3 | undefined;
    let apiAttachedLocations: Vector3[];
    const pistonTypeId = pistonBlock.typeId;
    const phase: PistonMovementPhase = event.isExpanding ? "expanding" : "retracting";
    try {
      const facingState = pistonBlock.permutation.getState("facing_direction");
      if (typeof facingState !== "number") return;
      facingDirection = PISTON_FACING_DIRECTIONS[facingState];
      if (!facingDirection) return;
      apiAttachedLocations = event.piston.getAttachedBlocksLocations();
    } catch (error) {
      SystemLog.error("[Land] 读取活塞附着方块失败", error);
      return;
    }
    const attachedLocations =
      phase === "expanding"
        ? reconcileExpansionAttachedLocations(dimension, pistonLocation, facingDirection, apiAttachedLocations)
        : apiAttachedLocations;
    if (attachedLocations.length === 0) return;

    let heightRange: { min: number; max: number };
    try {
      heightRange = dimension.heightRange;
    } catch (error) {
      SystemLog.error("[Land] 无法读取活塞所在维度高度范围", error);
      return;
    }
    const planResult = planPistonMovement({
      pistonLocation,
      facingDirection,
      phase,
      pistonTypeId,
      attachedLocations,
      minY: heightRange.min,
      maxY: heightRange.max - 1,
    });
    if (!planResult.ok) {
      logRejectedPistonObservation({
        pistonLocation,
        phase,
        attachedCount: attachedLocations.length,
        reason: planResult.reason,
      });
      return;
    }
    const { moves, terminalLocations, signature } = planResult.plan;
    if (moves.length === 0) return;
    const candidateLands = getPistonCandidateLands(pistonLocation, moves, dimensionId);
    if (candidateLands.length === 0) return;
    const denied = findDeniedPistonMove(
      pistonLocation,
      moves,
      (location) => getPistonProtectedLandFromCandidates(location, candidateLands),
      landProtectionKey
    );
    if (!denied) return;

    const eventKey = `${dimensionId}:${blockLocationKey(pistonLocation)}`;
    const activeTransaction = activePistonRollbackTransactions.get(eventKey);
    if (activeTransaction) {
      if (activeTransaction.signature === signature && activeTransaction.phase === phase) return;
      activeTransaction.status = "aborted";
      reportPistonTransactionFailure(activeTransaction, pistonLocation, moves, "conflicting-event-observed");
      return;
    }
    if (activePistonRollbackTransactions.size >= LAND_PISTON_MAX_ACTIVE_TRANSACTIONS) {
      SystemLog.warn(
        `[Land] 忽略非法活塞事件：阶段=${phase} 移动=${moves.length} 结果=transaction-capacity-exceeded` +
          ` @ ${blockLocationKey(pistonLocation)}`
      );
      return;
    }

    const previousTick = recentDeniedPistonEvents.get(eventKey);
    const shouldLog =
      previousTick === undefined || system.currentTick - previousTick > LAND_PISTON_EVENT_COOLDOWN_TICKS;
    recentDeniedPistonEvents.set(eventKey, system.currentTick);
    if (recentDeniedPistonEvents.size > 256) {
      const expiryTick = system.currentTick - LAND_PISTON_EVENT_COOLDOWN_TICKS;
      for (const [key, tick] of recentDeniedPistonEvents) {
        if (tick < expiryTick) recentDeniedPistonEvents.delete(key);
      }
    }

    if (shouldLog) {
      const attribution = resolvePistonAttribution(pistonLocation, dimensionId);
      const transactionMeta = `${attribution.meta} 阶段=${phase} 移动=${moves.length} 结果=observed`;
      behaviorLog.logLandPistonAttempt(
        attribution.playerName,
        pistonLocation,
        dimensionId,
        {
          name: denied.protectedLand.name,
          owner: denied.protectedLand.owner,
        },
        transactionMeta,
        pistonTypeId,
        pistonBlock.localizationKey,
        attribution.evidenceLocalizationKey
      );
    }

    const transaction: PistonRollbackTransaction = {
      key: eventKey,
      signature,
      phase,
      startedTick: system.currentTick,
      status: "observed",
      mutated: false,
    };
    activePistonRollbackTransactions.set(eventKey, transaction);

    rollbackDeniedPistonMovement(
      dimension,
      pistonLocation,
      facingDirection,
      pistonTypeId,
      moves,
      terminalLocations,
      denied.protectedLand,
      transaction
    );
  });

  /**
   * 爆炸保护
   */
  world.beforeEvents.explosion.subscribe((event) => {
    const impactedBlocks = event.getImpactedBlocks();
    const impact = impactedBlocks.filter((block) => {
      const { isInside, insideLand } = landManager.testLand(block.location, event.dimension.id);
      // 如果在领地内且开放爆炸权限，则返回true
      // 如果不在领地内，则返回true
      // 否则返回false
      return isInside ? insideLand?.public_auth?.explode : true;
    });
    event.setImpactedBlocks(impact);
  });

  /**
   * 玩家攻击领地内生物（前置攻击拦截：若引擎提供 playerItemAttackEntity 则在伤害与击退生效前拦截）
   */
  subscribePreviewEvent<{
    cancel: boolean;
    player?: Player;
    target?: Entity;
  }>("playerItemAttackEntity", (event) => {
    const attacker = event.player;
    const target = event.target;
    if (!attacker || !target || target.typeId === "minecraft:player") return;

    const { isInside, insideLand } = landManager.testLand(target.location, target.dimension.id);
    if (!isInside || !insideLand) return;

    if (LAND_BREAK_PROTECTED_ENTITY_TYPE_IDS.has(target.typeId)) {
      if (isLandBreakAllowed(attacker, insideLand)) return;
      event.cancel = true;
      warnDeniedLandEntityBreaking(attacker, target, insideLand);
      return;
    }

    if (insideLand.owner === attacker.name || isAdmin(attacker)) return;
    const hasLandProtectionTag = target.nameTag && target.nameTag.trim() === "领地保护";
    if (isMonster(target) && !hasLandProtectionTag) return;
    if (insideLand.public_auth.attackNeutralMobs === true) return;
    if (landManager.isPlayerTrustedOnLand(insideLand, attacker.name)) return;

    event.cancel = true;
    const playerName = attacker.name;
    const ownerName = insideLand.owner;
    system.run(() => {
      const p = getOnlineRealPlayers().find((pl) => pl.name === playerName);
      if (p) {
        useNotify(
          "chat",
          p,
          color.red(`这里是 ${color.yellow(ownerName)} ${color.red("的领地，你没有权限攻击这里的生物！")}`)
        );
      }
    });
  });

  /**
   * 领地内生物驯服保护（1.26.x entityTamed beforeEvent）
   */
  world.beforeEvents.entityTamed?.subscribe((event) => {
    const tamingEntity = event.tamingEntity;
    const target = event.entity;
    if (!tamingEntity || tamingEntity.typeId !== "minecraft:player" || !target) return;
    const tamer = tamingEntity as Player;
    const { isInside, insideLand } = landManager.testLand(target.location, target.dimension.id);
    if (!isInside || !insideLand) return;
    if (insideLand.owner === tamer.name || isAdmin(tamer)) return;
    if (landManager.isPlayerTrustedOnLand(insideLand, tamer.name)) return;
    if (insideLand.public_auth.useEntity === true) return;
    event.cancel = true;
    const tamerName = tamer.name;
    const ownerName = insideLand.owner;
    system.run(() => {
      const p = getOnlineRealPlayers().find((pl) => pl.name === tamerName);
      if (p) {
        useNotify(
          "chat",
          p,
          color.red(`这里是 ${color.yellow(ownerName)} ${color.red("的领地，你没有权限驯服这里的生物！")}`)
        );
      }
    });
  });

  /**
   * 玩家攻击领地内生物
   */
  world.beforeEvents.entityHurt.subscribe((event) => {
    const { hurtEntity, damageSource } = event;
    const cause = damageSource.cause;

    /**
     * 处理规则:
     * 0. 如果是玩家攻击玩家，交给PVP系统处理
     * 0.5. 如果是 fire/fireTick 且无 damagingEntity，检查是否为受保护实体的持续燃烧（兜底拦截）
     * 1. 如果伤害源不等于玩家,则不管
     * 2. 如果伤害源等于玩家,则检查领地权限
     * 3. 如果攻击者是领地主人或管理员,则允许
     * 4. 如果受伤实体是敌对生物(非中立生物),且没有"领地保护"标签,则允许攻击
     * 5. 如果领地的攻击中立生物权限为true,则允许攻击
     * 6. 如果攻击者是领地成员,则允许
     * 7. 如果受伤实体有"领地保护"标签,则取消攻击
     * 8. 其他情况取消攻击（无权限）
     */

    // 0. 如果是玩家攻击玩家，交给PVP系统处理，这里直接返回
    if (hurtEntity.typeId === "minecraft:player" && damageSource.damagingEntity?.typeId === "minecraft:player") {
      return;
    }

    // 0.5. fire/fireTick 且无 damagingEntity：检查是否为受保护实体的持续燃烧
    if ((cause === EntityDamageCause.fire || cause === EntityDamageCause.fireTick) && !damageSource.damagingEntity) {
      const fireTs = landEntityFireSourceMap.get(hurtEntity.id);
      if (fireTs && Date.now() - fireTs < LAND_FIRE_SOURCE_TIMEOUT_MS) {
        event.cancel = true;
        const targetEntity = hurtEntity;
        system.run(() => {
          try {
            targetEntity.extinguishFire(true);
          } catch (_) {}
        });
      } else {
        landEntityFireSourceMap.delete(hurtEntity.id);
      }
      return;
    }

    // 1. 如果伤害源不是玩家,则不管
    if (damageSource.damagingEntity?.typeId !== "minecraft:player") return;

    const attacker = damageSource.damagingEntity as Player;

    // 2. 检查受伤实体是否在领地内
    const { isInside, insideLand } = landManager.testLand(hurtEntity.location, hurtEntity.dimension.id);
    if (!isInside || !insideLand) return;

    if (LAND_BREAK_PROTECTED_ENTITY_TYPE_IDS.has(hurtEntity.typeId)) {
      if (isLandBreakAllowed(attacker, insideLand)) return;

      event.cancel = true;
      const targetEntity = hurtEntity;
      system.run(() => {
        try {
          targetEntity.extinguishFire(true);
          targetEntity.clearVelocity();
        } catch (_) {}
      });
      warnDeniedLandEntityBreaking(attacker, hurtEntity, insideLand);
      return;
    }

    // 3. 如果攻击者是领地主人,则允许
    if (insideLand.owner === attacker.name) return;

    // 4. 如果攻击者是管理员,则允许
    if (isAdmin(attacker)) return;

    // 5. 如果受伤实体是敌对生物（非中立生物），且没有"领地保护"标签，则允许攻击
    const hasLandProtectionTag = hurtEntity.nameTag && hurtEntity.nameTag.trim() === "领地保护";
    if (isMonster(hurtEntity) && !hasLandProtectionTag) return;

    // 6. 如果领地的攻击中立生物权限为true,则允许攻击
    if (insideLand.public_auth.attackNeutralMobs === true) return;

    // 7. 如果攻击者是领地信任对象（含公会领地同公会成员）,则允许
    if (landManager.isPlayerTrustedOnLand(insideLand, attacker.name)) return;

    // 攻击不被允许，记录火焰来源（用于后续 fireTick 兜底拦截）
    landEntityFireSourceMap.set(hurtEntity.id, Date.now());

    // 8. 如果受伤实体有名字标签(领地保护)，则取消攻击
    if (hasLandProtectionTag) {
      event.cancel = true;
      const playerName = attacker.name;
      const ownerName = insideLand.owner;
      const targetEntity = hurtEntity;
      system.run(() => {
        try {
          targetEntity.extinguishFire(true);
          targetEntity.clearVelocity();
        } catch (_) {}
        const p = getOnlineRealPlayers().find((pl) => pl.name === playerName);
        if (p) {
          useNotify(
            "chat",
            p,
            color.red(`这里是 ${color.yellow(ownerName)} ${color.red("的领地，你没有权限攻击这里的中立生物！")}`)
          );
        }
      });
      return;
    }

    // 9. 其他情况取消攻击（无权限）
    event.cancel = true;
    const playerName = attacker.name;
    const ownerName = insideLand.owner;
    const targetEntity = hurtEntity;
    system.run(() => {
      try {
        targetEntity.extinguishFire(true);
        targetEntity.clearVelocity();
      } catch (_) {}
      const p = getOnlineRealPlayers().find((pl) => pl.name === playerName);
      if (p) {
        useNotify(
          "chat",
          p,
          color.red(`这里是 ${color.yellow(ownerName)} ${color.red("的领地，你没有权限攻击这里的中立生物！")}`)
        );
      }
    });
  });
}

// 注册到事件中心
eventRegistry.register("land", registerLandEvents);
