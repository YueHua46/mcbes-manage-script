/**
 * 一键砍树功能
 * 完整迁移自 Modules/OneClick/Tree.ts (210行)
 */

import {
  world,
  ItemStack,
  system,
  GameMode,
  ItemLockMode,
  Dimension,
  Player,
  Vector3,
  Block,
  ItemDurabilityComponent,
  ItemEnchantableComponent,
  EntityEquippableComponent,
  EquipmentSlot,
} from "@minecraft/server";
import { splitGroups, getRadiusRange, calcGameTicks } from "@mcbe-mods/utils";
import landManager from "../land/services/land-manager";
import { isAdmin } from "../../shared/utils/common";
import { isOneClickEnabledForPlayer } from "./one-click-preferences";

/** 单次一键砍树最大原木数上限，防止误连超大型原木建筑 */
const MAX_TREE_LOGS = 192;

function isSurvivalPlayer(dimension: Dimension, player: Player): boolean {
  return dimension.getPlayers({ gameMode: GameMode.Survival }).some((p) => p.name === player.name);
}

const isStrippedLog = (typeId: string) => typeId.includes("stripped_");

const getPlayerMainhand = (player: Player) => {
  const entityEquippableComponent = player.getComponent(
    EntityEquippableComponent.componentId
  ) as EntityEquippableComponent;
  return entityEquippableComponent.getEquipmentSlot(EquipmentSlot.Mainhand);
};

const getPlayerAction = (player: Player) => player.isSneaking && getPlayerMainhand(player)?.hasTag("is_axe");

function canBreakAt(player: Player, location: Vector3, dimensionId: string): boolean {
  const { isInside, insideLand } = landManager.testLand(location, dimensionId);
  if (!isInside || !insideLand) return true;
  if (insideLand.owner === player.name) return true;
  if (isAdmin(player)) return true;
  if (landManager.isPlayerTrustedOnLand(insideLand, player.name)) return true;
  return insideLand.public_auth.break === true;
}

function isTree(dimension: Dimension, locations: Vector3[]): boolean {
  const leaves = ["leaves", "warped_wart_block", "nether_wart_block"];
  for (const location of locations) {
    const blocksLocation = getRadiusRange(location);
    const is = blocksLocation.some((block) => {
      const typeId = dimension.getBlock(block)?.typeId;
      if (!typeId) return false;

      return leaves.some((item) => typeId.includes(item));
    });
    if (is) return true;
  }

  return false;
}

function consumeAxeDurability(player: Player, logLocations: Vector3[]): void {
  const mainHand = getPlayerMainhand(player);

  try {
    if (!mainHand) return;

    mainHand.lockMode = ItemLockMode.slot;

    const item = mainHand.getItem();

    if (!item) return;

    const itemDurability = item.getComponent(ItemDurabilityComponent.componentId) as ItemDurabilityComponent;
    const enchantments = item.getComponent(ItemEnchantableComponent.componentId) as ItemEnchantableComponent;

    if (!enchantments || !itemDurability) return;

    const unbreaking = enchantments.getEnchantment("unbreaking")?.level || 0;
    const itemMaxDamage = itemDurability.damage * (1 + unbreaking);
    const itemMaxDurability = itemDurability.maxDurability * (1 + unbreaking);
    const consumeItemMaxDamage = itemMaxDamage + logLocations.length;

    const overproof = consumeItemMaxDamage >= itemMaxDurability ? consumeItemMaxDamage - itemMaxDurability : 0;
    if (overproof > 0) logLocations.splice(-overproof);

    // 设置斧子耐久
    const damage = Math.ceil((consumeItemMaxDamage * 1) / (1 + unbreaking));
    itemDurability.damage = damage > itemDurability.maxDurability ? itemDurability.maxDurability : damage;
    mainHand.setItem(item);
  } catch (error) {
    // 忽略错误
  } finally {
    system.runTimeout(() => {
      if (mainHand) mainHand.lockMode = ItemLockMode.none;
    }, calcGameTicks(1000));
  }
}

function getLogLocations(dimension: Dimension, location: Vector3, currentBreakBlockTypeId: string): Vector3[] {
  const visited: Set<string> = new Set();
  const logLocations: Vector3[] = [];

  const locations = getRadiusRange(location);
  const reg = /(_log|crimson_stem|warped_stem)$/;

  for (const vector3 of locations) {
    if (logLocations.length >= MAX_TREE_LOGS) break;
    const pos = Object.values(vector3).join(",");

    if (visited.has(pos)) continue;
    visited.add(pos);

    const block = dimension.getBlock(vector3);

    if (block && block.typeId === currentBreakBlockTypeId && reg.test(block.typeId)) {
      logLocations.push(vector3);
      if (logLocations.length < MAX_TREE_LOGS) {
        locations.push(...getRadiusRange(block.location));
      }
    }
  }

  return logLocations.sort((a, b) => a.y - b.y);
}

async function treeCut(location: Vector3, dimension: Dimension, logLocations: Vector3[]): Promise<void> {
  if (!logLocations.length) return;
  const block = dimension.getBlock(logLocations[0]) as Block;
  const typeId = block.typeId;

  for (const logLoc of logLocations) {
    const targetBlock = dimension.getBlock(logLoc) as Block;
    targetBlock.setType("air");
  }

  const dropCenter = {
    x: Math.floor(location.x) + 0.5,
    y: Math.floor(location.y) + 0.5,
    z: Math.floor(location.z) + 0.5,
  };
  splitGroups(logLocations.length).forEach((group) => {
    dimension.spawnItem(new ItemStack(typeId, group), dropCenter);
  });
}

async function clearLeaves(player: Player, dimension: Dimension, logLocations: Vector3[]): Promise<void> {
  const visited = new Set();
  const batchSize = 27;
  let counter = 0;

  for (const logLocation of logLocations) {
    const locations = getRadiusRange(logLocation);

    for (const location of locations) {
      const pos = Object.values(location).join(",");

      if (visited.has(pos)) continue;
      visited.add(pos);

      const block = dimension.getBlock(location);

      if (block && block.typeId.includes("leaves")) {
        if (!canBreakAt(player, block.location, dimension.id)) continue;

        const isIncludesLog = getRadiusRange(block.location, 2).some((location) => {
          const block = dimension.getBlock(location);
          if (!block) return false;
          const typeId = block.typeId;

          if (isStrippedLog(typeId)) return false;
          if (/_log$/.test(typeId)) return true;
        });

        if (isIncludesLog) continue;

        locations.push(...getRadiusRange(block.location));

        if (counter === batchSize) {
          await new Promise<void>((resolve) => system.runTimeout(resolve));
          counter = 0;
        }

        counter++;

        try {
          const loot = world.getLootTableManager().generateLootFromBlock(block);
          block.setType("minecraft:air");
          if (loot) {
            for (const drop of loot) {
              dimension.spawnItem(drop, location);
            }
          }
        } catch {
          block.setType("minecraft:air");
        }
      }
    }
  }
}

// 监听方块破坏事件
world.afterEvents.playerBreakBlock.subscribe(async (e) => {
  try {
    const { dimension, player, block } = e;
    if (!isOneClickEnabledForPlayer(player, "treeCut")) return;
    const currentBreakBlock = e.brokenBlockPermutation;
    const currentBreakBlockTypeId = currentBreakBlock.type.id;

    if (isStrippedLog(currentBreakBlockTypeId)) return;

    const action = getPlayerAction(player);
    if (!action) return;

    const logLocations = getLogLocations(dimension, block.location, currentBreakBlockTypeId).filter((location) =>
      canBreakAt(player, location, dimension.id)
    );

    const _isTree = isTree(dimension, logLocations);
    if (!_isTree) return;

    const survivalPlayer = isSurvivalPlayer(dimension, player);
    if (survivalPlayer) consumeAxeDurability(player, logLocations);

    await treeCut(block.location, dimension, logLocations);

    clearLeaves(player, dimension, logLocations);
  } catch (error) {
    // 忽略错误
  }
});

export {};
