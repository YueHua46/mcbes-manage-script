/**
 * 防刷物品（收纳袋）：事件订阅
 *
 * 优先使用 1.26.70 已稳定的 `blockContainerOpened` / `blockContainerClosed` 与 `entityContainerOpened` / `entityContainerClosed`
 * 精确维护容器会话；同时保留 `playerInteractWithBlock` / `playerInteractWithEntity` 兜底，兼容未挂载容器事件的旧运行时。
 */

import type { Block, Entity, Player } from "@minecraft/server";
import { system, world } from "@minecraft/server";
import { isBundleTypeId, isRestrictedBlockInventory, isRestrictedEntityContainer } from "./constants";
import { addWhitelistedBlock, isTrustedPlacer, isWhitelistedBlock, removeWhitelistedBlockAt } from "./whitelist-store";
import {
  clearSessionForPlayer,
  isAntiDupeBundleGuardEnabled,
  isAntiDupeMasterEnabled,
  scanAndPurgeSession,
  setOpenContainerSession,
} from "./bundle-guard";

function startRestrictedBlockSession(player: Player, block: Block): void {
  const x = Math.floor(block.location.x);
  const y = Math.floor(block.location.y);
  const z = Math.floor(block.location.z);
  setOpenContainerSession(player.id, {
    kind: "block",
    dimensionId: block.dimension.id,
    x,
    y,
    z,
  });
}

export function registerAntiDupeSubscriptions(): void {
  const afterEvents = world.afterEvents as unknown as {
    blockContainerOpened?: { subscribe?: (cb: (ev: { player?: Player; block?: Block }) => void) => void };
    blockContainerClosed?: { subscribe?: (cb: (ev: { player?: Player }) => void) => void };
    entityContainerOpened?: { subscribe?: (cb: (ev: { player?: Player; entity?: Entity }) => void) => void };
    entityContainerClosed?: { subscribe?: (cb: (ev: { player?: Player }) => void) => void };
  };

  let hasNativeBlockContainerEvents = false;
  if (typeof afterEvents.blockContainerOpened?.subscribe === "function") {
    hasNativeBlockContainerEvents = true;
    afterEvents.blockContainerOpened.subscribe((ev) => {
      if (!isAntiDupeBundleGuardEnabled() || !ev.player || !ev.block) return;
      if (isRestrictedBlockInventory(ev.block) && !isWhitelistedBlock(ev.block)) {
        startRestrictedBlockSession(ev.player, ev.block);
      } else {
        clearSessionForPlayer(ev.player);
      }
    });
  }
  if (typeof afterEvents.blockContainerClosed?.subscribe === "function") {
    afterEvents.blockContainerClosed.subscribe((ev) => {
      if (ev.player) clearSessionForPlayer(ev.player);
    });
  }

  let hasNativeEntityContainerEvents = false;
  if (typeof afterEvents.entityContainerOpened?.subscribe === "function") {
    hasNativeEntityContainerEvents = true;
    afterEvents.entityContainerOpened.subscribe((ev) => {
      if (!isAntiDupeBundleGuardEnabled() || !ev.player || !ev.entity) return;
      if (isRestrictedEntityContainer(ev.entity.typeId)) {
        setOpenContainerSession(ev.player.id, { kind: "entity", entityId: ev.entity.id });
      } else {
        clearSessionForPlayer(ev.player);
      }
    });
  }
  if (typeof afterEvents.entityContainerClosed?.subscribe === "function") {
    afterEvents.entityContainerClosed.subscribe((ev) => {
      if (ev.player) clearSessionForPlayer(ev.player);
    });
  }

  /**
   * 兜底：若运行时未提供 blockContainerOpened，则退回 playerInteractWithBlock 建立会话
   */
  if (!hasNativeBlockContainerEvents) {
    world.afterEvents.playerInteractWithBlock.subscribe((ev) => {
      if (!ev.isFirstEvent) return;
      if (!isAntiDupeBundleGuardEnabled()) return;
      const block = ev.block;
      if (isRestrictedBlockInventory(block) && !isWhitelistedBlock(block)) {
        startRestrictedBlockSession(ev.player, block);
      } else {
        clearSessionForPlayer(ev.player);
      }
    });
  }

  /**
   * 兜底：若运行时未提供 entityContainerOpened，则退回 playerInteractWithEntity 建立会话
   */
  if (!hasNativeEntityContainerEvents) {
    world.afterEvents.playerInteractWithEntity.subscribe((ev) => {
      if (!isAntiDupeBundleGuardEnabled()) return;
      const target = ev.target;
      if (isRestrictedEntityContainer(target.typeId)) {
        setOpenContainerSession(ev.player.id, { kind: "entity", entityId: target.id });
      } else {
        clearSessionForPlayer(ev.player);
      }
    });
  }

  world.beforeEvents.playerLeave.subscribe((ev) => {
    clearSessionForPlayer(ev.player);
  });

  world.afterEvents.playerPlaceBlock.subscribe((ev) => {
    if (!isAntiDupeMasterEnabled()) return;
    const block = ev.block;
    if (!isRestrictedBlockInventory(block)) return;
    if (!isTrustedPlacer(ev.player.name)) return;
    addWhitelistedBlock(block);
  });

  world.beforeEvents.playerBreakBlock.subscribe((ev) => {
    removeWhitelistedBlockAt(ev.dimension, ev.block.location);
  });

  world.afterEvents.playerInventoryItemChange.subscribe((event) => {
    if (!isAntiDupeBundleGuardEnabled()) return;
    const stack = event.itemStack;
    if (!stack || !isBundleTypeId(stack.typeId)) return;
    system.run(() => {
      scanAndPurgeSession(event.player);
    });
  });
}
