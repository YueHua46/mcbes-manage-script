/**
 * VirtualContainer 能力边界与统一生命周期管理（MCBE 1.26.70+ Beta API）。
 * - 提供运行时可用性检测，方便不支持时平滑回退到现有 ChestFormData。
 * - 统一托管 virtualContainerItemChange / virtualContainerClose / system.beforeEvents.shutdown，
 *   防止关服或脚本重载时内存容器中的物品丢失。
 * - 自动处理从 ActionForm/ModalForm 切换打开时的 PreviousScreenClosing / ContainerScreenOpen 重试。
 */

import {
  ItemStack,
  Player,
  VirtualContainer,
  VirtualContainerCloseAfterEvent,
  VirtualContainerCloseReason,
  VirtualContainerItemChangeAfterEvent,
  VirtualContainerOpenError,
  VirtualContainerOpenErrorReason,
  system,
  world,
} from "@minecraft/server";
import { SystemLog } from "../../../shared/utils/common";

export interface ManagedVirtualContainerHandlers {
  onItemChange?: (event: VirtualContainerItemChangeAfterEvent) => void;
  onClose?: (event: VirtualContainerCloseAfterEvent) => void;
  /** 世界关闭或脚本重载时触发，此时引擎不会派发 virtualContainerClose，应在此落盘或退还物品。 */
  onShutdown?: (container: VirtualContainer) => void;
}

export interface OpenVirtualContainerOptions extends ManagedVirtualContainerHandlers {
  size: number;
  title: string;
  populate?: (container: VirtualContainer) => void;
  onOpenFailed?: (reason: string) => void;
}

export interface SharedVirtualContainerOptions extends ManagedVirtualContainerHandlers {
  key: string;
  size: number;
  title: string;
  populate?: (container: VirtualContainer) => void;
  /** 当最后一个查看者关闭界面时调用，可用于清理共享句柄。 */
  onEmpty?: (container: VirtualContainer) => void;
  onOpenFailed?: (reason: string) => void;
}

interface ManagedEntry {
  container: VirtualContainer;
  sharedKey?: string;
  handlers: ManagedVirtualContainerHandlers;
  onEmpty?: (container: VirtualContainer) => void;
}

const MAX_OPEN_RETRIES = 4;
const managedEntries = new Map<VirtualContainer, ManagedEntry>();
const sharedEntries = new Map<string, ManagedEntry>();
let listenersRegistered = false;

/**
 * 检测当前运行时是否支持 1.26.70+ VirtualContainer API。
 */
export function isVirtualContainerSupported(): boolean {
  try {
    const manager = (world as unknown as { virtualContainerManager?: { create?: unknown } }).virtualContainerManager;
    return typeof manager?.create === "function";
  } catch {
    return false;
  }
}

/**
 * 安全退还物品给玩家；若背包已满则掉落在玩家脚下，保证永不吞物品。
 */
export function returnItemToPlayerOrDrop(player: Player, item: ItemStack): void {
  try {
    if (!player.isValid) return;
    const inv = player.getComponent("inventory")?.container;
    if (inv) {
      const leftover = inv.addItem(item);
      if (!leftover) return;
      player.dimension.spawnItem(leftover, player.location);
      return;
    }
    player.dimension.spawnItem(item, player.location);
  } catch (error) {
    SystemLog.warn(`[VirtualContainer] 退还物品给 ${player.name} 失败: ${String(error)}`);
  }
}

function ensureListeners(): void {
  if (listenersRegistered || !isVirtualContainerSupported()) return;
  listenersRegistered = true;

  try {
    world.afterEvents.virtualContainerItemChange.subscribe((event) => {
      const entry = managedEntries.get(event.container);
      if (!entry) return;
      try {
        entry.handlers.onItemChange?.(event);
      } catch (error) {
        SystemLog.warn(`[VirtualContainer] onItemChange 异常: ${String(error)}`);
      }
    });

    world.afterEvents.virtualContainerClose.subscribe((event) => {
      const entry = managedEntries.get(event.container);
      if (!entry) return;
      try {
        entry.handlers.onClose?.(event);
      } catch (error) {
        SystemLog.warn(`[VirtualContainer] onClose 异常: ${String(error)}`);
      }

      let remainingViewers = 0;
      try {
        remainingViewers = event.container.getViewers().length;
      } catch {
        remainingViewers = 0;
      }

      if (remainingViewers === 0) {
        try {
          entry.onEmpty?.(event.container);
        } catch (error) {
          SystemLog.warn(`[VirtualContainer] onEmpty 异常: ${String(error)}`);
        }
        managedEntries.delete(event.container);
        if (entry.sharedKey && sharedEntries.get(entry.sharedKey) === entry) {
          sharedEntries.delete(entry.sharedKey);
        }
      }
    });

    system.beforeEvents.shutdown.subscribe(() => {
      for (const entry of Array.from(managedEntries.values())) {
        try {
          entry.handlers.onShutdown?.(entry.container);
        } catch (error) {
          SystemLog.warn(`[VirtualContainer] shutdown 回调异常: ${String(error)}`);
        }
      }
      managedEntries.clear();
      sharedEntries.clear();
    });
  } catch (error) {
    listenersRegistered = false;
    SystemLog.warn(`[VirtualContainer] 事件订阅失败: ${String(error)}`);
  }
}

function tryOpenWithRetry(
  container: VirtualContainer,
  player: Player,
  attempt: number,
  onSuccess?: () => void,
  onFailed?: (reason: string) => void
): void {
  if (!player.isValid) {
    onFailed?.("玩家已离线或无效");
    return;
  }

  try {
    container.open(player);
    onSuccess?.();
  } catch (error) {
    const openError = error instanceof VirtualContainerOpenError ? error : undefined;
    const retryable =
      openError?.reason === VirtualContainerOpenErrorReason.PreviousScreenClosing ||
      openError?.reason === VirtualContainerOpenErrorReason.ContainerScreenOpen;

    if (retryable && attempt < MAX_OPEN_RETRIES) {
      system.runTimeout(() => {
        tryOpenWithRetry(container, player, attempt + 1, onSuccess, onFailed);
      }, 2);
      return;
    }

    const message = openError ? `${openError.reason}: ${openError.message}` : String(error);
    SystemLog.warn(`[VirtualContainer] 为 ${player.name} 打开容器失败: ${message}`);
    onFailed?.(message);
  }
}

/**
 * 为单个玩家创建并打开独立的虚拟容器（如批量收购箱、拖放上架箱）。
 */
export function openManagedVirtualContainer(
  player: Player,
  options: OpenVirtualContainerOptions
): VirtualContainer | null {
  if (!isVirtualContainerSupported()) return null;
  ensureListeners();

  const size = Math.max(1, Math.min(54, Math.floor(options.size)));
  const title = options.title.slice(0, 120);
  const container = world.virtualContainerManager.create({ size, title });

  try {
    options.populate?.(container);
  } catch (error) {
    SystemLog.warn(`[VirtualContainer] populate 失败: ${String(error)}`);
  }

  const entry: ManagedEntry = {
    container,
    handlers: {
      onItemChange: options.onItemChange,
      onClose: options.onClose,
      onShutdown: options.onShutdown,
    },
  };
  managedEntries.set(container, entry);

  // 从 ActionForm/ModalForm 回调进入时延迟 1 tick 再打开，避免前一个界面尚未完全关闭
  system.runTimeout(() => {
    tryOpenWithRetry(container, player, 0, undefined, (reason) => {
      managedEntries.delete(container);
      options.onOpenFailed?.(reason);
    });
  }, 1);

  return container;
}

/**
 * 打开或加入按 key 共享的多人实时虚拟容器（如公会仓库、假人背包、实时玩家背包编辑）。
 */
export function openSharedVirtualContainer(
  player: Player,
  options: SharedVirtualContainerOptions
): VirtualContainer | null {
  if (!isVirtualContainerSupported()) return null;
  ensureListeners();

  let entry = sharedEntries.get(options.key);
  if (!entry) {
    const size = Math.max(1, Math.min(54, Math.floor(options.size)));
    const title = options.title.slice(0, 120);
    const container = world.virtualContainerManager.create({ size, title });

    try {
      options.populate?.(container);
    } catch (error) {
      SystemLog.warn(`[VirtualContainer] shared populate(${options.key}) 失败: ${String(error)}`);
    }

    entry = {
      container,
      sharedKey: options.key,
      handlers: {
        onItemChange: options.onItemChange,
        onClose: options.onClose,
        onShutdown: options.onShutdown,
      },
      onEmpty: options.onEmpty,
    };
    managedEntries.set(container, entry);
    sharedEntries.set(options.key, entry);
  }

  const targetEntry = entry;
  system.runTimeout(() => {
    tryOpenWithRetry(targetEntry.container, player, 0, undefined, (reason) => {
      let viewers = 0;
      try {
        viewers = targetEntry.container.getViewers().length;
      } catch {
        viewers = 0;
      }
      if (viewers === 0) {
        managedEntries.delete(targetEntry.container);
        if (sharedEntries.get(options.key) === targetEntry) {
          sharedEntries.delete(options.key);
        }
      }
      options.onOpenFailed?.(reason);
    });
  }, 1);

  return targetEntry.container;
}

/**
 * 强制关闭指定 key 的共享虚拟容器（例如公会解散或目标玩家离线时）。
 */
export function closeSharedVirtualContainer(key: string): number {
  const entry = sharedEntries.get(key);
  if (!entry) return 0;
  try {
    return entry.container.close();
  } catch {
    return 0;
  }
}

export { VirtualContainerCloseReason };
