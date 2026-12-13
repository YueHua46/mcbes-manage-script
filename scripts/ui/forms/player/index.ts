/**
 * 玩家系统表单
 * 完整迁移自 Modules/Player/Forms.ts (497行)
 */

import { Player, system } from "@minecraft/server";
import { CreeperModalFormData as ModalFormData } from "../../creeper-modal-form";
import { FormCancelationReason } from "@minecraft/server-ui";
import { CreeperActionFormData as ActionFormData } from "../../creeper-action-form";
import { openServerMenuForm } from "../server";
import { useAllPlayers } from "../../../shared/hooks/use-player";
import { color } from "../../../shared/utils/color";
import PlayerSetting, { EFunNames, formatColorCodeLabel } from "../../../features/player/services/player-settings";
import nameDisplay from "../../../features/player/services/name-display";
import { openDialogForm } from "../../../ui/components/dialog";
import { openPlayerChatColorPickerForm } from "../../components/chat-color-picker";
import { formatPlayerChatLine } from "../../../events/handlers/chat";
import { namePrefixMap } from "../../../assets/glyph-map";
import setting from "../../../features/system/services/setting";
import { isAdmin } from "../../../shared/utils/common";
import { teleportPlayer as doTpaTeleport, notifyReject } from "../../../features/player/services/tpa-logic";
import * as tpaRequest from "../../../features/player/services/tpa-request";
import { openFakePlayerMenu } from "./fake-player";
import { getOnlineRealPlayerByName } from "../../../shared/utils/online-players";
import {
  getPlayerOneClickPreference,
  isOneClickServerEnabled,
  ONE_CLICK_FEATURES,
  setPlayerOneClickPreference,
} from "../../../features/one-click/one-click-preferences";

// ==================== TPA传送系统 ====================

function createRequestTpaForm(
  title: string,
  requestPlayer: Player,
  targetPlayer: Player,
  type: "to" | "come"
): ActionFormData {
  const form = new ActionFormData();
  form.title(title);
  form.body({
    rawtext: [
      {
        text:
          type === "to"
            ? `${color.green("玩家")} ${color.yellow(requestPlayer.name)} ${color.green("请求传送到你的旁边\n")}`
            : `${color.green("玩家")} ${color.yellow(requestPlayer.name)} ${color.green("请求你传送到他的旁边\n")}`,
      },
      {
        text: `${color.green("是否接受?")}`,
      },
    ],
  });
  form.button("接受", "textures/ui/realms_green_check");
  form.button("拒绝", "textures/ui/realms_red_x");
  return form;
}

function waitTpaFormRetry(): Promise<void> {
  return new Promise((resolve) => system.runTimeout(resolve, 5));
}

export async function openRequestTpaForm(
  requestPlayerName: string,
  targetPlayerName: string,
  type: "to" | "come",
  requestId: number
): Promise<void> {
  const title = `${"玩家传送请求"}`;
  while (tpaRequest.isPendingRequest(targetPlayerName, requestId)) {
    const requestPlayer = getOnlineRealPlayerByName(requestPlayerName);
    const targetPlayer = getOnlineRealPlayerByName(targetPlayerName);
    if (!requestPlayer || !targetPlayer) {
      if (tpaRequest.cancelPendingRequest(targetPlayerName, requestId)) {
        if (requestPlayer) {
          requestPlayer.sendMessage(color.red("目标玩家已离线，传送请求已取消。"));
        } else if (targetPlayer) {
          targetPlayer.sendMessage(color.gray("请求方已离线，传送请求已取消。"));
        }
      }
      return;
    }

    const form = createRequestTpaForm(title, requestPlayer, targetPlayer, type);
    try {
      const data = await form.show(targetPlayer);
      if (data.cancelationReason === FormCancelationReason.UserBusy) {
        await waitTpaFormRetry();
        continue;
      }

      const pending = tpaRequest.takePendingRequest(targetPlayerName, requestId);
      if (!pending) return;

      const currentRequestPlayer = getOnlineRealPlayerByName(pending.requestPlayerName);
      const currentTargetPlayer = getOnlineRealPlayerByName(targetPlayerName);
      if (!currentRequestPlayer) {
        currentTargetPlayer?.sendMessage(color.gray("请求方已离线，传送请求已取消。"));
        return;
      }
      if (!currentTargetPlayer) {
        currentRequestPlayer.sendMessage(color.red("目标玩家已离线，传送请求已取消。"));
        return;
      }

      if (!data.canceled && data.selection === 0) {
        doTpaTeleport(currentRequestPlayer, currentTargetPlayer, pending.type);
      } else {
        notifyReject(currentRequestPlayer, currentTargetPlayer);
      }
      return;
    } catch {
      // 客户端切换界面时 show 偶尔会抛错；请求仍有效就稍后继续尝试。
      await waitTpaFormRetry();
    }
  }
}

function createPlayerTpaForm(allPlayer: Player[]): ModalFormData {
  const form = new ModalFormData();
  form.title(`${"玩家传送"}`);
  form.dropdown(
    "选择玩家",
    allPlayer.map((player) => ` ${player.name}`)
  );
  form.dropdown("选择传送方式", ["传送到玩家", "请求玩家传送到你"]);
  form.submitButton("确认");
  return form;
}

export function openPlayerTpaForm(player: Player): void {
  const allPlayer = useAllPlayers();
  const form = createPlayerTpaForm(allPlayer);

  form.show(player).then((data) => {
    const { formValues } = data;
    if (formValues) {
      const targetPlayer = allPlayer[Number(formValues[0])];
      if (!targetPlayer) {
        return player.sendMessage(color.red("目标玩家不存在或已离线，请重新打开传送菜单"));
      }
      if (player.name === targetPlayer.name) {
        return player.sendMessage("§c不能传送到自己");
      }
      const type = Number(formValues[1]) === 0 ? "to" : "come";

      const latestTarget = getOnlineRealPlayerByName(targetPlayer.name);
      if (!latestTarget) {
        return player.sendMessage(color.red("目标玩家已离线，传送请求未发送。"));
      }

      const pending = tpaRequest.addPendingRequest(latestTarget, player, type);
      if (!pending.ok) {
        return player.sendMessage(color.yellow("对方已有一条待处理的传送请求，请稍后再试。"));
      }

      const typeDesc = type === "to" ? "请求传送到你旁边" : "请求你传送到他旁边";
      latestTarget.sendMessage(
        `${color.yellow("【TPA】")} ${color.yellow(player.name)} ${color.green(typeDesc)}。` +
          `${color.gray(` 可输入 tpaccept 接受或 tpreject 拒绝，${tpaRequest.TPA_TIMEOUT_SECONDS}秒内有效。`)}`
      );

      if (PlayerSetting.getTPADoNotDisturb(latestTarget)) {
        player.sendMessage(color.green("对方开启了勿扰模式，已通过聊天提示对方，请等待回复。"));
        return;
      }

      player.sendMessage(color.green("已发送传送请求，请等待对方处理。"));
      void openRequestTpaForm(player.name, latestTarget.name, type, pending.requestId);
    } else {
      player.sendMessage(color.red("传送请求失败"));
    }
  });
}

// ==================== 玩家操作主菜单 ====================

function createPlayerActionForm(): ActionFormData {
  const form = new ActionFormData();
  form.title("玩家操作");
  form.button("TPA玩家传送", "textures/icons/social");
  form.button("TPA设置", "textures/icons/tpa_settings");
  form.button("假人管理", "textures/icons/fake_player_manage");
  form.button("聊天栏配置", "textures/icons/chat_bubble_white");
  form.button("名字显示设置", "textures/icons/profile");
  form.button("状态栏显示设置", "textures/icons/status_bar_settings");
  form.button("一键连锁设置", "textures/icons/pickaxe");
  form.button("返回", "textures/icons/back");
  return form;
}

export function openPlayerActionForm(player: Player): void {
  const form = createPlayerActionForm();

  form.show(player).then((data) => {
    if (data.cancelationReason || data.canceled) return;
    switch (data.selection) {
      case 0:
        openPlayerTpaForm(player);
        break;
      case 1:
        openTpaSettingsForm(player);
        break;
      case 2:
        openFakePlayerMenu(player, () => openPlayerActionForm(player));
        break;
      case 3:
        openChatForm(player);
        break;
      case 4:
        openPlayerDisplaySettingsForm(player);
        break;
      case 5:
        openPlayerHudSettingsForm(player);
        break;
      case 6:
        openPlayerOneClickSettingsForm(player);
        break;
      case 7:
        openServerMenuForm(player);
        break;
    }
  });
}

/** TPA 设置（勿扰模式等） */
export function openTpaSettingsForm(player: Player): void {
  const form = new ModalFormData();
  form.title("TPA设置");
  const dnd = PlayerSetting.getTPADoNotDisturb(player);
  form.toggle("TPA勿扰模式", {
    defaultValue: dnd,
    tooltip:
      "§a开启后，他人发来的传送请求不会弹窗，改为聊天提示；你可通过输入 /tpaccept 或 /tpreject 在限定时间内处理。",
  });
  form.submitButton("确认");

  form.show(player).then((data) => {
    if (data.cancelationReason || data.canceled) return;
    const formValues = data.formValues;
    if (formValues) {
      const enabled = formValues[0] as boolean;
      PlayerSetting.turnPlayerFunction(EFunNames.TPADoNotDisturb, player, enabled);
      player.sendMessage(enabled ? "§a已开启 §bTPA勿扰模式§a，传送请求将通过聊天提示。" : "§a已关闭 §bTPA勿扰模式§a。");
    }
    openPlayerActionForm(player);
  });
}

/** 玩家个人右上角状态栏开关。 */
function openPlayerHudSettingsForm(player: Player): void {
  const form = new ModalFormData();
  form.title("状态栏显示设置");
  const economyEnabled = setting.getState("economy") === true;
  form.toggle(economyEnabled ? "显示金币、TPS 和在线人数" : "显示 TPS 和在线人数", {
    defaultValue: PlayerSetting.getPlayerHudEnabled(player),
    tooltip: economyEnabled
      ? "经济系统开启时状态栏会包含金币。关闭后只会隐藏你自己的右上角状态栏，不影响其他玩家。"
      : "经济系统当前已关闭，因此不显示金币。关闭此项只会隐藏你自己的右上角状态栏。",
  });
  form.submitButton("保存");
  form.show(player).then((data) => {
    if (data.cancelationReason || data.canceled || !data.formValues) {
      openPlayerActionForm(player);
      return;
    }
    const enabled = data.formValues[0] as boolean;
    PlayerSetting.setPlayerHudEnabled(player, enabled);
    player.sendMessage(enabled ? "§a已开启右上角玩家状态栏。" : "§e已关闭右上角玩家状态栏。");
    openPlayerActionForm(player);
  });
}

/** 玩家个人一键连锁设置：服主全局关闭的项优先级更高，个人开启也不会生效。 */
export function openPlayerOneClickSettingsForm(player: Player): void {
  const form = new ModalFormData();
  form.title("一键连锁设置");

  const serverStates = ONE_CLICK_FEATURES.map((feature) => isOneClickServerEnabled(feature.key));

  ONE_CLICK_FEATURES.forEach((feature, index) => {
    const serverEnabled = serverStates[index];
    if (serverEnabled) {
      form.toggle(feature.label, {
        defaultValue: getPlayerOneClickPreference(player, feature.key),
        tooltip: `${feature.usageHint}。此开关仅对你自己生效，可随时关闭防止误触。`,
      });
    } else {
      form.toggle(`${feature.label} §c(服主已全局禁用)`, {
        defaultValue: false,
        tooltip: "服主已在系统设置中全局关闭该功能，即使个人开启也不会生效。",
      });
    }
  });

  form.submitButton("保存设置");

  form.show(player).then((data) => {
    if (data.cancelationReason || data.canceled || !data.formValues) {
      openPlayerActionForm(player);
      return;
    }

    const blockedEnabledNames: string[] = [];
    const summaryParts: string[] = [];

    ONE_CLICK_FEATURES.forEach((feature, index) => {
      const wanted = Boolean(data.formValues?.[index]);
      const serverEnabled = serverStates[index];

      if (!serverEnabled) {
        if (wanted) {
          blockedEnabledNames.push(feature.label);
        }
        summaryParts.push(`${feature.label}:§8服主禁用`);
        return;
      }

      setPlayerOneClickPreference(player, feature.key, wanted);
      summaryParts.push(`${feature.label}:${wanted ? "§a开" : "§c关"}`);
    });

    player.sendMessage(`§a一键连锁设置已保存 §7(${summaryParts.join("§7 / ")}§7)`);
    if (blockedEnabledNames.length > 0) {
      player.sendMessage(`§e提示：${blockedEnabledNames.join("、")} 当前已被服主全局关闭，个人开启暂不生效。`);
    }
    openPlayerActionForm(player);
  });
}

// ==================== 聊天栏配置 ====================

export function openChatForm(player: Player): void {
  const form = new ActionFormData();
  form.title("聊天栏");

  const buttons = [
    {
      text: "聊天黑名单配置",
      icon: "textures/icons/chatSpam",
      action: () => openChatBlackForm(player),
    },
    {
      text: "静音聊天栏配置",
      icon: "textures/icons/chatCooldown",
      action: () => openMuteChatForm(player),
    },
  ];

  buttons.forEach((button) => {
    form.button(button.text, button.icon);
  });
  form.button("返回", "textures/icons/back");

  form.show(player).then((data) => {
    if (data.cancelationReason || data.canceled) return;
    switch (data.selection) {
      case buttons.length:
        openPlayerActionForm(player);
        break;
      default:
        if (typeof data.selection !== "number") return;
        buttons[data.selection].action();
        break;
    }
  });
}

export function openDeleteChatBlackListForm(player: Player): void {
  const form = new ActionFormData();
  form.title("聊天黑名单列表");
  const blackList = player.getDynamicProperty("ChatBlackList") as string | undefined;
  const _blackList = JSON.parse(blackList ?? "[]") as string[];

  _blackList.forEach((name) => {
    form.button(name, "textures/ui/Friend2");
  });
  form.button("返回", "textures/icons/back");

  form.show(player).then((data) => {
    if (data.cancelationReason || data.canceled) return;
    if (typeof data.selection !== "number") return;

    switch (data.selection) {
      case _blackList.length:
        openChatBlackForm(player);
        break;
      default:
        const targetPlayer = _blackList[data.selection];
        const index = _blackList.indexOf(targetPlayer);
        _blackList.splice(index, 1);
        player.setDynamicProperty("ChatBlackList", JSON.stringify(_blackList));
        openDialogForm(player, {
          title: "删除成功",
          desc: `§a已成功将 §b${targetPlayer} §a从聊天黑名单中移除！`,
        });
        break;
    }
  });
}

export function openAddChatBlackListForm(player: Player): void {
  const form = new ModalFormData();
  form.title("添加聊天黑名单");
  const allPlayers = useAllPlayers();

  form.dropdown(
    "选择对应玩家",
    allPlayers.map((p) => p.name)
  );
  form.submitButton("确认");

  form.show(player).then((data) => {
    if (data.cancelationReason || data.canceled) return;
    const { formValues } = data;
    if (formValues) {
      const blackList = player.getDynamicProperty("ChatBlackList") as string | undefined;
      const targetPlayer = allPlayers[formValues[0] as number].name;

      if (blackList && blackList.length) {
        const _blackList = JSON.parse(blackList);
        _blackList.push(targetPlayer);
        player.setDynamicProperty("ChatBlackList", JSON.stringify(_blackList));
      } else {
        player.setDynamicProperty("ChatBlackList", JSON.stringify([targetPlayer]));
      }
      openDialogForm(player, {
        title: "添加成功",
        desc: `§a已成功将 §b${targetPlayer} §a添加到聊天黑名单中！`,
      });
    }
  });
}

export function openChatBlackForm(player: Player): void {
  const form = new ActionFormData();
  form.title("聊天拉黑配置");

  const buttons = [
    {
      text: "添加聊天黑名单",
      icon: "textures/icons/add",
      action: () => openAddChatBlackListForm(player),
    },
    {
      text: "删除聊天黑名单",
      icon: "textures/icons/deny",
      action: () => openDeleteChatBlackListForm(player),
    },
  ];

  buttons.forEach((button) => {
    form.button(button.text, button.icon);
  });
  form.button("返回", "textures/icons/back");

  form.show(player).then((data) => {
    if (data.cancelationReason || data.canceled) return;
    switch (data.selection) {
      case buttons.length:
        openChatForm(player);
        break;
      default:
        if (typeof data.selection !== "number") return;
        buttons[data.selection].action();
        break;
    }
  });
}

export function openMuteChatForm(player: Player): void {
  const form = new ModalFormData();
  form.title("聊天栏");

  const isOpenChat = player.getDynamicProperty("Chat") as string | undefined;
  if (isOpenChat === undefined) {
    player.setDynamicProperty("Chat", true);
  }
  const _isOpenChat = JSON.parse(player.getDynamicProperty("Chat") as string) as boolean;

  form.toggle("是否开启聊天栏", {
    defaultValue: _isOpenChat,
    tooltip: `§a当前状态: ${_isOpenChat ? "§a开启" : "§c关闭"}`,
  });
  form.submitButton("确认");

  form.show(player).then((data) => {
    if (data.cancelationReason || data.canceled) return;
    const { formValues } = data;
    if (formValues) {
      PlayerSetting.turnPlayerFunction(EFunNames.Chat, player, formValues[0] as boolean);
      player.sendMessage(`§b已${formValues[0] ? " §a开启 " : " §c关闭 "}§b聊天栏`);
    }
  });
}

// ==================== 玩家名字显示设置 ====================

export function openPlayerDisplaySettingsForm(player: Player): void {
  // 检查是否允许玩家编辑名字显示设置（管理员始终可以访问）
  const allowPlayerDisplaySettings = setting.getState("allowPlayerDisplaySettings") as boolean;
  if (!allowPlayerDisplaySettings && !isAdmin(player)) {
    openDialogForm(
      player,
      {
        title: "功能已禁用",
        desc: "§c管理员已禁用玩家编辑名字显示设置功能！",
      },
      () => {
        openPlayerActionForm(player);
      }
    );
    return;
  }

  const form = new ActionFormData();
  form.title("名字显示设置");

  const currentSettings = PlayerSetting.getPlayerDisplaySettings(player);
  const serverNameColor = String(setting.getState("playerNameColor") ?? "§f");
  const serverChatColor = String(setting.getState("playerChatColor") ?? "§f");
  const nameColorText = currentSettings.customNameColor
    ? formatColorCodeLabel(currentSettings.customNameColor)
    : `§7跟随服务器默认(${formatColorCodeLabel(serverNameColor)}§7)§r`;
  const chatColorText = currentSettings.chatColor
    ? formatColorCodeLabel(currentSettings.chatColor)
    : `§7跟随服务器默认(${formatColorCodeLabel(serverChatColor)}§7)§r`;
  const alias = currentSettings.alias || "无";
  const chatPreview = formatPlayerChatLine(player, "你好，这是一条预览消息！");

  form.body({
    rawtext: [
      { text: `§a当前设置:\n` },
      { text: `§a名字颜色: ${nameColorText}\n` },
      { text: `§a聊天颜色: ${chatColorText}\n` },
      { text: `§a别名: §f${alias}\n` },
      { text: `§a头顶预览: ${PlayerSetting.getPlayerDisplayName(player)}§r\n` },
      { text: `§a聊天预览:\n${chatPreview}§r\n` },
    ],
  });

  form.button("设置名字与聊天颜色", "textures/icons/name_color");
  form.button("设置别名", "textures/icons/edit2");
  form.button("重置设置", "textures/icons/leave_queue");
  form.button("返回", "textures/icons/back");

  form.show(player).then((data) => {
    if (data.cancelationReason || data.canceled) return;
    switch (data.selection) {
      case 0:
        openNameColorSettingsForm(player);
        break;
      case 1:
        openAliasSettingsForm(player);
        break;
      case 2:
        PlayerSetting.resetPlayerDisplaySettings(player);
        nameDisplay.forceUpdatePlayerNameDisplay(player);
        openDialogForm(player, {
          title: "设置重置",
          desc: "§a名字显示设置已重置为默认值！",
        });
        break;
      case 3:
        openPlayerActionForm(player);
        break;
    }
  });
}

export function openNameColorSettingsForm(player: Player): void {
  openPlayerChatColorPickerForm(player, () => openPlayerDisplaySettingsForm(player));
}

export function openAliasSettingsForm(player: Player): void {
  const form = new ModalFormData();
  form.title("设置别名");

  const currentAlias = PlayerSetting.getPlayerAlias(player);
  form.textField("别名", "请输入别名(最多20个字符)", {
    defaultValue: currentAlias,
  });
  form.submitButton("确认");

  form.show(player).then((data) => {
    if (data.cancelationReason || data.canceled) return;

    const { formValues } = data;
    if (formValues) {
      const alias = formValues[0] as string;

      if (alias.length > 20) {
        openDialogForm(player, {
          title: "设置失败",
          desc: "§c别名长度不能超过20个字符！",
        });
        return;
      }

      const success = PlayerSetting.setPlayerAlias(player, alias);
      if (success) {
        const finalAlias = PlayerSetting.getPlayerAlias(player);
        nameDisplay.forceUpdatePlayerNameDisplay(player);
        openDialogForm(player, {
          title: "设置成功",
          desc: finalAlias ? `§a别名已设置为: §f${finalAlias}` : "§a别名已清空！",
        });
      } else {
        openDialogForm(player, {
          title: "设置失败",
          desc: "§c设置别名失败，请检查输入内容！",
        });
      }
    }
  });
}
