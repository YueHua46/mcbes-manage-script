/**
 * 玩家设置服务
 * 完整迁移自 Modules/Player/PlayerSetting.ts (145行)
 */

import { Player } from "@minecraft/server";
import hudBroker from "../../hud/runtime-hud-broker";
import { namePrefixMap } from "../../../assets/glyph-map";

export const PLAYER_HUD_MARKER = "[CMHUD]";
export const PLAYER_HUD_HIDE_MARKER = "[CMHUD_HIDE]";

export enum EFunNames {
  TPA = "TPA",
  TPADoNotDisturb = "TPADoNotDisturb",
  Chat = "Chat",
  LandBoundaryParticles = "LandBoundaryParticles",
}

// 支持的颜色列表
export const nameColors: Record<string, string> = {
  "§0": "黑色",
  "§1": "深蓝色",
  "§2": "深绿色",
  "§3": "深青色",
  "§4": "深红色",
  "§5": "深紫色",
  "§6": "金色",
  "§7": "浅灰色",
  "§8": "深灰色",
  "§9": "蓝色",
  "§a": "绿色",
  "§b": "青色",
  "§c": "红色",
  "§d": "粉紫色",
  "§e": "黄色",
  "§f": "白色",
  "§g": "矿币金",
  "§h": "石英白",
  "§r": "重置",
};

export interface ColorPaletteOption {
  code: string;
  name: string;
}

/** 下拉框展示顺序：常用亮色在前，深色与特殊色在后 */
export const CHAT_COLOR_PALETTE: readonly ColorPaletteOption[] = [
  { code: "§f", name: "白色" },
  { code: "§e", name: "黄色" },
  { code: "§6", name: "金色" },
  { code: "§a", name: "绿色" },
  { code: "§2", name: "深绿色" },
  { code: "§b", name: "青色" },
  { code: "§3", name: "深青色" },
  { code: "§9", name: "蓝色" },
  { code: "§1", name: "深蓝色" },
  { code: "§d", name: "粉紫色" },
  { code: "§5", name: "深紫色" },
  { code: "§c", name: "红色" },
  { code: "§4", name: "深红色" },
  { code: "§7", name: "浅灰色" },
  { code: "§8", name: "深灰色" },
  { code: "§0", name: "黑色" },
  { code: "§g", name: "矿币金" },
  { code: "§h", name: "石英白" },
];

/**
 * 从可能包含多个格式符的字符串（如 "§f§e"）中提取最终生效的颜色代码（如 "§e"）。
 */
export function extractEffectiveColorCode(code: string | undefined): string | undefined {
  const normalized = (code ?? "").trim();
  if (!normalized) return undefined;
  if (Object.prototype.hasOwnProperty.call(nameColors, normalized)) {
    return normalized;
  }
  const matches = normalized.match(/§[0-9a-z]/gi);
  if (matches && matches.length > 0) {
    for (let i = matches.length - 1; i >= 0; i--) {
      const candidate = matches[i].toLowerCase();
      if (Object.prototype.hasOwnProperty.call(nameColors, candidate)) {
        return candidate;
      }
    }
  }
  return undefined;
}

/**
 * 纯文本颜色名（不带 §，用于 DDUI 下拉框等不解析颜色代码的控件）。
 */
export function getPlainColorName(code: string | undefined, fallback = "默认"): string {
  const effective = extractEffectiveColorCode(code);
  if (effective && nameColors[effective]) {
    return nameColors[effective];
  }
  const stripped = (code ?? "").replace(/§[0-9a-z]/gi, "").trim();
  return stripped || fallback;
}

/**
 * 带颜色代码的颜色名（用于支持 § 渲染的标签与聊天预览）。
 */
export function formatColorCodeLabel(code: string | undefined, fallback = "默认"): string {
  const effective = extractEffectiveColorCode(code);
  if (effective && nameColors[effective]) {
    return `${effective}${nameColors[effective]}§r`;
  }
  const stripped = (code ?? "").replace(/§[0-9a-z]/gi, "").trim();
  return stripped || fallback;
}

export type TNameColor = keyof typeof nameColors;

export interface IPlayerDisplaySettings {
  nameColor: string;
  customNameColor?: string;
  chatColor?: string;
  alias: string;
  avatar: string;
}

class PlayerSetting {
  /**
   * 功能开关（玩家传送和聊天功能开关）
   */
  turnPlayerFunction(funName: EFunNames, player: Player, value?: boolean): void {
    switch (funName) {
      case EFunNames.TPA:
        player.setDynamicProperty("TPA", value);
        break;
      case EFunNames.TPADoNotDisturb:
        player.setDynamicProperty("TPADoNotDisturb", value);
        break;
      case EFunNames.Chat:
        player.setDynamicProperty("Chat", value);
        break;
      case EFunNames.LandBoundaryParticles:
        player.setDynamicProperty("LandBoundaryParticles", value);
        break;
    }
  }

  /**
   * 获取是否持续显示当前所在领地边界（默认关闭）。
   */
  getLandBoundaryParticlesEnabled(player: Player): boolean {
    const v = player.getDynamicProperty("LandBoundaryParticles");
    return v === true || v === "true";
  }

  /**
   * 设置是否持续显示当前所在领地边界。
   */
  setLandBoundaryParticlesEnabled(player: Player, enabled: boolean): void {
    player.setDynamicProperty("LandBoundaryParticles", enabled);
  }

  /**
   * 切换是否持续显示当前所在领地边界，返回切换后的状态。
   */
  toggleLandBoundaryParticles(player: Player): boolean {
    const enabled = !this.getLandBoundaryParticlesEnabled(player);
    this.setLandBoundaryParticlesEnabled(player, enabled);
    return enabled;
  }

  /** 获取右上角玩家状态栏是否显示（默认开启）。 */
  getPlayerHudEnabled(player: Player): boolean {
    const value = player.getDynamicProperty("PlayerHudEnabled");
    return value === undefined || value === true || value === "true";
  }

  /** 设置右上角玩家状态栏显示状态。 */
  setPlayerHudEnabled(player: Player, enabled: boolean): void {
    player.setDynamicProperty("PlayerHudEnabled", enabled);
    if (!enabled) {
      hudBroker.clearPersistentStatus(player);
      hudBroker.showActionHint(player, PLAYER_HUD_HIDE_MARKER, {
        source: "player_hud_setting",
        priority: 100,
        ttl: 6,
        replaceKey: "player_hud_hide",
      });
    }
  }

  /**
   * 设置玩家名字显示颜色
   */
  setPlayerNameColor(player: Player, colorCode: string): boolean {
    if (!Object.prototype.hasOwnProperty.call(nameColors, colorCode)) {
      return false;
    }

    player.setDynamicProperty("nameColor", colorCode);
    player.setDynamicProperty("nameColorCustomized", true);
    return true;
  }

  /**
   * 清除玩家个人名字颜色（恢复跟随服务器默认）
   */
  clearPlayerNameColor(player: Player): void {
    player.setDynamicProperty("nameColor", "");
    player.setDynamicProperty("nameColorCustomized", false);
  }

  /**
   * 获取玩家主动设置的个人名字颜色；未设置时返回 undefined。
   * 兼容旧版存档：旧版重置曾写入默认 "§f"，在未显式自定义标记前视为“跟随服务器默认”。
   */
  getPlayerCustomNameColor(player: Player): string | undefined {
    const raw = player.getDynamicProperty("nameColor");
    if (typeof raw === "string" && raw.trim().length > 0 && Object.prototype.hasOwnProperty.call(nameColors, raw)) {
      if (raw === "§f" && player.getDynamicProperty("nameColorCustomized") !== true) {
        return undefined;
      }
      return raw;
    }
    return undefined;
  }

  /**
   * 获取玩家名字显示颜色（用于头顶显示，未自定义时默认白色）
   */
  getPlayerNameColor(player: Player): string {
    return this.getPlayerCustomNameColor(player) || "§f";
  }

  /**
   * 设置玩家个人聊天文字颜色
   */
  setPlayerChatColor(player: Player, colorCode: string): boolean {
    if (!Object.prototype.hasOwnProperty.call(nameColors, colorCode)) {
      return false;
    }

    player.setDynamicProperty("chatColor", colorCode);
    return true;
  }

  /**
   * 清除玩家个人聊天文字颜色（恢复跟随服务器默认）
   */
  clearPlayerChatColor(player: Player): void {
    player.setDynamicProperty("chatColor", "");
  }

  /**
   * 获取玩家个人聊天文字颜色；未设置时返回 undefined（跟随服务器默认）
   */
  getPlayerChatColor(player: Player): string | undefined {
    const raw = player.getDynamicProperty("chatColor");
    if (typeof raw === "string" && raw.trim().length > 0 && Object.prototype.hasOwnProperty.call(nameColors, raw)) {
      return raw;
    }
    return undefined;
  }

  /**
   * 设置玩家别名
   */
  setPlayerAlias(player: Player, alias: string): boolean {
    if (alias.length > 20) {
      return false;
    }

    const cleanAlias = alias.replace(/[§]/g, "").trim();
    if (cleanAlias.length === 0) {
      player.setDynamicProperty("alias", "");
    } else {
      player.setDynamicProperty("alias", cleanAlias);
    }

    return true;
  }

  /**
   * 获取玩家别名
   */
  getPlayerAlias(player: Player): string {
    return (player.getDynamicProperty("alias") as string) || "";
  }

  /**
   * 获取玩家显示名称（包含颜色和别名）
   */
  getPlayerDisplayName(player: Player): string {
    const nameColor = this.getPlayerNameColor(player);
    const alias = this.getPlayerAlias(player);

    if (alias) {
      return `${nameColor}[${alias}] ${player.name}`;
    } else {
      return `${nameColor}${player.name}`;
    }
  }

  /**
   * 获取玩家的显示设置
   */
  getPlayerDisplaySettings(player: Player): IPlayerDisplaySettings {
    return {
      nameColor: this.getPlayerNameColor(player),
      customNameColor: this.getPlayerCustomNameColor(player),
      chatColor: this.getPlayerChatColor(player),
      alias: this.getPlayerAlias(player),
      avatar: "",
    };
  }

  /**
   * 获取 TPA 勿扰模式是否开启（默认关闭）
   */
  getTPADoNotDisturb(player: Player): boolean {
    const v = player.getDynamicProperty("TPADoNotDisturb");
    if (v === undefined) return false;
    return v === true || v === "true";
  }

  /**
   * 重置玩家显示设置
   */
  resetPlayerDisplaySettings(player: Player): void {
    player.setDynamicProperty("nameColor", "");
    player.setDynamicProperty("nameColorCustomized", false);
    player.setDynamicProperty("chatColor", "");
    player.setDynamicProperty("alias", "");
    player.setDynamicProperty("avatar", "0");
  }
}

export default new PlayerSetting();
