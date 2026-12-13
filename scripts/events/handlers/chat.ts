/**
 * 聊天相关事件处理器
 */

import { Player, system, world } from "@minecraft/server";
import { eventRegistry } from "../registry";
import { useAllPlayers } from "../../shared/hooks/use-player";
import playerSettings from "../../features/player/services/player-settings";
import setting from "../../features/system/services/setting";
import { guildFacade } from "../../features/guild/services/guild-facade";
import { isMenuChatTrigger } from "../../core/constants";
import { isRealPlayerEntity } from "../../shared/utils/online-players";
import { isDimensionIsolated } from "../../shared/dimension-isolation";

export interface ChatLineColorOverrides {
  nameColor?: string;
  chatColor?: string;
}

/**
 * 构建玩家最终聊天行（供真实聊天与配色预览共同复用，确保所见即所得）
 */
export function formatPlayerChatLine(sender: Player, message: string, overrides: ChatLineColorOverrides = {}): string {
  const alias = playerSettings.getPlayerAlias(sender);
  const serverNameColor = String(setting.getState("playerNameColor") ?? "§f");
  const serverChatColor = String(setting.getState("playerChatColor") ?? "§f");

  const playerNameColor = overrides.nameColor ?? playerSettings.getPlayerCustomNameColor(sender) ?? serverNameColor;
  const playerChatColor = overrides.chatColor ?? playerSettings.getPlayerChatColor(sender) ?? serverChatColor;

  const guildPrefix =
    guildFacade.isGuildModuleEnabled() && setting.getState("guildShowTagInChat") === true
      ? guildFacade.getGuildTagPrefixForChat(sender.name)
      : undefined;
  const guildPart = guildPrefix ? `${guildPrefix} ` : "";

  return alias
    ? `${playerNameColor}${guildPart}${playerNameColor}[${alias}] ${sender.name}： ${playerChatColor}${message}`
    : `${playerNameColor}${guildPart}${playerNameColor}${sender.name}： ${playerChatColor}${message}`;
}

/**
 * 注册聊天事件处理器
 */
export function registerChatEvents(): void {
  // 苦力怕菜单命令
  world.beforeEvents.chatSend.subscribe((event) => {
    const { sender, message } = event;
    if (!isRealPlayerEntity(sender)) return;
    if (isMenuChatTrigger(message)) {
      event.cancel = true;
      system.run(async () => {
        const { openServerMenuForm } = await import("../../ui/forms/server");
        openServerMenuForm(sender);
      });
    }
  });

  // 聊天消息处理（全量本地转发：避免原版聊天触发微软云端敏感词审核导致 1s+ 延迟与中文误杀成 ###）
  world.beforeEvents.chatSend.subscribe((e) => {
    const { message, sender } = e;
    if (!isRealPlayerEntity(sender)) return;
    if (isMenuChatTrigger(message)) return;
    e.cancel = true;

    if (isDimensionIsolated(sender.dimension.id)) return;

    const displayText = formatPlayerChatLine(sender, message);

    const allPlayers = useAllPlayers().filter((player) => !isDimensionIsolated(player.dimension.id));
    allPlayers.forEach((player) => {
      const isOpenChat = player.getDynamicProperty("Chat") as boolean | undefined;
      if (typeof isOpenChat === "undefined") {
        player.setDynamicProperty("Chat", true);
        player.sendMessage({ rawtext: [{ text: displayText }] });
        return;
      }
      if (isOpenChat) {
        if (player.getDynamicProperty("ChatBlackList")) {
          try {
            const blackList = JSON.parse(player.getDynamicProperty("ChatBlackList") as string) as string[];
            if (Array.isArray(blackList) && blackList.includes(sender.name)) return;
          } catch {
            // ignore malformed blacklist property
          }
        }
        player.sendMessage({ rawtext: [{ text: displayText }] });
      }
    });
  });
}

// 注册到事件中心
eventRegistry.register("chat", registerChatEvents);
