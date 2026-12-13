/**
 * 聊天与名字配色选择器（支持 DDUI 下拉实时预览 + 聊天栏试看，不支持 DDUI 时自动回退到下拉 ModalFormData）。
 * 同时服务于：
 * 1. 系统通用设置中的全服默认「玩家名称颜色 / 聊天颜色」；
 * 2. 玩家个人「名字显示设置」中的个人名字与聊天配色。
 */

import { Player } from "@minecraft/server";
import type { DropdownItemData } from "@minecraft/server-ui";
import { CreeperModalFormData as ModalFormData } from "../creeper-modal-form";
import { openDialogForm } from "./dialog";
import { getDduiCapabilities, safeCloseDduiForm } from "../../features/platform/sapi-capabilities";
import setting from "../../features/system/services/setting";
import PlayerSetting, {
  CHAT_COLOR_PALETTE,
  extractEffectiveColorCode,
  formatColorCodeLabel,
  getPlainColorName,
} from "../../features/player/services/player-settings";
import nameDisplay from "../../features/player/services/name-display";
import { formatPlayerChatLine } from "../../events/handlers/chat";

const DEFAULT_SAMPLE_MESSAGE = "你好，这是一条聊天配色测试消息！";

export interface ColorDropdownChoice {
  code: string;
  label: string;
}

/**
 * 构建颜色下拉列表与默认选中索引。
 * - includeInheritOption = true（玩家个人模式）：第 0 项为「跟随服务器默认」；
 * - 若当前保存了不在内置色板里的自定义格式代码，会保留在列表首项，避免打开表单时意外覆盖。
 */
export function buildColorDropdownChoices(
  currentCode: string | undefined,
  options: { includeInheritOption?: boolean; serverFallbackCode?: string } = {}
): { choices: ColorDropdownChoice[]; defaultIndex: number } {
  const choices: ColorDropdownChoice[] = [];
  const effectiveCurrent = extractEffectiveColorCode(currentCode);
  const normalizedCurrent = effectiveCurrent ?? (currentCode ?? "").trim();

  if (options.includeInheritOption) {
    const serverName = getPlainColorName(options.serverFallbackCode ?? "§f", "白色");
    choices.push({
      code: "",
      label: `跟随服务器默认（当前: ${serverName}）`,
    });
  }

  for (const entry of CHAT_COLOR_PALETTE) {
    choices.push({
      code: entry.code,
      label: entry.name,
    });
  }

  if (normalizedCurrent) {
    const existingIdx = choices.findIndex((item) => item.code === normalizedCurrent);
    if (existingIdx >= 0) {
      return { choices, defaultIndex: existingIdx };
    }
    const insertIdx = options.includeInheritOption ? 1 : 0;
    choices.splice(insertIdx, 0, {
      code: normalizedCurrent,
      label: `保留当前值（${getPlainColorName(normalizedCurrent, "自定义")}）`,
    });
    return { choices, defaultIndex: insertIdx };
  }

  return { choices, defaultIndex: 0 };
}

interface ColorPickerConfig {
  mode: "server" | "player";
  title: string;
  nameLabel: string;
  chatLabel: string;
  initialNameCode: string | undefined;
  initialChatCode: string | undefined;
  serverNameFallback: string;
  serverChatFallback: string;
  onSave: (nameCode: string, chatCode: string, previewLine: string) => void;
  onBack?: () => void;
}

function buildPreviewBlock(
  player: Player,
  config: ColorPickerConfig,
  selectedNameCode: string,
  selectedChatCode: string,
  sampleText: string
): { previewBlock: string; chatLine: string } {
  const effectiveNameColor = selectedNameCode || config.serverNameFallback;
  const effectiveChatColor = selectedChatCode || config.serverChatFallback;
  const trimmedSample = sampleText.trim() || DEFAULT_SAMPLE_MESSAGE;

  const chatLine = formatPlayerChatLine(player, trimmedSample, {
    nameColor: effectiveNameColor,
    chatColor: effectiveChatColor,
  });

  const nameDesc = selectedNameCode
    ? formatColorCodeLabel(selectedNameCode)
    : `§7跟随默认(${formatColorCodeLabel(config.serverNameFallback)}§7)§r`;
  const chatDesc = selectedChatCode
    ? formatColorCodeLabel(selectedChatCode)
    : `§7跟随默认(${formatColorCodeLabel(config.serverChatFallback)}§7)§r`;

  const lines = [`§7聊天效果：`, `${chatLine}§r`];

  if (config.mode === "player") {
    const alias = PlayerSetting.getPlayerAlias(player);
    const headNameColor = selectedNameCode || "§f";
    const headName = alias ? `${headNameColor}[${alias}] ${player.name}§r` : `${headNameColor}${player.name}§r`;
    lines.push(`§7头顶显示：${headName}`);
  }

  lines.push(`§7当前配色：名称 ${nameDesc} §7| 发言 ${chatDesc}`);
  if (config.mode === "server") {
    const personalName = PlayerSetting.getPlayerCustomNameColor(player);
    const personalChat = PlayerSetting.getPlayerChatColor(player);
    if (personalName || personalChat) {
      lines.push(`§e注：你个人当前设置了自定义配色，会优先覆盖全服默认；可在「名字显示设置」改回跟随默认。`);
    }
  }
  return { previewBlock: lines.join("\n"), chatLine };
}

async function openColorPickerInternal(player: Player, config: ColorPickerConfig): Promise<void> {
  const includeInheritOption = config.mode === "player";
  const nameModel = buildColorDropdownChoices(config.initialNameCode, {
    includeInheritOption,
    serverFallbackCode: config.serverNameFallback,
  });
  const chatModel = buildColorDropdownChoices(config.initialChatCode, {
    includeInheritOption,
    serverFallbackCode: config.serverChatFallback,
  });

  const ddui = await getDduiCapabilities();
  if (!ddui) {
    openLegacyModalColorPicker(player, config, nameModel, chatModel);
    return;
  }

  const nameIdxObs = ddui.createNumber(nameModel.defaultIndex, true);
  const chatIdxObs = ddui.createNumber(chatModel.defaultIndex, true);
  const sampleObs = ddui.createString(DEFAULT_SAMPLE_MESSAGE, true);
  const previewObs = ddui.createString("", false);

  const getSelectedCodes = () => {
    const nameIdx = Math.max(0, Math.min(nameModel.choices.length - 1, Math.floor(nameIdxObs.getData())));
    const chatIdx = Math.max(0, Math.min(chatModel.choices.length - 1, Math.floor(chatIdxObs.getData())));
    return {
      nameCode: nameModel.choices[nameIdx]?.code ?? "",
      chatCode: chatModel.choices[chatIdx]?.code ?? "",
    };
  };

  const refreshPreview = () => {
    const { nameCode, chatCode } = getSelectedCodes();
    const { previewBlock } = buildPreviewBlock(player, config, nameCode, chatCode, sampleObs.getData());
    previewObs.setData(previewBlock);
  };

  refreshPreview();
  const nameSub = nameIdxObs.subscribe(() => refreshPreview());
  const chatSub = chatIdxObs.subscribe(() => refreshPreview());
  const sampleSub = sampleObs.subscribe(() => refreshPreview());

  const nameItems: DropdownItemData[] = nameModel.choices.map((choice, idx) => ({
    label: choice.label,
    value: idx,
  }));
  const chatItems: DropdownItemData[] = chatModel.choices.map((choice, idx) => ({
    label: choice.label,
    value: idx,
  }));

  const form = ddui.createCustomForm(player, config.title, { topCloseButtonVisible: true });
  form
    .header("实时预览（以你的名字测试）")
    .label(previewObs)
    .divider()
    .dropdown(config.nameLabel, nameIdxObs, nameItems)
    .dropdown(config.chatLabel, chatIdxObs, chatItems)
    .textField("测试发言内容（仅用于预览）", sampleObs)
    .divider();

  form.button("发一条测试消息到聊天栏", () => {
    const { nameCode, chatCode } = getSelectedCodes();
    const { chatLine } = buildPreviewBlock(player, config, nameCode, chatCode, sampleObs.getData());
    player.sendMessage(`§8[配色预览] §r${chatLine}`);
  });

  const actionRow = [
    {
      label: "保存配色",
      onClick: () => {
        const { nameCode, chatCode } = getSelectedCodes();
        const { chatLine } = buildPreviewBlock(player, config, nameCode, chatCode, sampleObs.getData());
        safeCloseDduiForm(form);
        config.onSave(nameCode, chatCode, chatLine);
      },
    },
    {
      label: "返回",
      onClick: () => {
        safeCloseDduiForm(form);
        config.onBack?.();
      },
    },
  ];

  if (ddui.hasMultiButtonRow) {
    form.multiButtonRow(actionRow);
  } else {
    for (const btn of actionRow) {
      form.button(btn.label, btn.onClick);
    }
  }

  try {
    await form.show();
  } catch {
    openLegacyModalColorPicker(player, config, nameModel, chatModel);
  } finally {
    nameIdxObs.unsubscribe(nameSub);
    chatIdxObs.unsubscribe(chatSub);
    sampleObs.unsubscribe(sampleSub);
  }
}

function openLegacyModalColorPicker(
  player: Player,
  config: ColorPickerConfig,
  nameModel: { choices: ColorDropdownChoice[]; defaultIndex: number },
  chatModel: { choices: ColorDropdownChoice[]; defaultIndex: number }
): void {
  const form = new ModalFormData();
  form.title(config.title);

  const initialNameCode = nameModel.choices[nameModel.defaultIndex]?.code ?? "";
  const initialChatCode = chatModel.choices[chatModel.defaultIndex]?.code ?? "";
  const { previewBlock } = buildPreviewBlock(player, config, initialNameCode, initialChatCode, DEFAULT_SAMPLE_MESSAGE);

  form.label(`当前效果预览：\n${previewBlock}`);
  form.dropdown(
    config.nameLabel,
    nameModel.choices.map((c) => c.label),
    { defaultValueIndex: nameModel.defaultIndex }
  );
  form.dropdown(
    config.chatLabel,
    chatModel.choices.map((c) => c.label),
    { defaultValueIndex: chatModel.defaultIndex }
  );
  form.textField("测试发言内容（保存后展示预览）", DEFAULT_SAMPLE_MESSAGE, {
    defaultValue: DEFAULT_SAMPLE_MESSAGE,
  });
  form.toggle("保存时同时发一条测试消息到聊天栏（仅自己可见）", { defaultValue: true });
  form.submitButton("保存配色");

  void form.show(player).then((data) => {
    if (data.canceled || data.cancelationReason || !data.formValues) {
      config.onBack?.();
      return;
    }

    const nameIdx = Number(data.formValues[1] ?? nameModel.defaultIndex);
    const chatIdx = Number(data.formValues[2] ?? chatModel.defaultIndex);
    const sampleText = String(data.formValues[3] ?? DEFAULT_SAMPLE_MESSAGE);
    const sendPreview = Boolean(data.formValues[4]);

    const nameCode = nameModel.choices[nameIdx]?.code ?? initialNameCode;
    const chatCode = chatModel.choices[chatIdx]?.code ?? initialChatCode;
    const { chatLine } = buildPreviewBlock(player, config, nameCode, chatCode, sampleText);

    if (sendPreview) {
      player.sendMessage(`§8[配色预览] §r${chatLine}`);
    }
    config.onSave(nameCode, chatCode, chatLine);
  });
}

/**
 * 打开全服默认「玩家名称颜色 & 聊天颜色」实时预览选择器（系统设置入口）
 */
export function openServerChatColorPickerForm(player: Player, afterSave?: () => void): void {
  const currentNameColor = String(setting.getState("playerNameColor") ?? "§f");
  const currentChatColor = String(setting.getState("playerChatColor") ?? "§f");

  void openColorPickerInternal(player, {
    mode: "server",
    title: "全服聊天配色设置",
    nameLabel: "默认玩家名称颜色",
    chatLabel: "默认聊天文字颜色",
    initialNameCode: currentNameColor,
    initialChatCode: currentChatColor,
    serverNameFallback: currentNameColor,
    serverChatFallback: currentChatColor,
    onSave: (nameCode, chatCode, previewLine) => {
      const finalName = nameCode || "§f";
      const finalChat = chatCode || "§f";
      setting.setState("playerNameColor", finalName);
      setting.setState("playerChatColor", finalChat);
      openDialogForm(
        player,
        {
          title: "配色已保存",
          desc:
            `§a全服默认聊天配色已更新！\n\n` +
            `§7默认名称颜色：${formatColorCodeLabel(finalName)}\n` +
            `§7默认聊天颜色：${formatColorCodeLabel(finalChat)}\n\n` +
            `§7聊天效果预览：\n${previewLine}§r`,
        },
        afterSave
      );
    },
    onBack: afterSave,
  });
}

/**
 * 打开玩家个人「名字颜色 & 聊天颜色」实时预览选择器（玩家设置入口）
 */
export function openPlayerChatColorPickerForm(player: Player, afterSave?: () => void): void {
  const serverNameColor = String(setting.getState("playerNameColor") ?? "§f");
  const serverChatColor = String(setting.getState("playerChatColor") ?? "§f");
  const customNameColor = PlayerSetting.getPlayerCustomNameColor(player);
  const customChatColor = PlayerSetting.getPlayerChatColor(player);

  void openColorPickerInternal(player, {
    mode: "player",
    title: "名字与聊天配色",
    nameLabel: "我的名字颜色",
    chatLabel: "我的聊天文字颜色",
    initialNameCode: customNameColor,
    initialChatCode: customChatColor,
    serverNameFallback: serverNameColor,
    serverChatFallback: serverChatColor,
    onSave: (nameCode, chatCode, previewLine) => {
      if (nameCode) {
        PlayerSetting.setPlayerNameColor(player, nameCode);
      } else {
        PlayerSetting.clearPlayerNameColor(player);
      }

      if (chatCode) {
        PlayerSetting.setPlayerChatColor(player, chatCode);
      } else {
        PlayerSetting.clearPlayerChatColor(player);
      }

      nameDisplay.forceUpdatePlayerNameDisplay(player);

      const nameDesc = nameCode
        ? formatColorCodeLabel(nameCode)
        : `§7跟随服务器默认(${formatColorCodeLabel(serverNameColor)}§7)§r`;
      const chatDesc = chatCode
        ? formatColorCodeLabel(chatCode)
        : `§7跟随服务器默认(${formatColorCodeLabel(serverChatColor)}§7)§r`;

      openDialogForm(
        player,
        {
          title: "配色已保存",
          desc:
            `§a你的名字与聊天配色已更新！\n\n` +
            `§7名字颜色：${nameDesc}\n` +
            `§7聊天颜色：${chatDesc}\n\n` +
            `§7聊天效果预览：\n${previewLine}§r`,
        },
        afterSave
      );
    },
    onBack: afterSave,
  });
}
