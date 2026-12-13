/**
 * 原生右键楼梯/半砖坐下（MCBE 1.26.70 Beta: Entity.startPassengerOfBlock）
 * 零隐形实体、零实体泄漏；空手且未潜行右键正放楼梯或下半砖即可原生坐下。
 */

import { Block, PassengerOfBlockEmoteType, Player, system, world } from "@minecraft/server";
import { isRealPlayerEntity } from "../../../shared/utils/online-players";
import setting from "../../system/services/setting";

const SIT_COOLDOWN_TICKS = 8;
const MAX_SIT_DISTANCE_SQ = 12.25; // 3.5 blocks
const lastSitTickByPlayer = new Map<string, number>();

function isBlockSitSupported(player: Player): boolean {
  return typeof (player as unknown as { startPassengerOfBlock?: unknown }).startPassengerOfBlock === "function";
}

function resolveStairYaw(weirdoDirection: unknown): number {
  // Minecraft Bedrock stair weirdo_direction: 0=+X(West->East), 1=-X, 2=+Z, 3=-Z
  switch (weirdoDirection) {
    case 0:
      return 90;
    case 1:
      return -90;
    case 2:
      return 180;
    case 3:
      return 0;
    default:
      return 0;
  }
}

function isSittableStairOrSlab(block: Block): { sittable: boolean; yOffset: number; yaw?: number } {
  const typeId = block.typeId;
  if (typeId.endsWith("_stairs")) {
    try {
      const upsideDown = block.permutation.getState("upside_down_bit" as never);
      if (upsideDown === true) return { sittable: false, yOffset: 0 };
      const dir = block.permutation.getState("weirdo_direction" as never);
      return { sittable: true, yOffset: 0.52, yaw: resolveStairYaw(dir) };
    } catch {
      return { sittable: true, yOffset: 0.52 };
    }
  }

  if (typeId.endsWith("_slab") && !typeId.includes("double_")) {
    try {
      const verticalHalf = block.permutation.getState("minecraft:vertical_half" as never);
      if (verticalHalf === "top") return { sittable: false, yOffset: 0 };
      const topSlotBit = block.permutation.getState("top_slot_bit" as never);
      if (topSlotBit === true) return { sittable: false, yOffset: 0 };
      return { sittable: true, yOffset: 0.52 };
    } catch {
      return { sittable: true, yOffset: 0.52 };
    }
  }

  return { sittable: false, yOffset: 0 };
}

function hasHeadroomAbove(block: Block): boolean {
  try {
    const above = block.above(1);
    return !above || above.isAir || !above.isSolid;
  } catch {
    return true;
  }
}

export function registerBlockSitHandler(): void {
  world.afterEvents.playerInteractWithBlock.subscribe((event) => {
    if (!event.isFirstEvent) return;
    if (setting.getState("enableBlockSit") === false) return;

    const player = event.player;
    if (!isRealPlayerEntity(player) || player.isSneaking) return;
    // 必须空手，避免与放置方块/工具交互冲突
    if (event.itemStack !== undefined) return;
    if (!isBlockSitSupported(player)) return;

    const now = system.currentTick;
    const prevTick = lastSitTickByPlayer.get(player.id) ?? -SIT_COOLDOWN_TICKS;
    if (now - prevTick < SIT_COOLDOWN_TICKS) return;

    const block = event.block;
    const check = isSittableStairOrSlab(block);
    if (!check.sittable) return;
    if (!hasHeadroomAbove(block)) return;

    const dx = player.location.x - (block.location.x + 0.5);
    const dy = player.location.y - block.location.y;
    const dz = player.location.z - (block.location.z + 0.5);
    if (dx * dx + dy * dy + dz * dz > MAX_SIT_DISTANCE_SQ) return;

    lastSitTickByPlayer.set(player.id, now);
    const targetLoc = { x: block.location.x, y: block.location.y, z: block.location.z };
    const yaw = check.yaw ?? player.getRotation().y;

    system.run(() => {
      try {
        if (!player.isValid) return;
        if ((player as unknown as { isPassengerOfBlock?: boolean }).isPassengerOfBlock) {
          player.stopPassengerOfBlock();
        }
        player.startPassengerOfBlock(
          targetLoc,
          { x: 0.5, y: check.yOffset, z: 0.5 },
          yaw,
          180,
          PassengerOfBlockEmoteType.Riding
        );
      } catch {
        // 忽略瞬时状态或不支持的环境
      }
    });
  });

  world.afterEvents.playerLeave.subscribe((event) => {
    lastSitTickByPlayer.delete(event.playerId);
  });
}
