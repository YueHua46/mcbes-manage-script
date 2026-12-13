/**
 * 领地管理服务
 * 完整迁移自 Modules/Land/Land.ts
 */

import { Block, BlockVolume, Player, system, Vector3, world } from "@minecraft/server";
import { Database } from "../../../shared/database/database";
import type { ILand } from "../../../core/types";
import { isAdmin, SystemLog } from "../../../shared/utils/common";
import { color } from "../../../shared/utils/color";
import setting from "../../system/services/setting";
import { openConfirmDialogForm } from "../../../ui/components/dialog";
import economic from "../../economic/services/economic";
import { useNotify } from "../../../shared/hooks/use-notify";
import { getGuildPlayerIndexDb } from "../../guild/services/guild-player-index-db";
import { getOnlineRealPlayerByName } from "../../../shared/utils/online-players";
import identityService from "../../player/services/identity-service";
import { chargeTeleportCost, refundTeleportCost } from "../../economic/services/teleport-cost";
import { recordCreeperQuestSuccess } from "../../quest/integrations/creeper-quest-events";
import { landBoundaryColors } from "./land-boundary-colors";

class LandManager {
  db!: Database<ILand>;

  constructor() {
    landBoundaryColors.setSource(() => this.db?.getAll() ?? {});
    system.run(() => {
      this.db = new Database<ILand>("lands");
    });
  }

  /** 领地属于低频关键数据，所有业务变更必须立即持久化。 */
  private saveLand(name: string, land: ILand): void {
    this.db.set(name, land);
    this.db.save();
  }

  private deleteLand(name: string): boolean {
    const deleted = this.db.delete(name);
    if (deleted) this.db.save();
    return deleted;
  }

  /**
   * 创建Vector3坐标
   */
  createVector3(str: string): string | Vector3 {
    const [x, y, z] = str.split(" ").map(Number);
    if (isNaN(x) || isNaN(y) || isNaN(z)) {
      return "坐标格式错误";
    }
    return { x, y, z };
  }

  /**
   * 获取领地
   */
  getLand(name: string): ILand | string {
    if (!this.db.has(name)) return "领地不存在";
    return this.db.get(name);
  }

  /**
   * 删除领地
   */
  removeLand(name: string): boolean | string {
    if (!this.db.has(name)) return "领地不存在";
    return this.deleteLand(name);
  }

  /**
   * 获取所有领地
   */
  getLandList(): Record<string, ILand> {
    return this.db.getAll();
  }

  /**
   * 更新领地
   */
  setLand(name: string, land: ILand): void | string {
    if (!this.db.has(name)) return "领地不存在";
    return this.saveLand(name, land);
  }

  /**
   * 添加成员
   */
  addMember(name: string, member: string): void | string {
    if (!this.db.has(name)) return "领地不存在";
    const land = this.db.get(name) as ILand;
    if (land.members.includes(member)) return "成员已存在";
    land.members.push(member);
    const memberIdentityId = identityService.getProfileByName(member)?.id;
    if (memberIdentityId) {
      land.memberIdentityIds = land.memberIdentityIds ?? [];
      if (!land.memberIdentityIds.includes(memberIdentityId)) {
        land.memberIdentityIds.push(memberIdentityId);
      }
    }
    return this.saveLand(name, land);
  }

  /**
   * 移除成员
   */
  removeMember(name: string, member: string): void | string {
    if (!this.db.has(name)) return "领地不存在";
    const land = this.db.get(name) as ILand;
    if (!land.members.includes(member)) return "成员不存在";
    land.members = land.members.filter((m) => m !== member);
    const memberIdentityId = identityService.getProfileByName(member)?.id;
    if (memberIdentityId && land.memberIdentityIds) {
      land.memberIdentityIds = land.memberIdentityIds.filter((id) => id !== memberIdentityId);
    }
    return this.saveLand(name, land);
  }

  /**
   * 设置公共权限
   */
  setPublicAuth(name: string, auth: ILand["public_auth"]): void | string {
    if (!this.db.has(name)) return "领地不存在";
    const land = this.db.get(name) as ILand;
    land.public_auth = auth;
    return this.saveLand(name, land);
  }

  /**
   * 检查两个区域是否重叠（包括完全包含的情况）
   */
  private volumesOverlap(vol1: BlockVolume, vol2: BlockVolume): boolean {
    // 检查是否重叠或包含
    const vol1Min = vol1.getMin();
    const vol1Max = vol1.getMax();
    const vol2Min = vol2.getMin();
    const vol2Max = vol2.getMax();

    // 检查是否在任意轴上分离
    if (
      vol1Max.x < vol2Min.x ||
      vol2Max.x < vol1Min.x ||
      vol1Max.y < vol2Min.y ||
      vol2Max.y < vol1Min.y ||
      vol1Max.z < vol2Min.z ||
      vol2Max.z < vol1Min.z
    ) {
      return false;
    }

    // 如果有重叠，返回true
    return true;
  }

  /**
   * 检查领地是否重叠（包括完全包含的情况）
   */
  checkOverlap(land: ILand, maxResults: number = Number.MAX_SAFE_INTEGER): ILand[] {
    const lands = this.db.getAll();
    const landArea = new BlockVolume(land.vectors.start, land.vectors.end);
    const overlaps: ILand[] = [];

    for (const key in lands) {
      if (land.dimension !== lands[key].dimension) continue;
      const area = new BlockVolume(lands[key].vectors.start, lands[key].vectors.end);
      // 使用新的重叠检查方法，检查是否重叠或包含
      if (this.volumesOverlap(landArea, area)) {
        overlaps.push(lands[key]);
        if (overlaps.length >= maxResults) break;
      }
    }
    return overlaps;
  }

  /**
   * 检查位置是否在领地内
   */
  isInsideLand(location: Vector3, land: ILand) {
    const isInside =
      Math.round(location.x) >= Math.min(land.vectors.start.x, land.vectors.end.x) &&
      Math.round(location.x) <= Math.max(land.vectors.start.x, land.vectors.end.x) &&
      Math.round(location.y) >= Math.min(land.vectors.start.y, land.vectors.end.y) - 1 &&
      Math.round(location.y) <= Math.max(land.vectors.start.y, land.vectors.end.y) &&
      Math.round(location.z) >= Math.min(land.vectors.start.z, land.vectors.end.z) &&
      Math.round(location.z) <= Math.max(land.vectors.start.z, land.vectors.end.z);

    return { isInside, insideLand: land };
  }

  /**
   * 测试某个坐标是否在任何领地内
   */
  testLand(location: Vector3, dimension: string) {
    const lands = this.db.values();
    const land = lands.find((land) => {
      if (land.dimension != dimension) return false;
      return this.isInsideLand(location, land).isInside;
    });

    return land ? { isInside: true, insideLand: land } : { isInside: false, insideLand: null };
  }

  /**
   * 领地信任判定：领主、领地成员名单、或「公会领地」且玩家公会 ID 与领地 guildId 一致
   */
  isPlayerTrustedOnLand(land: ILand, playerName: string): boolean {
    const profile = identityService.getProfileByName(playerName);
    if (profile?.id && land.ownerIdentityId === profile.id) return true;
    if (profile?.id && land.memberIdentityIds?.includes(profile.id)) return true;
    if (land.owner === playerName) return true;
    if (land.members.includes(playerName)) return true;
    if (land.guildId) {
      try {
        const gid = getGuildPlayerIndexDb().get(profile?.id ?? playerName) ?? getGuildPlayerIndexDb().get(playerName);
        if (typeof gid === "string" && gid === land.guildId) return true;
      } catch {
        /* ignore */
      }
    }
    return false;
  }

  /**
   * 获取所有有领地的玩家
   */
  getLandPlayers(): string[] {
    return Array.from(new Set(Object.values(this.db.getAll()).map((land) => land.owner)));
  }

  /**
   * 获取指定玩家的所有领地
   */
  getPlayerLands(playerName: string): ILand[] {
    const identityId = identityService.getProfileByName(playerName)?.id;
    return Object.values(this.db.getAll()).filter(
      (land) => land.owner === playerName || (identityId !== undefined && land.ownerIdentityId === identityId)
    );
  }

  /**
   * Quest/current-state evidence only. New records prefer stable CMID ownership;
   * legacy records fall back to IdentityService-provided historical names.
   */
  hasLandForIdentity(identityId: string, knownNames: readonly string[], guildId?: string): boolean {
    const names = new Set(knownNames.map((name) => name.trim().toLowerCase()).filter(Boolean));
    return this.db.values().some((land) => {
      if (land.ownerIdentityId === identityId) return true;
      if (names.has(land.owner.toLowerCase())) return true;
      return !!guildId && land.guildId === guildId;
    });
  }

  /**
   * 领地转让
   */
  transferLand(name: string, playerName: string): void | string {
    if (!this.db.has(name)) return "领地不存在";

    const maxLandPerPlayer = Number(setting.getState("maxLandPerPlayer") || 5);
    const targetPlayer = getOnlineRealPlayerByName(playerName);
    const targetIsAdmin = targetPlayer ? isAdmin(targetPlayer) : false;

    if (!targetIsAdmin && this.getPlayerLandCount(playerName) >= maxLandPerPlayer) {
      return `玩家 ${playerName} 已达到最大领地数量限制(${maxLandPerPlayer})，无法转让`;
    }

    const land = this.db.get(name) as ILand;
    land.owner = playerName;
    land.ownerIdentityId = identityService.getProfileByName(playerName)?.id;
    return this.saveLand(name, land);
  }

  /**
   * 个人领地配额：仅统计「未登记为公会领地」的地块（guildId 已登记的不占每玩家上限）
   */
  getPlayerLandCount(playerName: string): number {
    const lands = this.db.values();
    const identityId = identityService.getProfileByName(playerName)?.id;
    return lands.filter(
      (land) =>
        !land.guildId &&
        (land.owner === playerName || (identityId !== undefined && land.ownerIdentityId === identityId))
    ).length;
  }

  /** 某公会当前已登记的公会领地块数（独立配额用） */
  getGuildLandCountForGuild(guildId: string): number {
    return this.db.values().filter((land) => land.guildId === guildId).length;
  }

  /**
   * 删除指定玩家的所有领地
   */
  deletePlayerLands(playerName: string): number {
    const lands = this.getPlayerLands(playerName);
    let count = 0;
    for (const land of lands) {
      this.db.delete(land.name);
      count++;
    }
    if (count > 0) this.db.save();
    return count;
  }

  /**
   * 计算两个坐标点之间的方块数量
   */
  calculateBlockCount(start: Vector3, end: Vector3): number {
    const xSize = Math.abs(end.x - start.x) + 1;
    const ySize = Math.abs(end.y - start.y) + 1;
    const zSize = Math.abs(end.z - start.z) + 1;
    return xSize * ySize * zSize;
  }

  getMaxLandBlocksSetting(): number {
    const raw = Number(setting.getState("maxLandBlocks") || "30000");
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 30000;
  }

  /**
   * 创建领地
   */
  async createLand(landData: ILand): Promise<string | true> {
    const player = getOnlineRealPlayerByName(landData.owner);

    // 检查领地名是否冲突
    if (this.db.has(landData.name)) {
      return "领地名冲突，已存在，请尝试其他领地名称";
    }

    // 先检查体积上限，再进行重叠检测，避免超大范围申请被用作领地扫描器。
    const maxLandBlocks = this.getMaxLandBlocksSetting();
    const blockCount = this.calculateBlockCount(landData.vectors.start, landData.vectors.end);
    if (!Number.isFinite(blockCount) || blockCount > maxLandBlocks) {
      return `领地方块数量(${Number.isFinite(blockCount) ? blockCount : "过大"})超过上限(${maxLandBlocks})，请重新设置领地。管理员可通过【服务器设置】调整上限`;
    }

    // 检查领地重叠。错误信息不回显他人领地名、主人和坐标，避免被恶意枚举领地位置。
    const overlaps = this.checkOverlap(landData, 1);
    if (overlaps.length > 0) {
      return "领地范围与已有领地重叠，请缩小或移动选择范围后重试。";
    }

    if (!player) {
      return "领地创建需要创建者在线，且不能由假人发起";
    }
    const ownerProfile = identityService.getProfileForPlayer(player);
    landData.ownerIdentityId = ownerProfile.id;

    // 公会领地：只受每公会上限约束，不占个人领地名额
    if (landData.guildId) {
      const maxGuildLands = Number(setting.getState("guildMaxLandsPerGuild") ?? 5);
      const cap = Number.isFinite(maxGuildLands) && maxGuildLands >= 0 ? Math.floor(maxGuildLands) : 5;
      if (this.getGuildLandCountForGuild(landData.guildId) >= cap) {
        return `本会登记的公会领地已达上限(${cap})，可先解除部分登记或请管理员提高「每公会最大公会领地数」`;
      }
    } else {
      const maxLandPerPlayer = Number(setting.getState("maxLandPerPlayer") || 5);
      if (!isAdmin(player) && this.getPlayerLandCount(landData.owner) >= maxLandPerPlayer) {
        return `您已达到最大领地数量限制(${maxLandPerPlayer})，无法创建更多领地，请联系管理员调整上限。`;
      }
    }

    // 检查传送点是否在领地范围内
    if (landData.teleportPoint) {
      if (!this.isLocationInLand(landData.teleportPoint, landData)) {
        return "传送点必须在领地范围内！请确保当前位置在您要创建的领地范围内，或取消设置传送点选项";
      }
    }

    // 公会领地：仅从公会金库扣固定费用，不按方块扣领主个人钱包
    if (landData.guildId) {
      const rawTreasury = Number(setting.getState("guildTreasuryCostLandCreate"));
      const treasuryCost = Number.isFinite(rawTreasury) && rawTreasury >= 0 ? Math.floor(rawTreasury) : 0;
      const { default: guildService } = await import("../../guild/services/guild-service");
      const treasuryBalance = guildService.getTreasuryGoldByGuildId(landData.guildId);
      if (treasuryCost > treasuryBalance) {
        return `金库余额不足，需要 ${treasuryCost} 金币，当前 ${treasuryBalance}`;
      }
      const { isCancel } = await new Promise<{ isCancel: boolean }>((resolve) => {
        openConfirmDialogForm(
          player,
          "公会领地创建确认",
          treasuryCost > 0
            ? `将从公会金库支付 ${treasuryCost} 金币创建公会领地（当前金库 ${treasuryBalance}），是否继续？`
            : `将创建公会领地（当前金库费用为 0），是否继续？`,
          () => resolve({ isCancel: false }),
          () => resolve({ isCancel: true })
        );
      });

      if (isCancel) return "领地创建已取消";

      if (treasuryCost > 0) {
        const spendErr = guildService.spendTreasuryForGuild(
          landData.guildId,
          treasuryCost,
          player.name,
          `新建公会领地 ${landData.name} -${treasuryCost}`
        );
        if (spendErr) return spendErr;
      }

      try {
        this.saveLand(landData.name, landData);
      } catch (e) {
        if (treasuryCost > 0) {
          guildService.refundTreasuryForGuild(landData.guildId, treasuryCost);
        }
        SystemLog.error("[Land] createLand guild land persist failed", e);
        return "领地写入失败，已退回金库扣款";
      }
      recordCreeperQuestSuccess(player, "landCreate", {
        payload: { landName: landData.name, landType: "guild", dimension: landData.dimension },
        dedupeKey: `creeper.land.create:${landData.id}`,
      });
      return true;
    }

    // 个人领地：经济系统检查（如果开启）
    const { cost, balance, canAfford, isCancel } = await this.confirmAndCreateLandAsync(
      player,
      landData.vectors.start,
      landData.vectors.end
    );

    if (isCancel) return "领地创建已取消";
    if (!canAfford) {
      return `余额不足，需要 ${cost} 金币，您的余额为 ${balance} 金币`;
    }

    // 扣除费用并创建领地
    if (cost > 0) {
      const paid = economic.removeGold(player.name, cost, "领地创建费用");
      if (!paid) return "扣除领地创建费用失败，请稍后重试";
    }

    try {
      this.saveLand(landData.name, landData);
    } catch (e) {
      if (cost > 0) {
        economic.addGold(player.name, cost, "领地创建失败退款", true);
      }
      SystemLog.error("[Land] createLand personal land persist failed", e);
      return "领地写入失败，已退回创建费用";
    }
    recordCreeperQuestSuccess(player, "landCreate", {
      payload: { landName: landData.name, landType: "personal", dimension: landData.dimension },
      dedupeKey: `creeper.land.create:${landData.id}`,
    });
    return true;
  }

  /**
   * 确认并创建领地（异步）
   */
  confirmAndCreateLandAsync(
    player: Player,
    start: Vector3,
    end: Vector3
  ): Promise<{ canAfford: boolean; cost: number; balance: number; isCancel: boolean }> {
    // 如果经济系统关闭，直接返回可以创建
    if (!setting.getState("economy")) {
      return Promise.resolve({ canAfford: true, cost: 0, balance: 0, isCancel: false });
    }

    const cost = economic.calculateLandPrice(start, end);
    const balance = economic.getWallet(player.name).gold;
    const canAfford = balance >= cost;

    // 弹出确认对话框
    return new Promise((resolve) => {
      openConfirmDialogForm(
        player,
        "领地创建确认",
        `你将支付 ${cost} 金币来圈地，是否继续？`,
        () => resolve({ canAfford, cost, balance, isCancel: false }),
        () => resolve({ canAfford, cost, balance, isCancel: true })
      );
    });
  }

  /**
   * 检查位置是否在领地范围内
   */
  isLocationInLand(location: Vector3, land: ILand): boolean {
    return this.isInsideLand(location, land).isInside;
  }

  /**
   * 设置领地传送点
   */
  setTeleportPoint(landName: string, location: Vector3): void | string {
    if (!this.db.has(landName)) return "领地不存在";
    const land = this.db.get(landName) as ILand;

    // 检查传送点是否在领地范围内
    const roundedLocation = {
      x: Math.round(location.x),
      y: Math.round(location.y),
      z: Math.round(location.z),
    };

    if (!this.isLocationInLand(roundedLocation, land)) {
      return "传送点必须在领地范围内！";
    }

    land.teleportPoint = roundedLocation;
    return this.saveLand(landName, land);
  }

  /**
   * 删除领地传送点
   */
  removeTeleportPoint(landName: string): void | string {
    if (!this.db.has(landName)) return "领地不存在";
    const land = this.db.get(landName) as ILand;
    delete land.teleportPoint;
    return this.saveLand(landName, land);
  }

  /**
   * 传送到领地传送点（复用坐标点传送逻辑）
   */
  teleportToLand(player: Player, landName: string): void | string {
    const land = this.getLand(landName);
    if (typeof land === "string") return land;
    if (!land.teleportPoint) return "该领地未设置传送点";
    if (setting.getState("landTeleportEnabled") !== true && !isAdmin(player)) {
      return "服务器未开放普通玩家领地传送功能";
    }

    // 检查权限：领地主人、信任成员、公会领地同公会成员、或管理员
    if (!isAdmin(player) && !this.isPlayerTrustedOnLand(land, player.name)) {
      return "您没有权限传送到该领地";
    }

    // 保存传送前的位置和维度
    const startLocation = player.location;
    const startDimension = player.dimension;
    const targetLocation = land.teleportPoint;
    const targetDimension = world.getDimension(land.dimension);

    // 粒子类型（末影人传送的紫色粒子）
    const PARTICLE_TYPES = ["minecraft:mob_portal"];

    /**
     * 创建渐进式传送粒子效果
     */
    const createProgressiveParticles = (
      player: Player,
      location: Vector3,
      intensity: number,
      isPostTeleport: boolean
    ): void => {
      try {
        if (!player || !player.location) return;
      } catch (error) {
        return;
      }

      const particleBaseCount = 10;
      const particleCount = Math.floor(particleBaseCount + particleBaseCount * 10 * intensity);
      const bodyHeight = 1.8;
      const maxRadius = 1.5;

      const currentRadius = isPostTeleport ? maxRadius * intensity : maxRadius;
      const currentHeight = isPostTeleport ? bodyHeight * intensity : bodyHeight;

      for (let i = 0; i < particleCount; i++) {
        const u = Math.random() * 2 - 1;
        const v = Math.random() * 2 * Math.PI;
        const radius = Math.cbrt(Math.random()) * currentRadius;
        const horizontalRadius = radius * Math.sqrt(1 - u * u);
        const x = location.x + horizontalRadius * Math.cos(v);
        const z = location.z + horizontalRadius * Math.sin(v);
        const yOffset = 0.5 + Math.random() * currentHeight;
        const y = location.y + yOffset;

        const particleLocation: Vector3 = { x, y, z };

        try {
          const randomParticleType = PARTICLE_TYPES[Math.floor(Math.random() * PARTICLE_TYPES.length)];
          player.spawnParticle(randomParticleType, particleLocation);
        } catch (error) {
          // 忽略粒子生成错误
        }
      }
    };

    const finishTeleport = (): void => {
      const chargeError = chargeTeleportCost(player, "landTeleportCost", "领地传送");
      if (chargeError) {
        player.onScreenDisplay.setTitle("");
        try {
          player.playSound("random.pop");
        } catch {
          // ignore sound errors
        }
        player.onScreenDisplay.setActionBar(color.red(chargeError));
        return;
      }

      try {
        player.teleport(targetLocation, {
          dimension: targetDimension,
        });

        system.runTimeout(() => {
          try {
            if (!player || !player.location) return;

            createProgressiveParticles(player, targetLocation, 1.0, true);
            try {
              player.playSound("mob.endermen.portal");
            } catch (error) {
              try {
                player.playSound("mob.endermen.teleport");
              } catch (fallbackError) {
                // 静默处理
              }
            }
            player.onScreenDisplay.setTitle("§a传送成功！", {
              fadeInDuration: 5,
              stayDuration: 40,
              fadeOutDuration: 5,
            });

            let fadeIntensity = 1.0;
            const fadeInterval = system.runInterval(() => {
              try {
                if (!player || !player.location) {
                  system.clearRun(fadeInterval);
                  return;
                }

                createProgressiveParticles(player, targetLocation, fadeIntensity, true);
                fadeIntensity -= 0.1;

                if (fadeIntensity <= 0) system.clearRun(fadeInterval);
              } catch (error) {
                system.clearRun(fadeInterval);
              }
            }, 10);

            player.onScreenDisplay.setActionBar(color.green(`已传送到领地 ${color.yellow(landName)}`));
            useNotify("chat", player, color.green(`已传送到领地 ${color.yellow(landName)}`));
          } catch (error) {
            // 静默处理错误
          }
        }, 1);
      } catch (error) {
        refundTeleportCost(player, "landTeleportCost", "领地传送失败退款");
        player.onScreenDisplay.setTitle("");
        try {
          player.playSound("random.break");
        } catch (soundError) {
          // 忽略音效错误
        }
        player.onScreenDisplay.setActionBar(color.red("传送失败！"));
      }
    };

    // 粒子效果渐进系统
    let particleIntensity = 0.0;
    const particleStep = 0.03;
    let countdownInterval: number | undefined;
    let particleInterval: number | undefined;
    particleInterval = system.runInterval(() => {
      try {
        if (!player || !player.location) {
          if (particleInterval !== undefined) system.clearRun(particleInterval);
          if (countdownInterval !== undefined) system.clearRun(countdownInterval);
          return;
        }

        const currentLocation = player.location;
        const moved =
          Math.abs(currentLocation.x - startLocation.x) > 0.5 ||
          Math.abs(currentLocation.y - startLocation.y) > 0.5 ||
          Math.abs(currentLocation.z - startLocation.z) > 0.5;

        if (moved && particleIntensity > 0.1) {
          if (particleInterval !== undefined) system.clearRun(particleInterval);
          if (countdownInterval !== undefined) system.clearRun(countdownInterval);
          player.onScreenDisplay.setTitle("");
          player.onScreenDisplay.setActionBar(color.red("传送已取消：检测到移动"));
          player.playSound("random.pop");
          return;
        }

        particleIntensity = Math.min(1.0, particleIntensity + particleStep);
        createProgressiveParticles(player, currentLocation, particleIntensity, false);
      } catch (error) {
        if (particleInterval !== undefined) system.clearRun(particleInterval);
      }
    }, 2);

    // 传送倒计时（3秒）
    let countdown = 3;
    countdownInterval = system.runInterval(() => {
      try {
        if (!player || !player.location) {
          system.clearRun(countdownInterval!);
          if (particleInterval !== undefined) system.clearRun(particleInterval);
          return;
        }
      } catch (error) {
        system.clearRun(countdownInterval!);
        if (particleInterval !== undefined) system.clearRun(particleInterval);
        return;
      }

      try {
        const currentLocation = player.location;
        const moved =
          Math.abs(currentLocation.x - startLocation.x) > 0.5 ||
          Math.abs(currentLocation.y - startLocation.y) > 0.5 ||
          Math.abs(currentLocation.z - startLocation.z) > 0.5;

        if (moved && countdown < 3) {
          system.clearRun(countdownInterval!);
          if (particleInterval !== undefined) system.clearRun(particleInterval);
          player.onScreenDisplay.setTitle("");
          player.onScreenDisplay.setActionBar(color.red("传送已取消：检测到移动"));
          player.playSound("random.pop");
          return;
        }
      } catch (error) {
        // 忽略移动检测错误
      }

      if (countdown > 0) {
        player.onScreenDisplay.setTitle(`§e${countdown}`, {
          fadeInDuration: 5,
          stayDuration: 20,
          fadeOutDuration: 5,
        });
        player.playSound("random.click");
        player.onScreenDisplay.setActionBar(`§b正在传送到 §e${landName} §b... §7(请不要移动)`);
        countdown--;
      } else {
        system.clearRun(countdownInterval!);
        if (particleInterval !== undefined) system.clearRun(particleInterval);

        createProgressiveParticles(player, startLocation, 1.0, false);
        system.run(finishTeleport);
      }
    }, 20);

    return undefined; // 返回undefined，因为传送是异步的
  }
}

export default new LandManager();
