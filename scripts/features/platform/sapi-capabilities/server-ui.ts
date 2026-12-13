/**
 * @minecraft/server-ui DDUI 能力封装（MCBE 1.26.70 / @minecraft/server-ui 2.5.0-beta）。
 * - 提供强类型 CustomForm / MessageBox / Observable* 访问。
 * - 保留兼容旧调用方的 getLiveFormCapabilities 接口。
 */

import type { Player } from "@minecraft/server";
import type {
  ButtonData,
  CustomForm,
  CustomFormOptions,
  MessageBox,
  ObservableBoolean,
  ObservableNumber,
  ObservableString,
  ObservableUIRawMessage,
} from "@minecraft/server-ui";

export interface CustomFormHandle {
  header?: (text: unknown) => CustomFormHandle;
  label: (observable: unknown) => CustomFormHandle;
  divider: () => CustomFormHandle;
  button: (label: string, callback: () => void) => CustomFormHandle;
  multiButtonRow?: (buttons: ButtonData[]) => CustomFormHandle;
  show: () => Promise<unknown>;
  close?: () => void;
  isShowing: () => boolean;
}

export interface ObservableHandle {
  setData: (value: string) => void;
  getData?: () => string;
}

export interface CustomFormFactory {
  create: (player: Player, title: string, options?: CustomFormOptions) => CustomFormHandle;
}

export interface ObservableFactory {
  create: (initial: string) => ObservableHandle;
}

export interface LiveFormCapabilities {
  CustomForm: CustomFormFactory;
  Observable: ObservableFactory;
}

export interface DduiCapabilities {
  createCustomForm: (player: Player, title: string, options?: CustomFormOptions) => CustomForm;
  createMessageBox: typeof MessageBox;
  createString: (initial: string, clientWritable?: boolean) => ObservableString;
  createNumber: (initial: number, clientWritable?: boolean) => ObservableNumber;
  createBoolean: (initial: boolean, clientWritable?: boolean) => ObservableBoolean;
  ObservableString: typeof ObservableString;
  ObservableNumber: typeof ObservableNumber;
  ObservableBoolean: typeof ObservableBoolean;
  ObservableUIRawMessage: typeof ObservableUIRawMessage;
  hasMultiButtonRow: boolean;
}

export function safeCloseDduiForm(form: { close?: () => void } | undefined): void {
  try {
    form?.close?.();
  } catch {
    // 表单可能已经被客户端关闭。
  }
}

/**
 * 获取强类型 DDUI（CustomForm / MessageBox / Observable*）运行时能力。
 * 不支持时返回 null，调用方应自动回退到 ActionFormData / ModalFormData。
 */
export async function getDduiCapabilities(): Promise<DduiCapabilities | null> {
  try {
    const ui = await import("@minecraft/server-ui");
    if (!ui.CustomForm || !ui.ObservableString || !ui.ObservableNumber || !ui.ObservableBoolean) {
      return null;
    }

    const CustomFormCtor = ui.CustomForm as typeof CustomForm & {
      create?: (player: Player, title: string, options?: CustomFormOptions) => CustomForm;
    };

    const hasMultiButtonRow = typeof ui.CustomForm.prototype?.multiButtonRow === "function";

    return {
      createCustomForm: (player, title, options) =>
        typeof CustomFormCtor.create === "function"
          ? CustomFormCtor.create(player, title, options)
          : new CustomFormCtor(player, title, options),
      createMessageBox: ui.MessageBox,
      createString: (initial, clientWritable = false) => new ui.ObservableString(initial, { clientWritable }),
      createNumber: (initial, clientWritable = false) => new ui.ObservableNumber(initial, { clientWritable }),
      createBoolean: (initial, clientWritable = false) => new ui.ObservableBoolean(initial, { clientWritable }),
      ObservableString: ui.ObservableString,
      ObservableNumber: ui.ObservableNumber,
      ObservableBoolean: ui.ObservableBoolean,
      ObservableUIRawMessage: ui.ObservableUIRawMessage,
      hasMultiButtonRow,
    };
  } catch {
    return null;
  }
}

/**
 * 兼容既有调用方的实时表单能力检测。
 */
export async function getLiveFormCapabilities(): Promise<LiveFormCapabilities | null> {
  const ddui = await getDduiCapabilities();
  if (!ddui) return null;
  return {
    CustomForm: {
      create: (player, title, options) => ddui.createCustomForm(player, title, options) as unknown as CustomFormHandle,
    },
    Observable: {
      create: (initial) => ddui.createString(initial, false),
    },
  };
}

export function isLiveFormAvailable(): boolean {
  return true;
}
