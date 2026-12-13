import { system } from "@minecraft/server";
import { economic } from "../../economic";
import { getOnlineRealPlayers } from "../../../shared/utils/online-players";
import { getTPS } from "../../../shared/utils/tps";
import { glyphMap } from "../../../assets/glyph-map";
import PlayerSetting, { PLAYER_HUD_MARKER } from "../../player/services/player-settings";
import setting from "./setting";
import hudBroker from "../../hud/runtime-hud-broker";

const HUD_REFRESH_TICKS = 40;

function formatGold(value: number): string {
  const amount = Math.max(0, Math.floor(Number.isFinite(value) ? value : 0));
  if (amount >= 1_000_000_000) return `${(amount / 1_000_000_000).toFixed(1)}B`;
  if (amount >= 1_000_000) return `${(amount / 1_000_000).toFixed(1)}M`;
  if (amount >= 10_000) return `${(amount / 1_000).toFixed(1)}K`;
  return String(amount);
}

function getTpsColor(tps: number): string {
  if (tps >= 18) return "§a";
  if (tps >= 15) return "§e";
  return "§c";
}

function getPingColor(ping: number): string {
  if (ping < 80) return "§a";
  if (ping < 160) return "§e";
  return "§c";
}

function readPlayerPingMs(player: { getPing?: () => number }): number | undefined {
  try {
    if (typeof player.getPing !== "function") return undefined;
    const ping = Math.round(player.getPing());
    return Number.isFinite(ping) && ping >= 0 ? ping : undefined;
  } catch {
    return undefined;
  }
}

system.runInterval(() => {
  const players = getOnlineRealPlayers();
  if (players.length === 0) return;
  const tps = Math.max(0, Math.min(20, getTPS()));
  const tpsText = tps.toFixed(1);
  const economyEnabled = setting.getState("economy") === true;

  for (const player of players) {
    try {
      if (!PlayerSetting.getPlayerHudEnabled(player)) {
        hudBroker.clearPersistentStatus(player);
        continue;
      }
      const segments = [
        `§r${glyphMap.clock} §7TPS ${getTpsColor(tps)}${tpsText}`,
        `§r${glyphMap.friends} §7在线 §a${players.length}`,
      ];
      const pingMs = readPlayerPingMs(player);
      if (pingMs !== undefined) {
        segments.push(`§r§7延迟 ${getPingColor(pingMs)}${pingMs}ms`);
      }
      if (economyEnabled) {
        const gold = economic.getWallet(player.name).gold;
        segments.unshift(`§r${glyphMap.coins} §7金币 §6${formatGold(gold)}`);
      }
      hudBroker.setPersistentStatus(player, `${PLAYER_HUD_MARKER}${segments.join("   §8•   ")}`);
    } catch (error) {
      console.warn(`[PlayerHud] 刷新 ${player.name} 的 HUD 失败: ${(error as Error).message}`);
    }
  }
}, HUD_REFRESH_TICKS);
