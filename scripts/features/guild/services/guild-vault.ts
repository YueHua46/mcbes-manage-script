/**
 * 公会共享仓库服务（基于 1.26.70 VirtualContainer 多人实时同步）
 * - 每个公会拥有 27 格原生箱子仓库，多名公会成员可同时打开并实时同步存取。
 * - 使用 item-stack-persist 序列化保存至独立动态属性数据库，在每次变更、关窗与关服 shutdown 时自动落盘。
 */

import { Container, Player, system } from "@minecraft/server";
import { Database } from "../../../shared/database/database";
import { SystemLog } from "../../../shared/utils/common";
import { deserializeItemStack, PersistedItemStack, serializeItemStack } from "../../../shared/utils/item-stack-persist";
import {
  closeSharedVirtualContainer,
  isVirtualContainerSupported,
  openSharedVirtualContainer,
} from "../../platform/sapi-capabilities";
import type { IGuild } from "../models/guild.model";

export const GUILD_VAULT_SLOTS = 27;

interface GuildVaultRecord {
  slots: Record<string, PersistedItemStack>;
  updatedAt: number;
}

class GuildVaultService {
  private db?: Database<GuildVaultRecord>;

  constructor() {
    system.run(() => {
      this.ensureDb();
    });
  }

  private ensureDb(): Database<GuildVaultRecord> {
    if (!this.db) {
      this.db = new Database<GuildVaultRecord>("guild_shared_vaults");
    }
    return this.db;
  }

  private sharedKey(guildId: string): string {
    return `guild_vault:${guildId}`;
  }

  private saveContainer(guildId: string, container: Container): void {
    try {
      const db = this.ensureDb();
      const slots: Record<string, PersistedItemStack> = {};
      const limit = Math.min(container.size, GUILD_VAULT_SLOTS);
      for (let i = 0; i < limit; i++) {
        const item = container.getItem(i);
        if (!item) continue;
        slots[String(i)] = serializeItemStack(item);
      }
      db.set(guildId, { slots, updatedAt: Date.now() });
      db.save();
    } catch (error) {
      SystemLog.warn(`[GuildVault] 保存公会 ${guildId} 仓库失败: ${String(error)}`);
    }
  }

  private loadIntoContainer(guildId: string, container: Container): void {
    try {
      const record = this.ensureDb().get(guildId);
      if (!record?.slots) return;
      for (const [slotStr, persisted] of Object.entries(record.slots)) {
        const slot = Number(slotStr);
        if (!Number.isInteger(slot) || slot < 0 || slot >= container.size) continue;
        const item = deserializeItemStack(persisted);
        if (item) {
          container.setItem(slot, item);
        }
      }
    } catch (error) {
      SystemLog.warn(`[GuildVault] 加载公会 ${guildId} 仓库失败: ${String(error)}`);
    }
  }

  isSupported(): boolean {
    return isVirtualContainerSupported();
  }

  openVaultForMember(player: Player, guild: IGuild, onUnavailable?: () => void): boolean {
    if (!isVirtualContainerSupported()) {
      onUnavailable?.();
      return false;
    }

    const cleanTag = guild.tag.replace(/§./g, "");
    const container = openSharedVirtualContainer(player, {
      key: this.sharedKey(guild.id),
      size: GUILD_VAULT_SLOTS,
      title: `§6公会共享仓库 §7[${cleanTag}]`,
      populate: (vc) => this.loadIntoContainer(guild.id, vc),
      onItemChange: (event) => {
        this.saveContainer(guild.id, event.container);
      },
      onClose: (event) => {
        this.saveContainer(guild.id, event.container);
      },
      onShutdown: (vc) => {
        this.saveContainer(guild.id, vc);
      },
      onOpenFailed: () => {
        player.sendMessage("§c暂时无法打开公会共享仓库，请先关闭其他界面后再试。");
      },
    });

    return container !== null;
  }

  /** 公会解散时关闭在线成员的共享窗口并清理仓库数据。 */
  deleteGuildVault(guildId: string): void {
    closeSharedVirtualContainer(this.sharedKey(guildId));
    try {
      const db = this.ensureDb();
      if (db.has(guildId)) {
        db.delete(guildId);
        db.save();
      }
    } catch (error) {
      SystemLog.warn(`[GuildVault] 删除公会 ${guildId} 仓库失败: ${String(error)}`);
    }
  }
}

export default new GuildVaultService();
