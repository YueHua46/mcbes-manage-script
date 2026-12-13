/**
 * PVP事件处理器
 */

import { world, system, Entity, Player, EntityDamageCause } from "@minecraft/server";
import { eventRegistry } from "../registry";
import pvpManager from "../../features/pvp/services/pvp-manager";
import effectManager from "../../features/pvp/services/effect-manager";
import statsManager from "../../features/pvp/services/pvp-stats";
import landManager from "../../features/land/services/land-manager";
import { taskScheduler } from "../../features/platform/scheduler";
import setting from "../../features/system/services/setting";
import { isAdmin } from "../../shared/utils/common";
import { color } from "../../shared/utils/color";
import { useNotify } from "../../shared/hooks";
import { BRANDING } from "../../core/constants";
import { isFakePlayer } from "../../features/fake-player/services/fake-player";
import { getOnlineRealPlayerByName, getOnlineRealPlayers } from "../../shared/utils/online-players";
import { subscribePreviewEvent } from "../../features/platform/sapi-capabilities";

// 用于跟踪玩家的战斗状态（用于触发进入战斗特效）
const playerCombatStatus = new Map<string, boolean>();

// PVP 火焰来源追踪：受害玩家 ID → 被玩家攻击的时间戳
// 用于拦截 fireTick（damagingEntity 为空）造成的持续燃烧伤害
const pvpFireSourceMap = new Map<string, number>();
const PVP_FIRE_SOURCE_TIMEOUT_MS = 15_000;

function isPluginControlledMode(mode: string): boolean {
  return mode === "plugin" || mode === "forced";
}

/**
 * 检查是否可以PVP并返回详细原因
 */
function checkPvpWithReason(attacker: Player, victim: Player): { canPvp: boolean; reason: string } {
  const config = pvpManager.getConfig();
  if (config.mode === "off") {
    return {
      canPvp: false,
      reason: color.red("⚠ 当前服务器已强制禁止玩家互相伤害！"),
    };
  }
  if (config.mode === "vanilla") {
    return { canPvp: true, reason: "" };
  }

  if (config.mode === "forced") {
    if (config.forcedIgnoreLandProtection) {
      return { canPvp: true, reason: "" };
    }
    const { isInside, insideLand } = landManager.testLand(victim.location, victim.dimension.id);
    if (isInside) {
      return {
        canPvp: false,
        reason: `${color.red("⚠ 领地内禁止PVP！")}\n${color.yellow("领地主人：")}${color.green(insideLand?.owner || "未知")}`,
      };
    }
    return { canPvp: true, reason: "" };
  }

  if (isAdmin(attacker)) {
    return { canPvp: true, reason: "" };
  }

  // 3. 检查攻击者PVP状态
  const attackerData = pvpManager.getPlayerData(attacker.name);
  if (!attackerData.pvpEnabled) {
    return {
      canPvp: false,
      reason: `${color.red("⚠ 你自己")}${color.yellow("还没有开启PVP！")}\n${color.aqua(`→ 打开${BRANDING.MENU_ITEM_LABEL} → PVP系统 → 开启PVP`)}`,
    };
  }

  // 4. 检查被攻击者PVP状态
  const victimData = pvpManager.getPlayerData(victim.name);
  if (!victimData.pvpEnabled) {
    return {
      canPvp: false,
      reason: `${color.red("⚠ 对方")} ${color.yellow(victim.name)} ${color.red("没有开启PVP！")}`,
    };
  }

  // 5. 检查领地保护
  const { isInside, insideLand } = landManager.testLand(victim.location, victim.dimension.id);
  if (isInside) {
    return {
      canPvp: false,
      reason: `${color.red("⚠ 领地内禁止PVP！")}\n${color.yellow("领地主人：")}${color.green(insideLand?.owner || "未知")}`,
    };
  }

  // 所有检查通过
  return { canPvp: true, reason: "" };
}

/**
 * 注册PVP事件处理器
 */
export function registerPvpEvents(): void {
  // ==================== PVP 前置攻击拦截（支持时在伤害/击退/火焰附加生效前阻止） ====================
  subscribePreviewEvent<{
    cancel: boolean;
    player?: Player;
    target?: Entity;
  }>("playerItemAttackEntity", (event) => {
    const attacker = event.player;
    const target = event.target;
    if (!attacker || !target || target.typeId !== "minecraft:player") return;

    const victim = target as Player;
    if (isFakePlayer(victim)) return;
    if (isFakePlayer(attacker) || attacker.id === victim.id) {
      event.cancel = true;
      return;
    }

    const config = pvpManager.getConfig();
    if (config.mode === "vanilla") return;

    const canPvpResult = checkPvpWithReason(attacker, victim);
    if (!canPvpResult.canPvp) {
      event.cancel = true;
      const attackerName = attacker.name;
      const reason = canPvpResult.reason;
      system.run(() => {
        const p = world.getAllPlayers().find((pl) => pl.name === attackerName);
        if (p && reason) {
          p.sendMessage(reason);
        }
      });
    }
  });

  // ==================== PVP伤害处理 ====================

  /**
   * 处理实体受伤事件（PVP核心逻辑）
   *
   * 覆盖两类场景：
   *   情形一：damagingEntity 为玩家的直接攻击（entityAttack / fire / fireTick）
   *   情形二：fire/fireTick 且 damagingEntity 为空 —— 查 pvpFireSourceMap 兜底拦截
   */
  world.beforeEvents.entityHurt.subscribe((event) => {
    const { hurtEntity, damageSource } = event;
    const cause = damageSource.cause;
    const config = pvpManager.getConfig();

    // 只处理玩家受伤
    if (hurtEntity.typeId !== "minecraft:player") return;

    const victim = hurtEntity as Player;
    if (isFakePlayer(victim)) return;
    const isFireDamage = cause === EntityDamageCause.fire || cause === EntityDamageCause.fireTick;

    // ===== 情形二：fire/fireTick 且无 damagingEntity（fireTick 兜底）=====
    if (isFireDamage && !damageSource.damagingEntity) {
      if (!isPluginControlledMode(config.mode)) return;

      const fireTs = pvpFireSourceMap.get(victim.id);
      if (fireTs && Date.now() - fireTs < PVP_FIRE_SOURCE_TIMEOUT_MS) {
        event.cancel = true;
        system.run(() => {
          try {
            victim.extinguishFire(true);
          } catch (_) {}
        });
      } else {
        pvpFireSourceMap.delete(victim.id);
      }
      return;
    }

    // ===== 情形一：伤害来源明确是另一位玩家 =====
    if (damageSource.damagingEntity?.typeId !== "minecraft:player") return;

    const attacker = damageSource.damagingEntity as Player;
    if (isFakePlayer(attacker)) {
      event.cancel = true;
      return;
    }

    // 防止自己攻击自己
    if (attacker.id === victim.id) {
      event.cancel = true;
      return;
    }

    if (config.mode === "vanilla") {
      return;
    }

    // 检查是否可以PVP
    const canPvpResult = checkPvpWithReason(attacker, victim);
    if (!canPvpResult.canPvp) {
      event.cancel = true;

      // 记录火焰来源，供后续 fireTick 兜底使用
      pvpFireSourceMap.set(victim.id, Date.now());

      const attackerName = attacker.name;
      const errorMessage = canPvpResult.reason;

      system.run(() => {
        try {
          victim.extinguishFire(true);
          victim.clearVelocity();
        } catch (_) {}
        // 仅在直接攻击时通知，避免 fire/fireTick 事件造成消息刷屏
        if (!isFireDamage) {
          const p = getOnlineRealPlayerByName(attackerName);
          if (p) {
            useNotify("chat", p, errorMessage);
          }
        }
      });
      return;
    }

    // PVP 合法：进入战斗状态并播放特效
    const attackerWasInCombat = playerCombatStatus.get(attacker.name) || false;
    const victimWasInCombat = playerCombatStatus.get(victim.name) || false;

    pvpManager.enterCombat(attacker, victim);

    system.run(() => {
      try {
        effectManager.playHitEffects(attacker, victim);

        if (!attackerWasInCombat) {
          effectManager.playEnterCombatEffects(attacker);
          playerCombatStatus.set(attacker.name, true);
        }
        if (!victimWasInCombat) {
          effectManager.playEnterCombatEffects(victim);
          playerCombatStatus.set(victim.name, true);
        }
      } catch (error) {
        console.warn("播放PVP战斗特效失败:", error);
      }
    });
  });

  // ==================== PVP击杀处理 ====================

  /**
   * 处理玩家死亡事件（PVP击杀统计）
   */
  world.afterEvents.entityDie.subscribe((event) => {
    const { deadEntity, damageSource } = event;

    // 只处理玩家死亡
    if (deadEntity.typeId !== "minecraft:player") return;

    // 检查是否是玩家击杀
    if (damageSource.damagingEntity?.typeId !== "minecraft:player") return;

    const killer = damageSource.damagingEntity as Player;
    const victim = deadEntity as Player;
    if (isFakePlayer(killer) || isFakePlayer(victim)) return;

    // 防止自己击杀自己
    if (killer.id === victim.id) return;

    // 检查PVP是否启用（额外验证）
    const config = pvpManager.getConfig();
    if (!isPluginControlledMode(config.mode)) return;

    // 获取击杀者的数据（用于获取连杀数）
    const killerData = pvpManager.getPlayerData(killer.name);

    // 播放击杀特效（传入当前连杀数+1，因为还没更新统计）
    effectManager.playKillEffects(killer, victim, killerData.killStreak + 1);

    // 处理击杀统计和金币夺取
    statsManager.handleKill(killer, victim);

    // 清除被击杀者的战斗状态标记
    playerCombatStatus.delete(victim.name);
  });

  // ==================== 战斗超时检查和计时器显示 ====================

  /**
   * 定时检查战斗超时并显示战斗计时器（每秒一次）
   */
  taskScheduler.register({
    id: "pvp.combatTimer",
    label: "PVP 战斗计时",
    category: "pvp",
    intervalTicks: 20,
    when: () => {
      if (setting.getState("pvp") !== true) return false;
      return isPluginControlledMode(pvpManager.getConfig().mode);
    },
    run: () => {
      const config = pvpManager.getConfig();
      const combatDuration = config.combatTagDuration;

      getOnlineRealPlayers().forEach((player) => {
        try {
          const playerData = pvpManager.getPlayerData(player.name);

          if (playerData.inCombat) {
            const now = Date.now();
            const timeSinceLastCombat = now - playerData.lastCombatTime;
            const remainingTime = Math.max(0, combatDuration - Math.floor(timeSinceLastCombat / 1000));

            if (remainingTime > 0) {
              effectManager.showCombatTimer(player, remainingTime);
            }

            if (remainingTime === 0 && playerCombatStatus.get(player.name)) {
              effectManager.playExitCombatEffects(player);
              playerCombatStatus.delete(player.name);
            }
          }
        } catch {
          // 忽略错误，继续处理其他玩家
        }
      });

      pvpManager.checkCombatTimeout();
    },
  });

  // ==================== 玩家离开清理 ====================

  /**
   * 玩家离开时清理战斗状态标记
   */
  world.afterEvents.playerLeave.subscribe((event) => {
    playerCombatStatus.delete(event.playerName);
    // 清理离线受害者的火焰来源记录
    const leavingPlayer = getOnlineRealPlayerByName(event.playerName);
    if (leavingPlayer) {
      pvpFireSourceMap.delete(leavingPlayer.id);
    }
  });
}

// 注册到事件中心
eventRegistry.register("pvp", registerPvpEvents);
