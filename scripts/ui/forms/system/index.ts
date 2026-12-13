/**
 * 系统设置表单
 * 迁移自 Modules/System/Forms.ts（主要部分）
 */

import { Player, RawMessage, world, ItemStack } from "@minecraft/server";
import { CreeperModalFormData as ModalFormData } from "../../creeper-modal-form";
import { CreeperActionFormData as ActionFormData } from "../../creeper-action-form";
import type { IGuild } from "../../../features/guild/models/guild.model";
import { color, colorCodes } from "../../../shared/utils/color";
import { getOnlineRealPlayerByName, getOnlineRealPlayers } from "../../../shared/utils/online-players";
import setting from "../../../features/system/services/setting";
import { openServerMenuForm } from "../server";
import { openDialogForm, openConfirmDialogForm } from "../../../ui/components/dialog";
import { openServerChatColorPickerForm } from "../../components/chat-color-picker";
import { formatColorCodeLabel } from "../../../features/player/services/player-settings";
import guildService from "../../../features/guild/services/guild-service";
import wayPoint from "../../../features/waypoint/services/waypoint";
import { isAdmin } from "../../../shared/utils/common";
import { officeShopSettingForm } from "./office-shop-setting";
import { openPlayerInventoryAdminForm } from "./player-inventory-admin";
import { openNotifyForms } from "../notify";
import { openBehaviorLogForm } from "../behavior-log";
import { openOfflineDurationQueryMenu } from "./offline-duration-query";
import { openAntiDupeSettingsForm } from "./anti-dupe-settings";
import { openJoinPopupAnnouncementManageForm } from "./join-popup-announcement";
import { openLiveServerPanel } from "./live-server-panel";
import { openCustomDimensionManageForm } from "./custom-dimensions";
import { openFloatingTextMenu } from "../floating-text";
import { openQuestSystemManageForm } from "../quest-system";
import {
  BDS_ONLY_FEATURE_HINT,
  isServerAdminBuild,
  STANDARD_BUILD_LIMITATION_HINT,
} from "../../../features/platform/sapi-capabilities";
import pvpManager from "../../../features/pvp/services/pvp-manager";
import landSnapshotService from "../../../features/land/services/land-snapshot";
import itemPriceDb from "../../../features/economic/services/item-price-database";
import economic, { MONEY_SCOREBOARD_MAX } from "../../../features/economic/services/economic";
import { dynamicMatchIconPath } from "../../../assets/texture-paths";
import floatingTextService from "../../../features/floating-text/services/floating-text";
import {
  getMonsterLocalizationKey,
  getMonsterRewardOverrides,
  monsterByGold,
} from "../../../features/economic/data/monster-by-gold";
import questPlayerService from "../../../features/quest/services/quest-player";
import questSnapshotRuntime from "../../../features/quest/snapshots/runtime-snapshot-queue";
import hudBroker from "../../../features/hud/runtime-hud-broker";
import { openRedemptionCodeManageForm } from "../redemption-code";

// ==================== 领地飞行（管理） ====================

function openLandFlightSettingsForm(player: Player): void {
  const form = new ModalFormData();
  form.title("领地飞行设置");
  form.toggle("启用领地内飞行", {
    defaultValue: setting.getState("landFlightEnabled") === true,
  });
  form.toggle("飞行中按周期扣金币", {
    defaultValue: setting.getState("landFlightUseEconomy") === true,
    tooltip:
      "关闭：领地内飞行不花钱。开启：普通玩家在飞行时每隔下方「间隔」秒扣一次金币；填 0 金币则等于不扣。管理员飞行不扣。需经济系统已启用。",
  });
  form.textField("扣费间隔（秒）", "10～86400，例如 60 表示每分钟扣一次", {
    defaultValue: String(setting.getState("landFlightBillingIntervalSec")),
  });
  form.textField("每个间隔扣多少金币", "填 0 表示不扣钱；仅对普通玩家生效", {
    defaultValue: String(setting.getState("landFlightGoldPerInterval")),
  });
  form.textField("离开领地宽限（秒）", "0～30；0 表示一出领地立即收回飞行；仅离开领地边界时生效", {
    defaultValue: String(setting.getState("landFlightLeaveGraceSec")),
  });
  form.submitButton("确认");

  form.show(player).then((data) => {
    if (data.cancelationReason) return;
    const { formValues } = data;
    if (!formValues) return;

    const enabled = formValues[0] as boolean;
    const useEco = formValues[1] as boolean;
    const secStr = String(formValues[2] ?? "");
    const goldStr = String(formValues[3] ?? "");
    const graceStr = String(formValues[4] ?? "");

    const sec = Math.floor(Number(secStr));
    if (!Number.isFinite(sec) || sec < 10 || sec > 86400) {
      openDialogForm(player, { title: "设置失败", desc: color.red("扣费间隔须为 10～86400 之间的整数（秒）") }, () =>
        openLandFlightSettingsForm(player)
      );
      return;
    }
    const gold = Math.floor(Number(goldStr));
    if (!Number.isFinite(gold) || gold < 0) {
      openDialogForm(player, { title: "设置失败", desc: color.red("金币数须为 0 或正整数") }, () =>
        openLandFlightSettingsForm(player)
      );
      return;
    }
    const graceSec = Math.floor(Number(graceStr));
    if (!Number.isFinite(graceSec) || graceSec < 0 || graceSec > 30) {
      openDialogForm(player, { title: "设置失败", desc: color.red("离开领地宽限须为 0～30 之间的整数（秒）") }, () =>
        openLandFlightSettingsForm(player)
      );
      return;
    }

    setting.setState("landFlightEnabled", enabled);
    setting.setState("landFlightUseEconomy", useEco);
    setting.setState("landFlightBillingIntervalSec", String(sec));
    setting.setState("landFlightGoldPerInterval", String(gold));
    setting.setState("landFlightLeaveGraceSec", String(graceSec));

    openDialogForm(
      player,
      {
        title: "设置成功",
        desc: color.green("领地飞行设置已更新。"),
      },
      () => void openLandManageForm(player)
    );
  });
}

const LAND_PARTICLE_LEVEL_OPTIONS = [
  { value: "off", label: "关闭", description: "完全关闭领地常显粒子，性能开销最低" },
  { value: "low", label: "省流", description: "80 格范围，完整 3D 稀疏符文结界，无巡游光" },
  { value: "balanced", label: "均衡（推荐）", description: "128 格范围，完整 3D 秘法符文与双环巡游光" },
  { value: "high", label: "绚丽", description: "192 格范围，密集 3D 符文、八角法阵与立柱追光" },
] as const;

function openLandParticleSettingsForm(player: Player): void {
  const current = String(setting.getState("landBoundaryParticleLevel"));
  const currentIndex = Math.max(
    0,
    LAND_PARTICLE_LEVEL_OPTIONS.findIndex((item) => item.value === current)
  );
  const form = new ModalFormData();
  form.title("领地粒子效果");
  form.dropdown(
    "常显粒子档位",
    LAND_PARTICLE_LEVEL_OPTIONS.map((item) => `${item.label}：${item.description}`),
    { defaultValueIndex: currentIndex }
  );
  form.submitButton("保存");
  form.show(player).then((data) => {
    if (data.canceled || !data.formValues) {
      void openLandManageForm(player);
      return;
    }
    const selected = LAND_PARTICLE_LEVEL_OPTIONS[Number(data.formValues[0])] ?? LAND_PARTICLE_LEVEL_OPTIONS[2];
    setting.setState("landBoundaryParticleLevel", selected.value);
    openDialogForm(
      player,
      { title: "设置成功", desc: color.green(`领地常显粒子已切换为「${selected.label}」档。`) },
      () => void openLandManageForm(player)
    );
  });
}

function openLandTeleportSettingsForm(player: Player): void {
  const form = new ModalFormData();
  form.title("领地传送设置");
  form.toggle("允许普通玩家使用领地传送", {
    defaultValue: setting.getState("landTeleportEnabled") === true,
    tooltip: "关闭后，普通玩家将看不到领地传送与传送点设置入口，也无法调用传送；管理员仍可使用，已有传送点数据会保留。",
  });
  form.submitButton("保存");
  form.show(player).then((data) => {
    if (data.canceled || !data.formValues) {
      void openLandManageForm(player);
      return;
    }
    const enabled = data.formValues[0] === true;
    setting.setState("landTeleportEnabled", enabled);
    openDialogForm(
      player,
      {
        title: "设置成功",
        desc: enabled
          ? color.green("普通玩家领地传送功能已开启。")
          : color.yellow("普通玩家领地传送功能已关闭；已有传送点会保留，管理员仍可使用。"),
      },
      () => void openLandManageForm(player)
    );
  });
}

// ==================== 系统设置主菜单 ====================

export function openSystemSettingForm(player: Player): void {
  if (!isAdmin(player)) {
    player.sendMessage(color.red("只有管理员可以访问系统设置！"));
    return;
  }

  const form = new ActionFormData();
  form.title("服务器设置");

  const buttons = [
    {
      text: "服务器实时面板",
      icon: "textures/icons/server_live_dashboard",
      action: () => void openLiveServerPanel(player, () => openSystemSettingForm(player)),
    },
    {
      text: "性能诊断",
      icon: "textures/icons/eyes",
      action: async () => {
        const { openPerformanceDiagnosticsMenu } = await import("../performance");
        openPerformanceDiagnosticsMenu(player, () => openSystemSettingForm(player));
      },
    },
    {
      text: "通用系统设置",
      icon: "textures/icons/gear",
      action: () => openGeneralSettingsForm(player),
    },
    {
      text: "功能开关管理",
      icon: "textures/icons/gadgets",
      action: () => openModuleToggleForm(player),
    },
    {
      text: "领地系统管理",
      icon: "textures/icons/menu_land",
      action: async () => {
        openLandManageForm(player);
      },
    },
    {
      text: "坐标点管理",
      icon: "textures/icons/menu_waypoint",
      action: () => openWayPointManageMenu(player),
    },
    {
      text: "公会系统管理",
      icon: "textures/icons/menu_guild",
      action: () => openGuildSystemSettingsMenu(player),
    },
    {
      text: "悬浮文字管理",
      icon: "textures/icons/menu_floating_text",
      action: () => openFloatingTextMenu(player),
    },
    {
      text: "通知管理",
      icon: "textures/icons/duyuru",
      action: async () => {
        openNotifyForms(player);
      },
    },
    {
      text: "进服弹窗公告",
      icon: "textures/icons/join_popup_announcement",
      action: () => openJoinPopupAnnouncementManageForm(player),
    },
    {
      text: "试玩模式管理",
      icon: "textures/icons/game_battle_box",
      action: () => openTrialModeManageForm(player),
    },
    {
      text: "经济系统管理",
      icon: "textures/icons/menu_economy",
      action: () => openEconomyManageForm(player),
    },
    {
      text: "自定义维度管理",
      icon: "textures/icons/custom_dimensions",
      action: () => openCustomDimensionManageForm(player, () => openSystemSettingForm(player)),
    },
    {
      text: "任务系统",
      icon: "textures/icons/menu_quest",
      action: () => openQuestSystemManageForm(player, () => openSystemSettingForm(player)),
    },
    {
      text: "PVP管理",
      icon: "textures/icons/menu_pvp",
      action: async () => {
        const { openPvpManagementForm } = await import("../pvp/admin");
        openPvpManagementForm(player);
      },
    },
    {
      text: "黑名单管理",
      icon: "textures/icons/blacklist_list",
      action: async () => {
        if (isServerAdminBuild()) {
          const { openBlacklistManageForm } = await import("../blacklist");
          openBlacklistManageForm(player);
          return;
        }

        openDialogForm(
          player,
          {
            title: "黑名单管理不可用",
            desc:
              color.yellow(`${STANDARD_BUILD_LIMITATION_HINT}\n\n`) +
              color.gray("因此本版本无法提供黑名单管理、进服前黑名单校验等相关功能。\n") +
              color.white("但也正因为移除了这些模块，本版本才可用于本地存档、BDS 与 Realms 领域服。\n\n") +
              color.white(BDS_ONLY_FEATURE_HINT),
          },
          () => openSystemSettingForm(player)
        );
      },
    },
    {
      text: "玩家行为日志",
      icon: "textures/icons/eyes",
      action: () => openBehaviorLogForm(player),
    },
    {
      text: "防刷物品设置",
      icon: "textures/icons/infinibag",
      action: () => openAntiDupeSettingsForm(player),
    },
    {
      text: "离线玩家时长查询",
      icon: "textures/icons/saat",
      action: () => openOfflineDurationQueryMenu(player, () => openSystemSettingForm(player)),
    },
    {
      text: "玩家背包管理",
      icon: "textures/icons/player_inventory_admin",
      action: () => openPlayerInventoryAdminForm(player),
    },
  ];

  buttons.forEach((button) => {
    form.button(button.text, button.icon);
  });

  form.button("返回", "textures/icons/back");

  form.show(player).then((data) => {
    if (data.canceled || data.cancelationReason) return;
    if (data.selection === buttons.length) {
      openServerMenuForm(player);
      return;
    }
    if (typeof data.selection === "number") {
      buttons[data.selection].action();
    }
  });
}

// ==================== 通用系统设置 ====================

export function openGeneralSettingsForm(player: Player): void {
  const form = new ActionFormData();
  form.title("通用系统设置");

  const settingItems = [
    { key: "serverName", name: "服务器名称(将会影响进服玩家看到的欢迎信息中的服务器名称)", type: "string" },
    { key: "welcomeMessage", name: "进服欢迎消息(支持颜色代码和\\n换行符)", type: "string" },
    { key: "killItemAmount", name: "掉落物清理数量阈值", type: "number" },
    { key: "randomTpRange", name: "随机传送范围", type: "number" },
    { key: "randomTeleportCost", name: "随机传送费用(0为免费)", type: "number" },
    { key: "backToDeathCost", name: "回到死亡地点费用(0为免费)", type: "number" },
    { key: "tpaTeleportCost", name: "TPA传送费用(0为免费)", type: "number" },
    { key: "waypointTeleportCost", name: "坐标点传送费用(0为免费)", type: "number" },
    { key: "landTeleportCost", name: "领地传送费用(0为免费)", type: "number" },
    { key: "maxLandPerPlayer", name: "每玩家最大领地数(不含已登记为公会领地的地块)", type: "number" },
    { key: "maxLandBlocks", name: "领地最大方块数", type: "number" },
    { key: "maxPrivatePointsPerPlayer", name: "每玩家最大私人坐标点数", type: "number" },
    { key: "maxPublicPointsPerPlayer", name: "每玩家最大公开坐标点数", type: "number" },
    { key: "chatColorTheme", name: "全服聊天配色（名称与发言）", type: "colorTheme" },
    { key: "trialModeDuration", name: "试玩模式时长(秒)", type: "number" },
    { key: "land1BlockPerPrice", name: "领地每方块价格", type: "number" },
    { key: "daily_gold_limit", name: "每日金币获取上限", type: "number" },
    { key: "startingGold", name: "新玩家初始金币", type: "number" },
    { key: "fakePlayerMaxPerPlayer", name: "每玩家最大假人数", type: "number" },
    { key: "fakePlayerCreateCost", name: "创建假人费用", type: "number" },
    { key: "fakePlayerReviveCost", name: "新版假人复活费用", type: "number" },
    { key: "redPacketExpiryHours", name: "全服红包有效时长(小时，过期未领退回)", type: "number" },
    { key: "behaviorLogMaxEntries", name: "行为日志最大保留条数", type: "number" },
    { key: "itemWatchSnapshotMaxEntries", name: "物品监控背包快照最大保留条数", type: "number" },
    { key: "behaviorLogLocationIntervalSec", name: "行为日志坐标采样间隔(秒)", type: "number" },
  ];

  settingItems.forEach((item) => {
    if (item.type === "colorTheme") {
      const nameColorLabel = formatColorCodeLabel(String(setting.getState("playerNameColor") ?? "§f"));
      const chatColorLabel = formatColorCodeLabel(String(setting.getState("playerChatColor") ?? "§f"));
      form.button(`${item.name}\n名称: ${nameColorLabel} | 发言: ${chatColorLabel}`, "textures/icons/name_color");
      return;
    }
    const currentValue = setting.getState(item.key as any);
    // 第二行用高对比辅助色，避免表单按钮背景上发灰发蓝看不清。
    form.button(`${item.name}\n当前: ${String(currentValue)}`, "textures/icons/gadgets");
  });

  form.button("返回", "textures/icons/back");

  form.show(player).then((data) => {
    if (data.canceled || data.cancelationReason) return;

    if (data.selection === settingItems.length) {
      openSystemSettingForm(player);
      return;
    }

    if (typeof data.selection === "number" && data.selection < settingItems.length) {
      const selectedItem = settingItems[data.selection];
      if (selectedItem.type === "colorTheme") {
        openServerChatColorPickerForm(player, () => openGeneralSettingsForm(player));
        return;
      }
      openEditSettingForm(player, selectedItem.key, selectedItem.name, selectedItem.type as "number" | "string", () =>
        openGeneralSettingsForm(player)
      );
    }
  });
}

function openEditSettingForm(
  player: Player,
  key: string,
  name: string,
  type: "number" | "string",
  afterSave: () => void
): void {
  const form = new ModalFormData();
  form.title(`编辑 ${name}`);

  const currentValue = setting.getState(key as any);
  form.textField(name, `请输入新值`, {
    defaultValue: String(currentValue),
  });
  form.submitButton("确认");

  form.show(player).then((data) => {
    if (data.cancelationReason) return;
    const { formValues } = data;
    if (formValues?.[0]) {
      const newValue = formValues[0].toString();
      let savedValue = newValue;

      if (type === "number") {
        const numValue = Number(newValue);
        if (isNaN(numValue)) {
          openDialogForm(player, {
            title: "设置失败",
            desc: color.red("请输入有效的数字！"),
          });
          return;
        }
        if (
          [
            "randomTeleportCost",
            "backToDeathCost",
            "tpaTeleportCost",
            "waypointTeleportCost",
            "landTeleportCost",
            "fakePlayerCreateCost",
            "fakePlayerReviveCost",
          ].includes(key)
        ) {
          const cost = Math.floor(numValue);
          if (!Number.isFinite(cost) || cost < 0) {
            openDialogForm(player, {
              title: "设置失败",
              desc: color.red("费用须为 0 或正整数"),
            });
            return;
          }
          savedValue = String(cost);
          setting.setState(key as any, savedValue);
        } else if (key === "redPacketExpiryHours") {
          const h = Math.floor(numValue);
          if (h < 1 || h > 8760) {
            openDialogForm(player, {
              title: "设置失败",
              desc: color.red("红包有效时长须为 1～8760 之间的整数（小时）"),
            });
            return;
          }
          savedValue = String(h);
          setting.setState(key as any, savedValue);
        } else {
          setting.setState(key as any, newValue);
        }
      } else {
        setting.setState(key as any, newValue);
      }

      openDialogForm(
        player,
        {
          title: "设置成功",
          desc: color.green(`${name} 已更新为: ${savedValue}`),
        },
        afterSave
      );
    }
  });
}

// ==================== 公会系统管理 ====================

function openGuildSystemSettingsMenu(player: Player): void {
  const form = new ActionFormData();
  form.title("公会系统管理");
  form.body("§7公会总开关请在「功能开关管理」中设置。\n§0以下为数值、金库费用与附属选项。");
  form.button("数值与限额", "textures/icons/gadgets");
  form.button("显示与行为开关", "textures/icons/gadgets");
  form.button("强制解散公会", "textures/icons/deny");
  form.button("返回", "textures/icons/back");

  form.show(player).then((data) => {
    if (data.canceled || data.cancelationReason) return;
    switch (data.selection) {
      case 0:
        openGuildNumericSettingsForm(player);
        break;
      case 1:
        openGuildToggleSettingsForm(player);
        break;
      case 2:
        openGuildAdminForceDisbandListForm(player, 1);
        break;
      case 3:
        openSystemSettingForm(player);
        break;
      default:
        break;
    }
  });
}

function openGuildNumericSettingsForm(player: Player): void {
  const form = new ActionFormData();
  form.title("公会数值与限额");

  const settingItems = [
    { key: "guildMaxMembers", name: "每公会最大人数", type: "number" as const },
    { key: "guildCreateCost", name: "创建公会费用(从个人钱包扣)", type: "number" as const },
    { key: "guildTagMaxLen", name: "公会标签最大长度", type: "number" as const },
    { key: "guildNameMaxLen", name: "公会名称最大长度", type: "number" as const },
    { key: "guildInviteExpireSec", name: "公会邀请有效期(秒)", type: "number" as const },
    { key: "guildMaxLandsPerGuild", name: "每公会最大公会领地数(与个人领地上限独立)", type: "number" as const },
    { key: "guildMaxWaypointsPerGuild", name: "每公会最大公会坐标数(不占成员私人名额)", type: "number" as const },
    { key: "guildTreasuryCostLandCreate", name: "新建公会领地时从金库扣费(0为不扣)", type: "number" as const },
    { key: "guildTreasuryCostLandBind", name: "登记已有领地为公会领地时从金库扣费(0为不扣)", type: "number" as const },
    { key: "guildTreasuryCostWaypointCreate", name: "新增公会坐标时从金库扣费(0为不扣)", type: "number" as const },
    { key: "guildCreateMinOnlineHours", name: "创建公会所需累计在线(小时,0为不限制)", type: "number" as const },
  ];

  settingItems.forEach((item) => {
    const currentValue = setting.getState(item.key as any);
    form.button(`${item.name}\n当前: ${currentValue}`, "textures/icons/gadgets");
  });

  form.button("返回", "textures/icons/back");

  form.show(player).then((data) => {
    if (data.canceled || data.cancelationReason) return;

    if (data.selection === settingItems.length) {
      openGuildSystemSettingsMenu(player);
      return;
    }

    if (typeof data.selection === "number" && data.selection < settingItems.length) {
      const selectedItem = settingItems[data.selection];
      openEditSettingForm(player, selectedItem.key, selectedItem.name, selectedItem.type, () =>
        openGuildNumericSettingsForm(player)
      );
    }
  });
}

function openGuildToggleSettingsForm(player: Player): void {
  const form = new ModalFormData();
  form.title("公会显示与行为");

  const features: {
    key:
      | "guildShowTagInChat"
      | "guildShowTagInName"
      | "guildBankOfficerWithdraw"
      | "guildLeaveOnBlacklist"
      | "logGuildEvents";
    name: string;
  }[] = [
    { key: "guildShowTagInChat", name: "聊天中显示公会标签" },
    { key: "guildShowTagInName", name: "名称标签中显示公会标签" },
    { key: "guildBankOfficerWithdraw", name: "允许副会长从金库取款" },
    { key: "guildLeaveOnBlacklist", name: "封禁时自动移出/解散公会" },
    { key: "logGuildEvents", name: "记录公会相关行为日志" },
  ];

  features.forEach((feature) => {
    const currentValue = setting.getState(feature.key as any);
    form.toggle(feature.name, {
      defaultValue: currentValue === true,
    });
  });

  form.submitButton("确认");

  form.show(player).then((data) => {
    if (data.cancelationReason) return;
    const { formValues } = data;
    if (formValues) {
      features.forEach((feature, index) => {
        setting.setState(feature.key as any, formValues[index] as boolean);
      });

      openDialogForm(
        player,
        {
          title: "设置成功",
          desc: color.green("公会相关开关已更新！"),
        },
        () => openGuildSystemSettingsMenu(player)
      );
    }
  });
}

function openGuildAdminForceDisbandListForm(player: Player, page: number = 1): void {
  const allGuilds = guildService.listAllGuildsForAdmin();
  if (allGuilds.length === 0) {
    openDialogForm(player, { title: "提示", desc: "当前没有公会" }, () => openGuildSystemSettingsMenu(player));
    return;
  }

  const pageSize = 10;
  const totalPages = Math.ceil(allGuilds.length / pageSize) || 1;
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize;
  const currentPageGuilds = allGuilds.slice(start, start + pageSize);

  const form = new ActionFormData();
  form.title("强制解散公会");
  form.body(
    [
      `第 ${safePage} / ${totalPages} 页 · 共 ${allGuilds.length} 个公会`,
      ``,
      `§c解散后将彻底清除该公会数据：`,
      `§7· 金库与公会内所有记录`,
      `§7· 本会全部公会坐标`,
      `§7· 本会全部公会领地（领地数据删除）`,
      `§7· 待处理邀请与成员索引`,
    ].join("\n")
  );

  currentPageGuilds.forEach((g: IGuild) => {
    const n = Object.keys(g.members).length;
    form.button(`[${g.tag}] ${g.name}\n会长:${g.ownerName} · ${n}人`, "textures/icons/bina");
  });

  let previousButtonIndex = currentPageGuilds.length;
  let nextButtonIndex = currentPageGuilds.length;

  if (safePage > 1) {
    form.button("上一页", "textures/icons/left_arrow");
    previousButtonIndex++;
    nextButtonIndex++;
  }

  if (safePage < totalPages) {
    form.button("下一页", "textures/icons/right_arrow");
    nextButtonIndex++;
  }

  form.button("返回", "textures/icons/back");

  form.show(player).then((data) => {
    if (data.canceled || data.cancelationReason) return;
    const selectionIndex = data.selection;
    if (selectionIndex === null || selectionIndex === undefined) return;

    const count = currentPageGuilds.length;
    if (selectionIndex >= 0 && selectionIndex < count) {
      const g = currentPageGuilds[selectionIndex];
      openConfirmDialogForm(
        player,
        "强制解散公会",
        `[${g.tag}] ${g.name}\n会长: ${g.ownerName}\n\n§c§l解散后：所有成员移出；本会金库、公会坐标、公会领地（含领地数据）及待处理邀请等将全部清除，不可恢复。确定吗？`,
        () => {
          const err = guildService.adminForceDisbandGuild(player, g.id);
          openDialogForm(
            player,
            {
              title: err ? "失败" : "已解散",
              desc: err ? color.red(err) : color.red("公会已解散。"),
            },
            () => openGuildAdminForceDisbandListForm(player, safePage)
          );
        },
        () => openGuildAdminForceDisbandListForm(player, safePage),
        { dangerConfirm: true }
      );
      return;
    }

    if (selectionIndex === previousButtonIndex - 1 && safePage > 1) {
      openGuildAdminForceDisbandListForm(player, safePage - 1);
    } else if (selectionIndex === nextButtonIndex - 1 && safePage < totalPages) {
      openGuildAdminForceDisbandListForm(player, safePage + 1);
    } else {
      openGuildSystemSettingsMenu(player);
    }
  });
}

// ==================== 功能开关管理 ====================

export function openModuleToggleForm(player: Player): void {
  const form = new ModalFormData();
  form.title("功能开关管理");

  const modules = [
    { key: "player", name: "玩家功能模块" },
    { key: "land", name: "领地功能模块" },
    { key: "wayPoint", name: "坐标点功能模块" },
    { key: "economy", name: "经济系统" },
    { key: "pvp", name: "PVP系统（关闭后插件不接管PVP，按原版世界设置处理）" },
    { key: "stats", name: "数据统计（仅此项控制入口，子榜无单独开关）" },
    { key: "quest", name: "任务系统（关闭后隐藏玩家入口并暂停任务进度、自动接取与通知）" },
    { key: "questPresets", name: "预设任务（关闭后仅停用官方预设，自定义任务仍可运行）" },
    { key: "guild", name: "公会系统" },
    { key: "floatingText", name: "悬浮文字系统" },
    { key: "fakePlayer", name: "假人模拟玩家系统" },
    { key: "other", name: "其他功能模块" },
    { key: "help", name: "帮助功能" },
    { key: "sm", name: "苦力怕菜单" },
    { key: "killItem", name: "自动清理掉落物" },
    { key: "trialMode", name: "试玩模式" },
    { key: "randomTeleport", name: "随机传送功能" },
    { key: "backToDeath", name: "回到死亡地点功能" },
    { key: "enableTreeCutOneClick", name: "一键砍树" },
    { key: "enableDigOreOneClick", name: "一键挖矿" },
    { key: "enableCropHarvestOneClick", name: "下蹲连锁收割作物" },
    { key: "enableCropPlantOneClick", name: "下蹲一键连锁播种" },
    { key: "digOreChainObsidian", name: "一键挖矿：连锁黑曜石（含哭泣黑曜石）" },
    { key: "allowPlayerDisplaySettings", name: "允许玩家编辑名字显示设置" },
    ...(isServerAdminBuild() ? ([{ key: "blacklistEnabled", name: "黑名单系统（仅 BDS 增强版可用）" }] as const) : []),
    { key: "behaviorLogEnabled", name: "玩家行为日志" },
    {
      key: "antiDupeEnabled",
      name: "防刷物品总开关（关闭后所有防刷规则与方块白名单登记均不生效；子项在防刷物品设置）",
    },
  ];

  modules.forEach((module) => {
    const currentValue = setting.getState(module.key as any);
    form.toggle(`${module.name}`, {
      defaultValue: currentValue as boolean,
    });
  });

  form.submitButton("确认");

  form.show(player).then((data) => {
    if (data.cancelationReason) return;
    const { formValues } = data;
    if (!formValues) return;

    const applySettings = () => {
      const prevPvpEnabled = setting.getState("pvp") === true;
      const prevQuestEnabled = setting.getState("quest") === true;
      const prevPresetQuestsEnabled = setting.getState("questPresets") === true;
      const pvpModuleIndex = modules.findIndex((m) => m.key === "pvp");
      const questModuleIndex = modules.findIndex((m) => m.key === "quest");
      const presetQuestModuleIndex = modules.findIndex((m) => m.key === "questPresets");
      const nextPvpEnabled = pvpModuleIndex >= 0 ? (formValues[pvpModuleIndex] as boolean) : prevPvpEnabled;
      const nextQuestEnabled = questModuleIndex >= 0 ? (formValues[questModuleIndex] as boolean) : prevQuestEnabled;
      const nextPresetQuestsEnabled =
        presetQuestModuleIndex >= 0 ? (formValues[presetQuestModuleIndex] as boolean) : prevPresetQuestsEnabled;

      modules.forEach((module, index) => {
        const nextValue = formValues[index] as boolean;
        if (module.key === "pvp" && prevPvpEnabled && !nextValue) {
          pvpManager.snapshotModeBeforeModuleOff();
        }
        setting.setState(module.key as any, nextValue);
        if (module.key === "floatingText") {
          floatingTextService.refreshFromSettings();
        }
      });

      if (!prevPvpEnabled && nextPvpEnabled) {
        pvpManager.restoreModeAfterModuleOn();
      }
      if (prevQuestEnabled !== nextQuestEnabled || prevPresetQuestsEnabled !== nextPresetQuestsEnabled) {
        for (const onlinePlayer of world.getAllPlayers()) {
          hudBroker.clearSource(onlinePlayer, "quest");
          if (!nextQuestEnabled) continue;
          questPlayerService.ensureAutoAccepted(onlinePlayer);
          questSnapshotRuntime.markAll(onlinePlayer, "quest_settings_changed");
        }
      }
      openDialogForm(
        player,
        {
          title: "设置成功",
          desc: color.green("模块开关已更新！"),
        },
        () => openSystemSettingForm(player)
      );
    };

    applySettings();
  });
}

// ==================== 试玩模式管理 ====================

export function openTrialModeManageForm(player: Player): void {
  const form = new ActionFormData();
  form.title("试玩模式管理");

  form.button("会员列表", "textures/icons/social");
  form.button("添加会员", "textures/icons/add");
  form.button("移除会员", "textures/icons/deny");
  form.button("返回", "textures/icons/back");

  form.show(player).then((data) => {
    if (data.canceled || data.cancelationReason) return;
    switch (data.selection) {
      case 0:
        openMemberListForm(player);
        break;
      case 1:
        openAddMemberForm(player);
        break;
      case 2:
        openRemoveMemberForm(player);
        break;
      case 3:
        openSystemSettingForm(player);
        break;
    }
  });
}

function openMemberListForm(player: Player): void {
  const { memberManager } = require("../../../features/system/services/trial-mode");
  const members = memberManager.getAllMembers();

  const form = new ActionFormData();
  form.title("正式会员列表");

  if (members.length === 0) {
    form.body(color.yellow("当前没有正式会员"));
  } else {
    let bodyText = "§a正式会员列表:\n\n";
    members.forEach((memberName: string, index: number) => {
      bodyText += `${index + 1}. §b${memberName}\n`;
    });
    form.body(bodyText);
  }

  form.button("返回", "textures/icons/back");

  form.show(player).then((data) => {
    if (data.canceled) return;
    openTrialModeManageForm(player);
  });
}

function openAddMemberForm(player: Player): void {
  const onlinePlayers = getOnlineRealPlayers();
  const playerNames = onlinePlayers.map((p) => p.name);

  if (playerNames.length === 0) {
    // 理论上不会发生，因为至少当前玩家应该在线
    const form = new ModalFormData();
    form.title("添加会员");
    form.textField("玩家名称", "请输入玩家名称（支持批量，用逗号分隔）");
    form.submitButton("确认");

    form.show(player).then((data) => {
      if (data.cancelationReason) return;
      const { formValues } = data;
      if (formValues?.[0]) {
        const { memberManager } = require("../../../features/system/services/trial-mode");
        const namesToAdd = formValues[0]
          .toString()
          .split(",")
          .map((n) => n.trim())
          .filter((n) => n.length > 0);

        let successCount = 0;
        namesToAdd.forEach((name: string) => {
          if (memberManager.addMember(name)) {
            successCount++;
          }
        });

        openDialogForm(
          player,
          {
            title: "操作完成",
            desc: color.green(`成功添加 ${successCount} 个会员`),
          },
          () => openTrialModeManageForm(player)
        );
      }
    });
  } else {
    // 有在线玩家，显示下拉框和文本输入框
    const form = new ModalFormData();
    form.title("添加会员");
    form.dropdown("选择在线玩家", ["-- 不选择 --", ...playerNames], {
      defaultValueIndex: 0,
    });
    form.textField("或直接输入玩家名称（二选一，优先使用输入，支持批量，用逗号分隔）", "输入玩家名称", {
      defaultValue: "",
    });
    form.submitButton("确认");

    form.show(player).then((data) => {
      if (data.cancelationReason) return;
      const { formValues } = data;

      const selectedIndex = formValues?.[0] as number;
      const inputName = formValues?.[1] as string;

      const { memberManager } = require("../../../features/system/services/trial-mode");
      let namesToAdd: string[] = [];

      // 优先使用文本输入，如果为空则使用下拉框选择
      if (inputName && inputName.trim() !== "") {
        namesToAdd = inputName
          .split(",")
          .map((n) => n.trim())
          .filter((n) => n.length > 0);
      } else if (selectedIndex > 0) {
        namesToAdd = [playerNames[selectedIndex - 1]];
      }

      if (namesToAdd.length === 0) {
        openDialogForm(
          player,
          {
            title: "添加失败",
            desc: color.red("请选择在线玩家或输入玩家名称"),
          },
          () => openAddMemberForm(player)
        );
        return;
      }

      let successCount = 0;
      namesToAdd.forEach((name: string) => {
        if (memberManager.addMember(name)) {
          successCount++;
        }
      });

      openDialogForm(
        player,
        {
          title: "操作完成",
          desc: color.green(`成功添加 ${successCount} 个会员`),
        },
        () => openTrialModeManageForm(player)
      );
    });
  }
}

function openRemoveMemberForm(player: Player): void {
  const onlinePlayers = getOnlineRealPlayers();
  const playerNames = onlinePlayers.map((p) => p.name);

  if (playerNames.length === 0) {
    // 理论上不会发生，因为至少当前玩家应该在线
    const form = new ModalFormData();
    form.title("移除会员");
    form.textField("玩家名称", "请输入玩家名称（支持批量，用逗号分隔）");
    form.submitButton("确认");

    form.show(player).then((data) => {
      if (data.cancelationReason) return;
      const { formValues } = data;
      if (formValues?.[0]) {
        const { memberManager } = require("../../../features/system/services/trial-mode");
        const namesToRemove = formValues[0]
          .toString()
          .split(",")
          .map((n) => n.trim())
          .filter((n) => n.length > 0);

        let successCount = 0;
        let notMemberCount = 0;
        namesToRemove.forEach((name: string) => {
          if (memberManager.isMember(name)) {
            if (memberManager.removeMember(name)) {
              successCount++;
            }
          } else {
            notMemberCount++;
          }
        });

        let message = color.green(`成功移除 ${successCount} 个会员`);
        if (notMemberCount > 0) {
          message += `\n${color.yellow(`${notMemberCount} 个玩家不是会员`)}`;
        }

        openDialogForm(
          player,
          {
            title: "操作完成",
            desc: message,
          },
          () => openTrialModeManageForm(player)
        );
      }
    });
  } else {
    // 有在线玩家，显示下拉框和文本输入框
    const form = new ModalFormData();
    form.title("移除会员");
    form.dropdown("选择在线玩家", ["-- 不选择 --", ...playerNames], {
      defaultValueIndex: 0,
    });
    form.textField("或直接输入玩家名称（二选一，优先使用输入，支持批量，用逗号分隔）", "输入玩家名称", {
      defaultValue: "",
    });
    form.submitButton("确认");

    form.show(player).then((data) => {
      if (data.cancelationReason) return;
      const { formValues } = data;

      const selectedIndex = formValues?.[0] as number;
      const inputName = formValues?.[1] as string;

      const { memberManager } = require("../../../features/system/services/trial-mode");
      let namesToRemove: string[] = [];

      // 优先使用文本输入，如果为空则使用下拉框选择
      if (inputName && inputName.trim() !== "") {
        namesToRemove = inputName
          .split(",")
          .map((n) => n.trim())
          .filter((n) => n.length > 0);
      } else if (selectedIndex > 0) {
        namesToRemove = [playerNames[selectedIndex - 1]];
      }

      if (namesToRemove.length === 0) {
        openDialogForm(
          player,
          {
            title: "移除失败",
            desc: color.red("请选择在线玩家或输入玩家名称"),
          },
          () => openRemoveMemberForm(player)
        );
        return;
      }

      let successCount = 0;
      let notMemberCount = 0;
      namesToRemove.forEach((name: string) => {
        if (memberManager.isMember(name)) {
          if (memberManager.removeMember(name)) {
            successCount++;
          }
        } else {
          notMemberCount++;
        }
      });

      let message = color.green(`成功移除 ${successCount} 个会员`);
      if (notMemberCount > 0) {
        message += `\n${color.yellow(`${notMemberCount} 个玩家不是会员`)}`;
      }

      openDialogForm(
        player,
        {
          title: "操作完成",
          desc: message,
        },
        () => openTrialModeManageForm(player)
      );
    });
  }
}

// ==================== 坐标点管理菜单 ====================

export const openWayPointManageMenu = (player: Player): void => {
  const form = new ActionFormData();
  form.title("坐标点管理");

  form.button("所有玩家坐标点管理", "textures/icons/waypoint_admin_all");
  form.button("搜索玩家坐标点", "textures/ui/magnifyingGlass");
  form.button("返回", "textures/icons/back");

  form.show(player).then((data) => {
    if (data.canceled || data.cancelationReason) return;
    switch (data.selection) {
      case 0:
        openPlayerWayPointManageForm(player, 1, () => openWayPointManageMenu(player));
        break;
      case 1:
        const { openSearchWayPointForm } = require("../waypoint");
        openSearchWayPointForm(player, () => openWayPointManageMenu(player));
        break;
      case 2:
        openSystemSettingForm(player);
        break;
    }
  });
};

function openPlayerWayPointManageForm(player: Player, page: number = 1, returnForm?: () => void): void {
  const form = new ActionFormData();
  form.title("玩家坐标点管理");

  const wayPoint = require("../../../features/waypoint/services/waypoint").default;
  const players = wayPoint.getWayPointPlayers();

  const pageSize = 10;
  const totalPages = Math.ceil(players.length / pageSize);
  const start = (page - 1) * pageSize;
  const end = Math.min(start + pageSize, players.length);
  const currentPagePlayers = players.slice(start, end);

  currentPagePlayers.forEach((playerName: string) => {
    const waypoints = wayPoint.getPointsByPlayer(playerName);
    const publicCount = waypoints.filter((p: any) => p.type === "public").length;
    const privateCount = waypoints.filter((p: any) => p.type === "private").length;
    // 使用亮色系在淡灰色背景下更清晰：蓝色玩家名 + 清晰的标签颜色
    form.button(
      `${color.blue(playerName)} 的所有坐标点\n${color.green("公共:")} ${color.yellow(publicCount.toString())} ${color.white("|")} ${color.aqua("私有:")} ${color.yellow(privateCount.toString())}`,
      "textures/icons/menu_player"
    );
  });

  let previousButtonIndex = currentPagePlayers.length;
  let nextButtonIndex = currentPagePlayers.length;

  if (page > 1) {
    form.button("上一页", "textures/icons/left_arrow");
    previousButtonIndex++;
    nextButtonIndex++;
  }

  if (page < totalPages) {
    form.button("下一页", "textures/icons/right_arrow");
    nextButtonIndex++;
  }

  form.button("返回", "textures/icons/back");
  form.body(`第 ${page} 页 / 共 ${totalPages} 页`);

  form.show(player).then((data) => {
    if (data.canceled || data.cancelationReason) return;
    const selectionIndex = data.selection;
    if (selectionIndex === null || selectionIndex === undefined) return;

    const currentPagePlayersCount = currentPagePlayers.length;
    const playerIndex = selectionIndex;

    if (playerIndex >= 0 && playerIndex < currentPagePlayersCount) {
      const selectedPlayer = currentPagePlayers[playerIndex];
      const { openPlayerWayPointListForm } = require("../waypoint");
      openPlayerWayPointListForm(player, selectedPlayer, 1, true, () =>
        openPlayerWayPointManageForm(player, page, returnForm)
      );
    } else if (selectionIndex === previousButtonIndex - 1 && page > 1) {
      openPlayerWayPointManageForm(player, page - 1, returnForm);
    } else if (selectionIndex === nextButtonIndex - 1 && page < totalPages) {
      openPlayerWayPointManageForm(player, page + 1, returnForm);
    } else {
      if (returnForm) {
        returnForm();
      } else {
        openWayPointManageMenu(player);
      }
    }
  });
}

// ==================== 管理员：公会坐标（按公会） ====================

function openAdminGuildWaypointForGuildForm(
  player: Player,
  guildId: string,
  listPage: number,
  returnForm?: () => void
): void {
  if (!isAdmin(player)) {
    openDialogForm(player, { title: "提示", desc: color.red("只有管理员可操作") }, () => {
      if (returnForm) returnForm();
      else openSystemSettingForm(player);
    });
    return;
  }

  const g0 = guildService.getGuildById(guildId);
  if (!g0) {
    openDialogForm(player, { title: "提示", desc: color.red("公会不存在") }, () =>
      openAdminGuildWaypointManageForm(player, listPage, returnForm)
    );
    return;
  }

  guildService.ensureGuildWaypointsNormalized(g0);
  const g = guildService.getGuildById(guildId);
  if (!g) {
    openAdminGuildWaypointManageForm(player, listPage, returnForm);
    return;
  }

  const keys = guildService.getGuildWaypointDbKeys(g);
  if (keys.length === 0) {
    openDialogForm(player, { title: "公会坐标", desc: color.gray("该公会暂无公会坐标。") }, () =>
      openAdminGuildWaypointManageForm(player, listPage, returnForm)
    );
    return;
  }

  const form = new ActionFormData();
  form.title("公会坐标（管理员）");
  form.body(`[${g.tag}] ${g.name}\n§0点击下方条目可删除该坐标`);

  const actions: Array<() => void> = [];

  for (const dbKey of keys) {
    const wp = wayPoint.getPointByDbKey(dbKey);
    const label = wp ? wp.name : dbKey;
    const sub = wp ? wp.dimension : "?";
    form.button(`${label}\n${sub}`, "textures/icons/guild_waypoint");
    actions.push(() => {
      openConfirmDialogForm(
        player,
        "删除公会坐标",
        `§e确定删除「${label}」吗？\n§0此操作不可恢复。`,
        () => {
          const err = guildService.adminRemoveGuildWaypointByDbKey(player, guildId, dbKey);
          openDialogForm(
            player,
            {
              title: err ? "失败" : "已删除",
              desc: err ? color.red(err) : color.green("已删除该公会坐标。"),
            },
            () => openAdminGuildWaypointForGuildForm(player, guildId, listPage, returnForm)
          );
        },
        () => openAdminGuildWaypointForGuildForm(player, guildId, listPage, returnForm),
        { dangerConfirm: true }
      );
    });
  }

  form.button("返回", "textures/icons/back");
  actions.push(() => openAdminGuildWaypointManageForm(player, listPage, returnForm));

  form.show(player).then((data) => {
    if (data.canceled || data.cancelationReason) return;
    if (data.selection === null || data.selection === undefined) return;
    const fn = actions[data.selection];
    if (fn) fn();
  });
}

function openAdminGuildWaypointManageForm(player: Player, page: number = 1, returnForm?: () => void): void {
  if (!isAdmin(player)) {
    openDialogForm(player, { title: "提示", desc: color.red("只有管理员可操作") }, () => {
      if (returnForm) returnForm();
      else openSystemSettingForm(player);
    });
    return;
  }

  const allGuilds = guildService.listAllGuildsForAdmin();
  if (allGuilds.length === 0) {
    openDialogForm(player, { title: "提示", desc: color.gray("当前没有公会") }, () => {
      if (returnForm) returnForm();
      else openSystemSettingForm(player);
    });
    return;
  }

  const pageSize = 10;
  const totalPages = Math.ceil(allGuilds.length / pageSize) || 1;
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize;
  const currentPageGuilds = allGuilds.slice(start, start + pageSize);

  const form = new ActionFormData();
  form.title("选择公会（公会坐标）");
  form.body(`第 ${safePage} / ${totalPages} 页 · 共 ${allGuilds.length} 个公会\n§0选择公会后管理其公会坐标`);

  const actions: Array<() => void> = [];

  for (const g of currentPageGuilds) {
    const n = Object.keys(g.members).length;
    form.button(`[${g.tag}] ${g.name}\n会长:${g.ownerName} · ${n}人`, "textures/icons/bina");
    actions.push(() => openAdminGuildWaypointForGuildForm(player, g.id, safePage, returnForm));
  }

  if (safePage > 1) {
    form.button("上一页", "textures/icons/left_arrow");
    actions.push(() => openAdminGuildWaypointManageForm(player, safePage - 1, returnForm));
  }
  if (safePage < totalPages) {
    form.button("下一页", "textures/icons/right_arrow");
    actions.push(() => openAdminGuildWaypointManageForm(player, safePage + 1, returnForm));
  }

  form.button("返回", "textures/icons/back");
  actions.push(() => {
    if (returnForm) returnForm();
    else openSystemSettingForm(player);
  });

  form.show(player).then((data) => {
    if (data.canceled || data.cancelationReason) return;
    if (data.selection === null || data.selection === undefined) return;
    const fn = actions[data.selection];
    if (fn) fn();
  });
}

// ==================== 领地系统管理菜单 ====================

function openLandSnapshotSettingsForm(player: Player): void {
  const form = new ModalFormData();
  form.title("领地快照设置");
  form.label(
    [
      "管理员可开启自动保存快照。开启后系统会按间隔为所有领地排队保存自动快照。",
      "达到每块领地的自动快照数量上限后，会自动删除最旧的自动快照；管理员手动保存的快照不会被自动覆盖。",
      "恢复快照仍只允许管理员操作。",
      "",
      "切块上限越高，允许的领地越大，但保存/恢复时越容易造成卡顿。",
    ].join("\n")
  );
  form.toggle("启用自动保存快照", {
    defaultValue: landSnapshotService.isAutoEnabled(),
  });
  form.textField("自动保存间隔（分钟）", "最小 5，例如 360 表示 6 小时", {
    defaultValue: String(landSnapshotService.getAutoIntervalMinutes()),
  });
  form.textField("每块领地自动快照上限", "1～50；达到上限后覆盖最旧自动快照", {
    defaultValue: String(landSnapshotService.getAutoMaxPerLand()),
  });
  form.toggle("自动快照包含实体", {
    defaultValue: landSnapshotService.getAutoIncludeEntities(),
    tooltip: "开启后会保存画、展示框、生物、掉落物等非玩家实体；恢复时会先清理区域内非玩家实体。",
  });
  form.textField("结构自动切块上限", "默认 10，建议 1～30", {
    defaultValue: String(landSnapshotService.getChunkLimit()),
  });
  form.submitButton("保存");

  form.show(player).then((data) => {
    if (data.canceled || data.cancelationReason) {
      void openLandManageForm(player);
      return;
    }
    const values = data.formValues ?? [];
    const boolValues = values.filter((value): value is boolean => typeof value === "boolean");
    const numericStrings = values
      .filter((value): value is string => typeof value === "string")
      .map((value) => value.trim())
      .filter((value) => value !== "" && Number.isFinite(Number(value)));
    const enabled = boolValues[0] ?? false;
    const includeEntities = boolValues[1] ?? false;
    const intervalMinutes = Number(numericStrings[0]);
    const maxPerLand = Number(numericStrings[1]);
    const chunkLimit = Number(numericStrings[2]);

    const autoResult = landSnapshotService.setAutoConfig({
      enabled,
      intervalMinutes,
      maxPerLand,
      includeEntities,
    });
    if (typeof autoResult === "string") {
      openDialogForm(player, { title: "设置失败", desc: color.red(autoResult) }, () =>
        openLandSnapshotSettingsForm(player)
      );
      return;
    }

    const chunkResult = landSnapshotService.setChunkLimit(chunkLimit);
    if (typeof chunkResult === "string") {
      openDialogForm(player, { title: "设置失败", desc: color.red(chunkResult) }, () =>
        openLandSnapshotSettingsForm(player)
      );
      return;
    }

    openDialogForm(
      player,
      {
        title: "设置成功",
        desc:
          color.green("领地快照设置已更新。\n\n") +
          landSnapshotService.describeAutoConfig() +
          "\n" +
          color.gray(`结构切块上限：${landSnapshotService.getChunkLimit()}`),
      },
      () => void openLandManageForm(player)
    );
  });
}

export const openLandManageForm = async (player: Player): Promise<void> => {
  const form = new ActionFormData();
  form.title("领地系统管理");

  form.button("所有玩家领地管理", "textures/icons/topraklar");
  form.button("搜索玩家领地", "textures/ui/magnifyingGlass");
  form.button("领地飞行设置", "textures/icons/land_flight");
  form.button("领地粒子效果", "textures/icons/gadgets");
  form.button("领地传送设置", "textures/icons/land_teleport_settings");
  form.button("快照功能设置", "textures/icons/fotograf");
  form.button("公会领地（管理员）", "textures/icons/menu_land");
  form.button("公会坐标（管理员）", "textures/icons/guild_waypoint");
  form.button("返回", "textures/icons/back");

  form.show(player).then(async (data) => {
    if (data.canceled || data.cancelationReason) return;
    switch (data.selection) {
      case 0:
        const { openAllPlayerLandManageForm } = await import("../land");
        openAllPlayerLandManageForm(player, 1, () => openLandManageForm(player));
        break;
      case 1:
        const { openSearchLandForm } = await import("../land");
        openSearchLandForm(player, () => openLandManageForm(player));
        break;
      case 2:
        openLandFlightSettingsForm(player);
        break;
      case 3:
        openLandParticleSettingsForm(player);
        break;
      case 4:
        openLandTeleportSettingsForm(player);
        break;
      case 5:
        openLandSnapshotSettingsForm(player);
        break;
      case 6: {
        const { openAdminGuildLandListForm } = await import("../land");
        openAdminGuildLandListForm(player, 1, () => openLandManageForm(player));
        break;
      }
      case 7:
        openAdminGuildWaypointManageForm(player, 1, () => openLandManageForm(player));
        break;
      case 8:
        openSystemSettingForm(player);
        break;
    }
  });
};

// ==================== 经济系统管理 ====================

// 经济系统管理主菜单
export function openEconomyManageForm(player: Player): void {
  if (!isAdmin(player)) {
    player.sendMessage(color.red("只有管理员可以访问经济系统管理。"));
    return;
  }

  const form = new ActionFormData();
  form.title("经济系统管理");

  form.button("官方商店管理", "textures/icons/shop");
  form.button("物品出售价格管理", "textures/icons/coins");
  form.button("玩家金币管理", "textures/icons/rewards");
  form.button("功能设置", "textures/icons/gadgets");
  form.button("怪物金币奖励范围", "textures/icons/zombi");
  form.button("兑换码管理", "textures/icons/gift");
  form.button("返回", "textures/icons/back");

  form.show(player).then((data) => {
    if (data.canceled || data.cancelationReason) return;
    switch (data.selection) {
      case 0:
        officeShopSettingForm.openMainMenu(player);
        break;
      case 1:
        openItemPriceManageForm(player);
        break;
      case 2:
        openPlayerMoneyManageForm(player);
        break;
      case 3:
        openEconomyFeatureToggleForm(player);
        break;
      case 4:
        openMonsterRewardRangeListForm(player);
        break;
      case 5:
        openRedemptionCodeManageForm(player, () => openEconomyManageForm(player));
        break;
      case 6:
        openSystemSettingForm(player);
        break;
    }
  });
}

// ==================== 经济系统功能开关 ====================

// 经济系统功能开关表单
function openEconomyFeatureToggleForm(player: Player): void {
  const form = new ModalFormData();
  form.title("经济系统功能设置");

  const features: {
    key: "monsterKillGoldReward" | "deathGoldPenaltyEnabled" | "deathGoldPenaltyAllowNegativeBalance";
    name: string;
  }[] = [
    { key: "monsterKillGoldReward", name: "杀怪掉金币" },
    { key: "deathGoldPenaltyEnabled", name: "死亡损失金币" },
    { key: "deathGoldPenaltyAllowNegativeBalance", name: "死亡后允许金币扣成负数" },
  ];

  features.forEach((feature) => {
    const currentValue = setting.getState(feature.key);
    form.toggle(`${feature.name}`, {
      defaultValue: currentValue as boolean,
    });
  });
  form.textField("死亡损失金币数量", "非负整数，例如 100；是否可透支由上方开关控制", {
    defaultValue: String(setting.getState("deathGoldPenaltyAmount")),
  });

  form.submitButton("确认");

  form.show(player).then((data) => {
    if (data.cancelationReason) return;
    const { formValues } = data;
    if (formValues) {
      const deathPenaltyAmount = Math.floor(Number(formValues[features.length]));
      if (!Number.isFinite(deathPenaltyAmount) || deathPenaltyAmount < 0) {
        openDialogForm(
          player,
          {
            title: "设置失败",
            desc: color.red("死亡损失金币数量须为 0 或正整数"),
          },
          () => openEconomyFeatureToggleForm(player)
        );
        return;
      }

      features.forEach((feature, index) => {
        setting.setState(feature.key, formValues[index] as boolean);
      });
      setting.setState("deathGoldPenaltyAmount", String(deathPenaltyAmount));

      openDialogForm(
        player,
        {
          title: "设置成功",
          desc: color.green("经济系统功能设置已更新！"),
        },
        () => openEconomyManageForm(player)
      );
    }
  });
}

function openMonsterRewardRangeListForm(player: Player): void {
  const overrides = getMonsterRewardOverrides(setting.getState("monsterKillRewardRanges"));
  const monsters = Object.keys(monsterByGold).sort((a, b) => a.localeCompare(b));
  const form = new ActionFormData();
  form.title("怪物金币奖励范围");
  form.body("§7配置每种怪物击杀后的随机金币范围。最小值与最大值相同时，会固定奖励该数量；设为 0～0 可关闭该怪物奖励。");
  monsters.forEach((monster) => {
    const range = overrides[monster] ?? monsterByGold[monster];
    const suffix = overrides[monster] ? "自定义" : "默认";
    const localizationKey = getMonsterLocalizationKey(monster);
    form.button(
      localizationKey
        ? {
            rawtext: [{ translate: localizationKey }, { text: `\n${range[0]} ～ ${range[1]}  ${suffix}` }],
          }
        : `${monster}\n${range[0]} ～ ${range[1]}  ${suffix}`,
      "textures/icons/zombi"
    );
  });
  if (Object.keys(overrides).length > 0) {
    form.button("恢复全部默认范围", "textures/icons/requeue");
  }
  form.button("返回", "textures/icons/back");

  form.show(player).then((data) => {
    if (data.canceled || data.selection === undefined) return;
    if (data.selection < monsters.length) {
      openMonsterRewardRangeEditForm(player, monsters[data.selection]);
      return;
    }
    const resetIndex = Object.keys(overrides).length > 0 ? monsters.length : -1;
    if (data.selection === resetIndex) {
      openConfirmDialogForm(
        player,
        "恢复默认奖励",
        "§c确定清除所有怪物的自定义奖励范围吗？",
        () => {
          setting.setState("monsterKillRewardRanges", "{}");
          openMonsterRewardRangeListForm(player);
        },
        () => openMonsterRewardRangeListForm(player),
        { dangerConfirm: true }
      );
      return;
    }
    openEconomyManageForm(player);
  });
}

function openMonsterRewardRangeEditForm(player: Player, monster: string): void {
  const overrides = getMonsterRewardOverrides(setting.getState("monsterKillRewardRanges"));
  const defaultRange = monsterByGold[monster];
  if (!defaultRange) {
    openMonsterRewardRangeListForm(player);
    return;
  }
  const current = overrides[monster] ?? defaultRange;
  const form = new ModalFormData();
  const localizationKey = getMonsterLocalizationKey(monster);
  form.title(
    localizationKey ? { rawtext: [{ text: "奖励范围 · " }, { translate: localizationKey }] } : `奖励范围 · ${monster}`
  );
  form.textField("最小奖励金币", "非负整数", { defaultValue: String(current[0]) });
  form.textField("最大奖励金币", "非负整数；与最小值相同时为固定奖励", { defaultValue: String(current[1]) });
  form.toggle(`恢复默认范围（${defaultRange[0]} ～ ${defaultRange[1]}）`, { defaultValue: false });
  form.submitButton("保存");
  form.show(player).then((data) => {
    if (data.canceled || !data.formValues) {
      openMonsterRewardRangeListForm(player);
      return;
    }
    if (data.formValues[2] === true) {
      delete overrides[monster];
      setting.setState("monsterKillRewardRanges", JSON.stringify(overrides));
      openMonsterRewardRangeListForm(player);
      return;
    }
    const min = Math.floor(Number(data.formValues[0]));
    const max = Math.floor(Number(data.formValues[1]));
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 0 || max < 0 || min > max) {
      openDialogForm(
        player,
        { title: "保存失败", desc: color.red("最小值和最大值必须是非负整数，且最小值不能大于最大值。") },
        () => openMonsterRewardRangeEditForm(player, monster)
      );
      return;
    }
    overrides[monster] = [min, max];
    setting.setState("monsterKillRewardRanges", JSON.stringify(overrides));
    openDialogForm(
      player,
      {
        title: "保存成功",
        desc: color.green(
          min === max ? `${monster} 将固定奖励 ${min} 金币。` : `${monster} 将随机奖励 ${min}～${max} 金币。`
        ),
      },
      () => openMonsterRewardRangeListForm(player)
    );
  });
}

// ==================== 玩家金币管理 ====================

// 玩家金币管理主菜单
function openPlayerMoneyManageForm(player: Player): void {
  const form = new ActionFormData();
  form.title("玩家金币管理");

  form.button("设置指定玩家金币", "textures/icons/profile");
  form.button("增加指定玩家金币", "textures/icons/add");
  form.button("减少指定玩家金币", "textures/icons/deny");
  form.button("重置所有玩家金币", "textures/icons/requeue");
  form.button("返回", "textures/icons/back");

  form.show(player).then((data) => {
    if (data.canceled || data.cancelationReason) return;
    switch (data.selection) {
      case 0:
        openSetPlayerMoneyForm(player, "set");
        break;
      case 1:
        openSetPlayerMoneyForm(player, "add");
        break;
      case 2:
        openSetPlayerMoneyForm(player, "remove");
        break;
      case 3:
        openResetAllPlayerMoneyForm(player);
        break;
      case 4:
        openEconomyManageForm(player);
        break;
    }
  });
}

// 设置指定玩家金币表单
type PlayerMoneyOperation = "set" | "add" | "remove";

function openSetPlayerMoneyForm(player: Player, operation: PlayerMoneyOperation = "set"): void {
  const operationLabel = operation === "set" ? "设置" : operation === "add" ? "增加" : "减少";
  const form = new ModalFormData();
  form.title(`${operationLabel}指定玩家金币`);

  // 获取所有在线玩家
  const onlinePlayers = getOnlineRealPlayers();
  const playerNames = onlinePlayers.map((p) => p.name);

  form.dropdown("选择在线玩家", playerNames.length > 0 ? playerNames : ["无在线玩家"]);
  form.textField("或输入玩家名称（支持离线玩家）", "玩家名称", { defaultValue: "" });
  form.textField(`${operationLabel}金币数量`, operation === "set" ? "非负整数" : "正整数", { defaultValue: "0" });
  form.submitButton("确认");

  form.show(player).then((data) => {
    if (data.cancelationReason) return;
    const { formValues } = data;
    if (!formValues) return;

    const selectedPlayerIndex = formValues[0] as number;
    const inputPlayerName = (formValues[1] as string)?.trim();
    const amountStr = (formValues[2] as string)?.trim();

    // 确定目标玩家名称：优先使用手动输入，否则使用选择的在线玩家
    let targetPlayerName = "";
    if (inputPlayerName && inputPlayerName !== "") {
      targetPlayerName = inputPlayerName;
    } else if (playerNames.length > 0 && selectedPlayerIndex >= 0) {
      targetPlayerName = playerNames[selectedPlayerIndex];
    }

    if (!targetPlayerName || targetPlayerName === "") {
      openDialogForm(
        player,
        {
          title: "设置失败",
          desc: color.red("请选择在线玩家或输入玩家名称！"),
        },
        () => openSetPlayerMoneyForm(player, operation)
      );
      return;
    }

    // 验证金额
    const amount = Number(amountStr);
    if (!Number.isSafeInteger(amount) || amount < 0 || (operation !== "set" && amount === 0)) {
      openDialogForm(
        player,
        {
          title: "设置失败",
          desc: color.red(operation === "set" ? "请输入大于等于 0 的整数！" : "请输入大于 0 的整数！"),
        },
        () => openSetPlayerMoneyForm(player, operation)
      );
      return;
    }

    if (amount > MONEY_SCOREBOARD_MAX) {
      openDialogForm(
        player,
        {
          title: "设置失败",
          desc: color.red(`金额过大，最大值为 ${MONEY_SCOREBOARD_MAX}！`),
        },
        () => openSetPlayerMoneyForm(player, operation)
      );
      return;
    }

    // 检查玩家是否有钱包数据（是否进过服务器）
    if (!economic.hasWallet(targetPlayerName)) {
      openDialogForm(
        player,
        {
          title: "设置失败",
          desc: color.red(
            `玩家 ${color.yellow(targetPlayerName)} 从未进入过服务器，无法设置金币！\n\n只能为进入过服务器的玩家设置金币。`
          ),
        },
        () => openSetPlayerMoneyForm(player, operation)
      );
      return;
    }

    const oldBalance = economic.getWallet(targetPlayerName).gold;
    const targetBalance =
      operation === "set" ? amount : operation === "add" ? oldBalance + amount : oldBalance - amount;
    const success =
      Number.isSafeInteger(targetBalance) &&
      targetBalance >= 0 &&
      economic.setPlayerGold(targetPlayerName, targetBalance);
    if (success) {
      const newBalance = economic.getWallet(targetPlayerName).gold;
      // 如果目标玩家在线，通知他
      const targetPlayer = getOnlineRealPlayerByName(targetPlayerName);
      if (targetPlayer) {
        targetPlayer.sendMessage(
          color.yellow(
            `管理员${operationLabel}了您的金币 ${color.gold(amount.toString())}，当前余额 ${color.gold(newBalance.toString())}`
          )
        );
      }

      openDialogForm(
        player,
        {
          title: `${operationLabel}成功`,
          desc: color.green(
            `玩家 ${color.yellow(targetPlayerName)}：${color.gold(oldBalance.toString())} → ${color.gold(newBalance.toString())}`
          ),
        },
        () => openPlayerMoneyManageForm(player)
      );
    } else {
      openDialogForm(
        player,
        {
          title: `${operationLabel}失败`,
          desc: color.red(
            operation === "remove" && oldBalance < amount
              ? `玩家余额不足，当前只有 ${oldBalance} 金币。`
              : operation === "add" && targetBalance > MONEY_SCOREBOARD_MAX
                ? `增加后余额会超过金币上限 ${MONEY_SCOREBOARD_MAX}。`
                : `${operationLabel}金币失败，请检查经济系统状态。`
          ),
        },
        () => openSetPlayerMoneyForm(player, operation)
      );
    }
  });
}

// 重置所有玩家金币表单
function openResetAllPlayerMoneyForm(player: Player): void {
  const defaultGold = Number(setting.getState("startingGold"));

  const form = new ModalFormData();
  form.title("重置所有玩家金币");

  form.textField("重置金额（默认起始金币）", `金额（整数，留空使用默认值 ${defaultGold}）`, {
    defaultValue: defaultGold.toString(),
  });
  form.toggle("§c确认重置所有玩家金币（包括离线玩家）", { defaultValue: false });
  form.submitButton("确认");

  form.show(player).then((data) => {
    if (data.cancelationReason) return;
    const { formValues } = data;
    if (!formValues) return;

    const amountStr = (formValues[0] as string)?.trim();
    const confirmed = formValues[1] as boolean;

    if (!confirmed) {
      openDialogForm(
        player,
        {
          title: "操作取消",
          desc: color.yellow("请勾选确认选项以继续重置操作！"),
        },
        () => openResetAllPlayerMoneyForm(player)
      );
      return;
    }

    // 确定重置金额
    let resetAmount = defaultGold;
    if (amountStr && amountStr !== "") {
      const parsedAmount = parseInt(amountStr);
      if (isNaN(parsedAmount) || parsedAmount < 0) {
        openDialogForm(
          player,
          {
            title: "设置失败",
            desc: color.red("请输入有效的金额（必须为大于等于0的整数）！"),
          },
          () => openResetAllPlayerMoneyForm(player)
        );
        return;
      }
      resetAmount = parsedAmount;
    }

    if (resetAmount > MONEY_SCOREBOARD_MAX) {
      openDialogForm(
        player,
        {
          title: "设置失败",
          desc: color.red(`金额过大，最大值为 ${MONEY_SCOREBOARD_MAX}！`),
        },
        () => openResetAllPlayerMoneyForm(player)
      );
      return;
    }

    // 执行重置操作
    try {
      const allWallets = economic.getAllWallets();
      let successCount = 0;
      let failCount = 0;

      allWallets.forEach((wallet) => {
        const success = economic.setPlayerGold(wallet.name, resetAmount);
        if (success) {
          successCount++;
          // 如果玩家在线，通知他
          const targetPlayer = getOnlineRealPlayerByName(wallet.name);
          if (targetPlayer) {
            targetPlayer.sendMessage(
              color.yellow(`管理员已重置所有玩家金币，您的金币已设置为 ${color.gold(resetAmount.toString())}`)
            );
          }
        } else {
          failCount++;
        }
      });

      openDialogForm(
        player,
        {
          title: "重置完成",
          desc: color.green(
            `已重置 ${color.gold(successCount.toString())} 个玩家的金币为 ${color.gold(resetAmount.toString())}！${failCount > 0 ? color.red(`\n失败: ${failCount} 个`) : ""}`
          ),
        },
        () => openPlayerMoneyManageForm(player)
      );
    } catch (error) {
      openDialogForm(
        player,
        {
          title: "重置失败",
          desc: color.red(`重置金币时发生错误: ${(error as Error).message}`),
        },
        () => openResetAllPlayerMoneyForm(player)
      );
    }
  });
}

// ==================== 物品价格管理 ====================

// 物品价格管理主界面
function openItemPriceManageForm(player: Player): void {
  const customPricesCount = Object.keys(itemPriceDb.getAllCustomPrices()).length;
  const totalItemsCount = itemPriceDb.getAllDefaultItemIds().length;

  const form = new ActionFormData()
    .title("物品出售价格管理")
    .body(
      `§a当前状态:\n§e已设置物品出售价格: ${customPricesCount} 个\n§e配置文件默认价格: ${totalItemsCount} 个\n§c注意：未设置价格的物品无法出售！\n§a请选择要进行的操作:`
    )
    .button("初始化所有物品出售价格", "textures/icons/requeue")
    .button("浏览已设置的物品出售价格", "textures/icons/marketplace_browse")
    .button("手动修改物品出售价格", "textures/icons/edit2")
    .button("搜索物品出售价格", "textures/ui/magnifyingGlass")
    .button("清空所有物品出售价格", "textures/icons/deny")
    .button("返回", "textures/icons/back");

  form.show(player).then((res) => {
    if (res.canceled) return;
    switch (res.selection) {
      case 0:
        openInitializePricesConfirmForm(player);
        break;
      case 1:
        showItemPricesWithPagination(player, 1);
        break;
      case 2:
        openModifyItemPriceForm(player);
        break;
      case 3:
        openSearchItemPriceForm(player);
        break;
      case 4:
        openClearAllPricesConfirmForm(player);
        break;
      case 5:
        openEconomyManageForm(player);
        break;
    }
  });
}

// 分页显示自定义物品出售价格列表
function showItemPricesWithPagination(player: Player, page: number = 1): void {
  const form = new ActionFormData();
  form.title("自定义物品出售价格列表");

  const customPrices = itemPriceDb.getAllCustomPrices();
  const entries = Object.entries(customPrices);

  // 分页设置
  const pageSize = 12;
  const totalPages = Math.ceil(entries.length / pageSize);
  const start = (page - 1) * pageSize;
  const end = Math.min(start + pageSize, entries.length);
  const currentPageEntries = entries.slice(start, end);

  if (entries.length === 0) {
    form.body("§e当前没有任何自定义物品出售价格\n§a所有物品都使用默认物品出售价格");
  } else {
    form.body(`第 ${page} 页 / 共 ${totalPages} 页 (共 ${entries.length} 个自定义物品出售价格)`);
  }

  // 显示当前页的物品
  currentPageEntries.forEach(([itemId, price]) => {
    // 简化显示物品ID（移除minecraft:前缀）
    const displayName = itemId.replace("minecraft:", "");
    const itemTexture = dynamicMatchIconPath(displayName);

    // 创建 ItemStack 对象以获取本地化键
    const itemStack = new ItemStack(itemId);
    const itemNameRawMessage: RawMessage = {
      rawtext: [
        {
          text: "§t",
        },
        {
          translate: itemStack.localizationKey,
        },
        {
          text: `\n${price} 金币`,
        },
      ],
    };
    form.button(itemNameRawMessage, itemTexture);
  });

  // 添加导航按钮
  if (page > 1) {
    form.button("上一页", "textures/icons/left_arrow");
  }

  if (page < totalPages) {
    form.button("下一页", "textures/icons/right_arrow");
  }

  form.button("返回", "textures/icons/back");

  form.show(player).then((res) => {
    if (res.canceled) return;

    const selection = res.selection;
    if (selection === null || selection === undefined) return;

    const itemCount = currentPageEntries.length;

    if (selection < itemCount) {
      // 选择了某个物品，打开编辑表单
      const [itemId, currentPrice] = currentPageEntries[selection];
      openEditItemPriceForm(player, itemId, currentPrice, page);
    } else if (selection === itemCount && page > 1) {
      // 上一页
      showItemPricesWithPagination(player, page - 1);
    } else if (selection === itemCount + (page > 1 ? 1 : 0) && page < totalPages) {
      // 下一页
      showItemPricesWithPagination(player, page + 1);
    } else {
      // 返回
      openItemPriceManageForm(player);
    }
  });
}

// 编辑单个物品出售价格
function openEditItemPriceForm(player: Player, itemId: string, currentPrice: number, returnPage: number): void {
  const form = new ActionFormData();
  const displayName = itemId.replace("minecraft:", "");

  // 创建 ItemStack 对象以获取本地化键
  const itemStack = new ItemStack(itemId);
  const formTitleRawMessage: RawMessage = {
    rawtext: [
      {
        text: "",
      },
      {
        text: "编辑物品出售价格 - ",
      },
      {
        translate: itemStack.localizationKey,
      },
    ],
  };

  form.title(formTitleRawMessage);

  form.body(`§a当前出售价格: §e${currentPrice} §a金币\n§a请选择操作:`);
  form.button("修改出售价格", "textures/icons/edit2");
  form.button("删除价格设置", "textures/icons/deny");
  form.button("返回", "textures/icons/back");

  form.show(player).then((res) => {
    if (res.canceled) {
      showItemPricesWithPagination(player, returnPage);
      return;
    }

    switch (res.selection) {
      case 0:
        // 修改价格
        openModifyCustomPriceForm(player, itemId, currentPrice, returnPage);
        break;
      case 1:
        // 删除价格设置
        itemPriceDb.removePrice(itemId);

        const descRawMessage: RawMessage = {
          rawtext: [
            { text: "§a已删除 " },
            { translate: itemStack.localizationKey },
            { text: ` §a的出售价格设置\n§c该物品现在无法出售（价格为0）` },
          ],
        };

        openDialogForm(
          player,
          {
            title: "删除成功",
            desc: descRawMessage,
          },
          () => showItemPricesWithPagination(player, returnPage)
        );
        break;
      case 2:
        // 返回
        showItemPricesWithPagination(player, returnPage);
        break;
    }
  });
}

// 修改物品出售价格表单
function openModifyCustomPriceForm(player: Player, itemId: string, currentPrice: number, returnPage: number): void {
  const form = new ModalFormData();

  // 创建 ItemStack 对象以获取本地化键
  const itemStack = new ItemStack(itemId);
  const formTitleRawMessage: RawMessage = {
    rawtext: [
      {
        text: "",
      },
      {
        text: "修改物品出售价格 - ",
      },
      {
        translate: itemStack.localizationKey,
      },
    ],
  };

  form.title(formTitleRawMessage);
  form.textField(`§a当前出售价格: §e${currentPrice} §a金币\n§a请输入新的出售价格:`, "输入新的价格", {
    defaultValue: currentPrice.toString(),
  });

  form.show(player).then((res) => {
    if (res.canceled) {
      openEditItemPriceForm(player, itemId, currentPrice, returnPage);
      return;
    }

    const priceStr = res.formValues?.[0] as string;
    if (!priceStr) {
      openDialogForm(
        player,
        {
          title: "设置失败",
          desc: "§c请输入有效的非负整数！",
        },
        () => openModifyCustomPriceForm(player, itemId, currentPrice, returnPage)
      );
      return;
    }

    const newPrice = parseInt(priceStr);

    if (isNaN(newPrice) || newPrice < 0) {
      openDialogForm(
        player,
        {
          title: "设置失败",
          desc: "§c请输入有效的非负整数！",
        },
        () => openModifyCustomPriceForm(player, itemId, currentPrice, returnPage)
      );
      return;
    }

    itemPriceDb.setPrice(itemId, newPrice);

    const successDescRawMessage: RawMessage = {
      rawtext: [
        { text: "§a成功设置 " },
        { translate: itemStack.localizationKey },
        { text: ` §a的出售价格为 §e${newPrice} §a金币` },
      ],
    };

    openDialogForm(
      player,
      {
        title: "设置成功",
        desc: successDescRawMessage,
      },
      () => showItemPricesWithPagination(player, returnPage)
    );
  });
}

// 搜索物品出售价格
function openSearchItemPriceForm(player: Player): void {
  const form = new ModalFormData();
  form.title("搜索物品出售价格");
  form.textField("§a物品名称或ID", "输入物品名称或ID的一部分");

  form.show(player).then((res) => {
    if (res.canceled) {
      openItemPriceManageForm(player);
      return;
    }

    const searchTerm = res.formValues?.[0] as string;
    if (!searchTerm || !searchTerm.trim()) {
      openDialogForm(
        player,
        {
          title: "搜索失败",
          desc: "§c请输入搜索关键词！",
        },
        () => openSearchItemPriceForm(player)
      );
      return;
    }

    showSearchResults(player, searchTerm.toLowerCase());
  });
}

// 显示搜索结果
function showSearchResults(player: Player, searchTerm: string): void {
  const form = new ActionFormData();
  form.title(`搜索结果 - "${searchTerm}"`);

  // 搜索所有物品（包括默认价格的物品）
  const allItemIds = itemPriceDb.getAllDefaultItemIds();
  const matchedItems = allItemIds
    .filter((itemId) => itemId.toLowerCase().includes(searchTerm))
    .map((itemId) => {
      const price = itemPriceDb.getPrice(itemId);
      const isCustom = itemPriceDb.hasCustomPrice(itemId);
      return { itemId, price, isCustom };
    });

  if (matchedItems.length === 0) {
    form.body("§c未找到匹配的物品");
    form.button("返回搜索", "textures/icons/back");

    form.show(player).then((res) => {
      if (!res.canceled) {
        openSearchItemPriceForm(player);
      }
    });
    return;
  }

  form.body(`找到 ${matchedItems.length} 个匹配的物品`);

  matchedItems.forEach(({ itemId, price }) => {
    const displayName = itemId.replace("minecraft:", "");

    // 创建 ItemStack 对象以获取本地化键
    const itemStack = new ItemStack(itemId);
    const itemNameRawMessage: RawMessage = {
      rawtext: [
        {
          text: "§t",
        },
        {
          translate: itemStack.localizationKey,
        },
        {
          text: `\n${price} 金币`,
        },
      ],
    };
    form.button(itemNameRawMessage, dynamicMatchIconPath(displayName));
  });

  form.button("返回搜索", "textures/icons/back");

  form.show(player).then((res) => {
    if (res.canceled) return;

    const selection = res.selection;
    if (selection === null || selection === undefined) return;

    if (selection < matchedItems.length) {
      // 选择了某个物品
      const { itemId, price } = matchedItems[selection];
      openEditItemPriceForm(player, itemId, price, 1);
    } else {
      // 返回搜索
      openSearchItemPriceForm(player);
    }
  });
}

// 删除所有自定义物品出售价格确认表单
// ==================== 初始化所有物品出售价格 ====================

// 初始化所有物品出售价格确认表单
function openInitializePricesConfirmForm(player: Player): void {
  const totalItemsCount = itemPriceDb.getAllDefaultItemIds().length;
  const currentPricesCount = Object.keys(itemPriceDb.getAllCustomPrices()).length;
  const uninitializedCount = totalItemsCount - currentPricesCount;

  const form = new ActionFormData();
  form.title("初始化所有物品出售价格确认");

  let bodyText = `§a说明：此操作将使用配置文件中的价格初始化未设置价格的物品。\n`;

  if (currentPricesCount > 0) {
    bodyText += `§a将初始化 ${uninitializedCount} 个未设置价格的物品。\n`;
    bodyText += `§e已设置价格的 ${currentPricesCount} 个物品将被保留（不会覆盖）。`;
  } else {
    bodyText += `§a共有 ${totalItemsCount} 个物品将被设置价格。\n`;
    bodyText += `§e当前所有物品均未设置价格（默认为0，不可出售）。`;
  }

  bodyText += `\n§e是否确认继续？`;

  form.body(bodyText);
  form.button("确认初始化", "textures/icons/accept");
  form.button("取消", "textures/icons/back");

  form.show(player).then((res) => {
    if (res.canceled || res.selection === 1) {
      openItemPriceManageForm(player);
      return;
    }

    if (res.selection === 0) {
      initializeAllPrices(player);
    }
  });
}

// 执行初始化所有物品出售价格
function initializeAllPrices(player: Player): void {
  const result = itemPriceDb.initializeAllPrices();

  let desc = `§a已成功初始化物品出售价格！\n§a新初始化了 ${result.initialized} 个物品价格。`;

  if (result.skipped > 0) {
    desc += `\n§e保留了 ${result.skipped} 个已手动设置的物品价格。`;
  }

  desc += `\n§a玩家现在可以出售这些物品了。`;

  openDialogForm(
    player,
    {
      title: "初始化成功",
      desc: desc,
    },
    () => openItemPriceManageForm(player)
  );
}

// ==================== 清空所有物品出售价格 ====================

// 清空所有物品出售价格确认表单
function openClearAllPricesConfirmForm(player: Player): void {
  const customPricesCount = Object.keys(itemPriceDb.getAllCustomPrices()).length;

  const form = new ActionFormData();
  form.title("清空所有物品出售价格确认");

  if (customPricesCount === 0) {
    form.body(`§e当前没有任何物品设置了价格。\n§a所有物品的价格都是默认值0（不可出售）。`);
    form.button("返回", "textures/icons/back");

    form.show(player).then(() => {
      openItemPriceManageForm(player);
    });
    return;
  }

  form.body(
    `§c警告：此操作将清空所有已设置的物品价格！\n§c当前有 ${customPricesCount} 个物品价格将被清空！\n§c清空后所有物品价格将恢复为0（不可出售）！\n§e是否确认继续？`
  );

  form.button("确认清空", "textures/icons/deny");
  form.button("取消", "textures/icons/back");

  form.show(player).then((res) => {
    if (res.canceled || res.selection === 1) {
      openItemPriceManageForm(player);
      return;
    }

    if (res.selection === 0) {
      clearAllPrices(player);
    }
  });
}

// 执行清空所有物品出售价格
function clearAllPrices(player: Player): void {
  const count = itemPriceDb.clearAllPrices();

  openDialogForm(
    player,
    {
      title: "清空成功",
      desc: `§a已成功清空所有物品出售价格！\n§a共清空了 ${count} 个物品价格。\n§c所有物品现在都无法出售。`,
    },
    () => openItemPriceManageForm(player)
  );
}

// ==================== 旧版重置功能（已废弃，保持兼容性）====================

function openResetPricesConfirmForm(player: Player): void {
  const customPricesCount = Object.keys(itemPriceDb.getAllCustomPrices()).length;

  const form = new ActionFormData();
  form.title("删除所有自定义物品出售价格确认");
  form.body(
    `§c警告：此操作将删除所有自定义物品出售价格！\n§c当前有 ${customPricesCount} 个自定义物品出售价格将被删除！\n§c删除后所有物品将恢复使用默认物品出售价格！\n§e是否确认继续？`
  );

  form.button("确认删除", "textures/icons/deny");
  form.button("取消", "textures/icons/back");

  form.show(player).then((res) => {
    if (res.canceled || res.selection === 1) {
      openItemPriceManageForm(player);
      return;
    }

    if (res.selection === 0) {
      resetAllPricesToDefault(player);
    }
  });
}

// 删除所有自定义物品出售价格
function resetAllPricesToDefault(player: Player): void {
  // 使用专门的重置方法
  itemPriceDb.resetToDefaultPrices();

  openDialogForm(
    player,
    {
      title: "删除成功",
      desc: "§a已成功删除所有自定义物品出售价格！\n§a所有物品现在都使用默认物品出售价格。",
    },
    () => openItemPriceManageForm(player)
  );
}

// 修改物品出售价格表单 - 显示背包物品列表
function openModifyItemPriceForm(player: Player): void {
  const { ChestFormData, ChestUIUtility } = require("../../components/chest-ui");
  const { getChestItemDurabilityBarValue } = require("../../components/chest-ui");
  const { hasAnyEnchantment } = ChestUIUtility;

  const inventory = player.getComponent("inventory");
  if (!inventory) {
    openDialogForm(player, { title: "错误", desc: "无法获取玩家背包" }, () => openItemPriceManageForm(player));
    return;
  }

  const chestForm = new ChestFormData("shop");
  chestForm.title("选择要设置价格的物品");

  const container = inventory.container;
  let hasItems = false;

  for (let i = 0; i < container.size; i++) {
    const item = container.getItem(i);
    if (item && item.typeId !== "yuehua:sm" && item.typeId !== "yuehua:log_inspector") {
      hasItems = true;
      const currentPrice = itemPriceDb.getPrice(item.typeId);

      const lores: string[] = [];

      if (currentPrice > 0) {
        lores.push(`${colorCodes.gold}出售价格: ${colorCodes.yellow}${currentPrice} 金币`);
      } else {
        lores.push(`${colorCodes.red}未设置出售价格`);
      }

      chestForm.button(
        i,
        {
          rawtext: [
            {
              text: "§e",
            },
            {
              translate: item.localizationKey,
            },
          ],
        },
        lores,
        item.typeId,
        item.amount,
        getChestItemDurabilityBarValue(item),
        hasAnyEnchantment(item)
      );
    }
  }

  if (!hasItems) {
    openDialogForm(player, { title: "背包为空", desc: "您的背包中没有物品" }, () => openItemPriceManageForm(player));
    return;
  }

  chestForm.button(49, "返回", ["返回上一级"], "textures/icons/back");

  chestForm.show(player).then((data: any) => {
    if (data.canceled) return;

    const selection = data.selection;
    if (selection === undefined) return;

    if (selection === 49) {
      openItemPriceManageForm(player);
      return;
    }

    const selectedItem = container.getItem(selection);
    if (!selectedItem) {
      openDialogForm(player, { title: "错误", desc: "无法获取物品信息" }, () => openModifyItemPriceForm(player));
      return;
    }

    // 打开价格设置表单
    openSetItemPriceForm(player, selectedItem);
  });
}

// 设置物品出售价格表单
function openSetItemPriceForm(player: Player, item: ItemStack): void {
  const itemId = item.typeId;
  const currentPrice = itemPriceDb.getPrice(itemId);
  const hasPrice = currentPrice > 0;

  const form = new ModalFormData();

  // 使用物品本地化名称作为标题
  const titleRawMessage: RawMessage = {
    rawtext: [{ text: "设置物品出售价格 - " }, { translate: item.localizationKey }],
  };
  form.title(titleRawMessage);

  // 构建表单内容
  let bodyText = `§a物品ID: §e${itemId}\n`;

  if (hasPrice) {
    bodyText += `§a当前出售价格: §e${currentPrice} §a金币\n\n`;
    bodyText += `§e请输入新的价格（留空则删除价格设置）:`;
  } else {
    bodyText += `§c当前未设置价格（不可出售）\n\n`;
    bodyText += `§e请输入新的价格:`;
  }

  form.textField(bodyText, "输入价格", {
    defaultValue: hasPrice ? currentPrice.toString() : "",
  });

  form.show(player).then((res) => {
    if (res.canceled) {
      openModifyItemPriceForm(player);
      return;
    }

    const formValues = res.formValues;
    if (!formValues || formValues.length < 1) return;

    const priceStr = formValues[0] as string;

    // 如果留空，删除价格设置
    if (!priceStr || priceStr.trim() === "") {
      if (hasPrice) {
        itemPriceDb.removePrice(itemId);

        const descRawMessage: RawMessage = {
          rawtext: [
            { text: "§a已删除 " },
            { translate: item.localizationKey },
            { text: ` §a的出售价格\n§c该物品现在无法出售（价格为0）` },
          ],
        };

        openDialogForm(
          player,
          {
            title: "删除成功",
            desc: descRawMessage,
          },
          () => openItemPriceManageForm(player)
        );
      } else {
        openDialogForm(
          player,
          {
            title: "提示",
            desc: "§e该物品没有设置价格，无需删除",
          },
          () => openModifyItemPriceForm(player)
        );
      }
      return;
    }

    // 验证价格
    const price = parseInt(priceStr);
    if (isNaN(price) || price < 0) {
      openDialogForm(
        player,
        {
          title: "错误",
          desc: "§c请输入有效的非负整数价格",
        },
        () => openSetItemPriceForm(player, item)
      );
      return;
    }

    // 设置价格
    itemPriceDb.setPrice(itemId, price);

    const successDescRawMessage: RawMessage = {
      rawtext: [
        { text: "§a已将 " },
        { translate: item.localizationKey },
        { text: ` §a的出售价格设置为 §e${price} §a金币` },
      ],
    };

    openDialogForm(
      player,
      {
        title: "设置成功",
        desc: successDescRawMessage,
      },
      () => openItemPriceManageForm(player)
    );
  });
}
