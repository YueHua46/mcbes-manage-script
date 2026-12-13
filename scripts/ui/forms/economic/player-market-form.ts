/**
 * 玩家交易市场表单
 * 注意：依赖ChestUI系统显示物品列表
 */

import { ItemStack, Player, RawMessage } from "@minecraft/server";
import { CreeperModalFormData as ModalFormData } from "../../creeper-modal-form";
import { CreeperActionFormData as ActionFormData } from "../../creeper-action-form";
import playerMarket, { MarketItem } from "../../../features/economic/services/player-market";
import ChestFormData from "../../../ui/components/chest-ui/chest-forms";
import { openConfirmDialogForm, openDialogForm } from "../../components/dialog";
import { colorCodes } from "../../../shared/utils/color";
import economic from "../../../features/economic/services/economic";
import { formatDateTimeBeijing } from "../../../shared/utils/datetime-beijing";
import { isAdmin } from "../../../shared/utils/common";
import { getDduiCapabilities, safeCloseDduiForm } from "../../../features/platform/sapi-capabilities";

import {
  buildChestItemListLores,
  getChestItemDurabilityBarValue,
  getChestItemTextureKey,
  getChestItemTooltipExtraLines,
} from "../../components/chest-ui";
import Utility from "../../components/chest-ui/utility";
const { getItemDisplayName, hasAnyEnchantment } = Utility;

class PlayerMarketForm {
  /**
   * 打开主界面
   */
  openMainMenu(player: Player): void {
    const { openEconomyMenuForm } = require("./index");
    const form = new ActionFormData()
      .title("玩家交易市场")
      .body(`${colorCodes.green}欢迎来到玩家交易市场！这里有全服玩家正在出售的物品。`)
      .button("浏览所有商品", "textures/icons/marketplace_browse")
      .button("我的上架商品", "textures/icons/sandik")
      .button("上架新商品", "textures/icons/add")
      .button("返回", "textures/icons/back");

    form.show(player).then((response) => {
      if (response.canceled) return;

      switch (response.selection) {
        case 0:
          this.browseItems(player);
          break;
        case 1:
          this.myListedItems(player);
          break;
        case 2:
          this.showListItemForm(player);
          break;
        case 3:
          openEconomyMenuForm(player);
          break;
      }
    });
  }

  /**
   * 浏览所有商品
   */
  browseItems(player: Player, page: number = 1): void {
    const items = playerMarket.getItems();

    if (items.length === 0) {
      openDialogForm(player, { title: "交易市场为空", desc: "当前没有任何上架的商品" }, () =>
        this.openMainMenu(player)
      );
      return;
    }

    const itemsPerPage = 45;
    const totalPages = Math.ceil(items.length / itemsPerPage);
    const startIndex = (page - 1) * itemsPerPage;
    const endIndex = Math.min(startIndex + itemsPerPage, items.length);
    const currentPageItems = items.slice(startIndex, endIndex);

    const chestForm = new ChestFormData("shop").title(`玩家交易市场 - 所有商品 (第${page}/${totalPages}页)`);

    currentPageItems.forEach((item, index) => {
      const lore: (string | RawMessage)[] = [
        `${colorCodes.gold}单价: ${colorCodes.yellow}${item.data.price}`,
        `${colorCodes.aqua}卖家: ${colorCodes.white}${item.data.playerName}`,
        `${colorCodes.green}上架时间: ${colorCodes.white}${formatDateTimeBeijing(item.data.createdAt)}`,
      ];

      if (item.data.description) {
        lore.push(`${colorCodes.lightPurple}描述: ${colorCodes.white}${item.data.description}`);
      }

      lore.push(...getChestItemTooltipExtraLines(item.item));

      chestForm.button(
        index,
        getItemDisplayName(item.item),
        lore,
        getChestItemTextureKey(item.item),
        item.data.amount,
        getChestItemDurabilityBarValue(item.item),
        hasAnyEnchantment(item.item)
      );
    });

    if (page > 1) {
      chestForm.button(45, "上一页", ["查看上一页商品"], "textures/icons/left_arrow", 1);
    }
    chestForm.button(49, "返回", ["返回主菜单"], "textures/icons/back", 1);
    if (page < totalPages) {
      chestForm.button(53, "下一页", ["查看下一页商品"], "textures/icons/right_arrow", 1);
    }

    chestForm.show(player).then((response) => {
      if (response.canceled) return;

      const selection = response.selection;
      if (selection === undefined) return;

      if (selection === 45 && page > 1) {
        return this.browseItems(player, page - 1);
      } else if (selection === 49) {
        return this.openMainMenu(player);
      } else if (selection === 53 && page < totalPages) {
        return this.browseItems(player, page + 1);
      }

      if (selection < currentPageItems.length) {
        const selectedItem = currentPageItems[selection];
        if (selectedItem) {
          this.showItemDetails(player, selectedItem, page);
        }
      }
    });
  }

  /**
   * 显示我的上架商品
   */
  myListedItems(player: Player, page: number = 1): void {
    const items = playerMarket.getPlayerItems(player.name);

    if (items.length === 0) {
      openDialogForm(player, { title: "没有上架商品", desc: "您当前没有上架任何商品" }, () =>
        this.openMainMenu(player)
      );
      return;
    }

    const itemsPerPage = 45;
    const totalPages = Math.ceil(items.length / itemsPerPage);
    const startIndex = (page - 1) * itemsPerPage;
    const endIndex = Math.min(startIndex + itemsPerPage, items.length);
    const currentPageItems = items.slice(startIndex, endIndex);

    const chestForm = new ChestFormData("shop").title(`我的上架商品 (第${page}/${totalPages}页)`);

    currentPageItems.forEach((item, index) => {
      const lore: (string | RawMessage)[] = [
        `${colorCodes.gold}单价: ${colorCodes.yellow}${item.data.price}`,
        `${colorCodes.green}上架时间: ${colorCodes.white}${formatDateTimeBeijing(item.data.createdAt)}`,
      ];

      lore.push(...getChestItemTooltipExtraLines(item.item));

      chestForm.button(
        index,
        getItemDisplayName(item.item),
        lore,
        getChestItemTextureKey(item.item),
        item.data.amount,
        getChestItemDurabilityBarValue(item.item),
        hasAnyEnchantment(item.item)
      );
    });

    if (page > 1) {
      chestForm.button(45, "上一页", ["查看上一页商品"], "textures/icons/left_arrow", 1);
    }
    chestForm.button(49, "返回", ["返回主菜单"], "textures/icons/back", 1);
    if (page < totalPages) {
      chestForm.button(53, "下一页", ["查看下一页商品"], "textures/icons/right_arrow", 1);
    }

    chestForm.show(player).then((response) => {
      if (response.canceled) return;

      const selection = response.selection;
      if (selection === undefined) return;

      if (selection === 45 && page > 1) {
        return this.myListedItems(player, page - 1);
      } else if (selection === 49) {
        return this.openMainMenu(player);
      } else if (selection === 53 && page < totalPages) {
        return this.myListedItems(player, page + 1);
      }

      if (selection < currentPageItems.length) {
        const selectedItem = currentPageItems[selection];
        if (selectedItem) {
          this.showMyItemDetails(player, selectedItem, page);
        }
      }
    });
  }

  /**
   * 计算背包能容纳的物品数量（与官方商店 OfficeShopForm 一致）
   */
  private calculateInventoryCapacity(container: any, itemToAdd: ItemStack, requestedAmount: number): number {
    const maxStackSize = itemToAdd.maxAmount;
    let canHold = 0;

    for (let i = 0; i < container.size; i++) {
      const slotItem = container.getItem(i);
      if (slotItem && slotItem.typeId === itemToAdd.typeId) {
        if (slotItem.isStackableWith(itemToAdd)) {
          canHold += maxStackSize - slotItem.amount;
        }
      }
    }

    const emptySlots = container.emptySlotsCount;
    canHold += emptySlots * maxStackSize;

    return Math.min(canHold, requestedAmount);
  }

  /**
   * 显示物品详情
   */
  private showItemDetails(player: Player, item: MarketItem, page: number): void {
    const form = new ActionFormData()
      .title("商品详情")
      .body(
        `${colorCodes.gold}商品名称: ${colorCodes.white}${item.data.name}\n` +
          `${colorCodes.aqua}卖家: ${colorCodes.white}${item.data.playerName}\n` +
          `${colorCodes.gold}单价: ${colorCodes.yellow}${item.data.price} 金币\n` +
          `${colorCodes.gold}数量: ${colorCodes.yellow}${item.data.amount}\n` +
          `${colorCodes.gold}整单总价: ${colorCodes.yellow}${item.data.price * item.data.amount} 金币`
      );

    form.button("购买", "textures/ui/confirm");
    if (isAdmin(player)) {
      form.button("管理商品", "textures/icons/mod_shield");
    }
    form.button("返回", "textures/icons/back");

    form.show(player).then((response) => {
      if (response.canceled) return;

      if (response.selection === 0) {
        if (item.data.amount > 1) {
          this.askBuyQuantity(player, item, page);
        } else {
          this.confirmMarketPurchase(player, item, 1, page);
        }
      } else if (isAdmin(player) && response.selection === 1) {
        this.showAdminItemDetails(player, item, page);
      } else {
        this.browseItems(player, page);
      }
    });
  }

  /**
   * 管理员商品管理
   */
  private showAdminItemDetails(player: Player, item: MarketItem, page: number): void {
    if (!isAdmin(player)) {
      this.showItemDetails(player, item, page);
      return;
    }

    const form = new ActionFormData()
      .title("玩家交易市场管理")
      .body({
        rawtext: [
          {
            text: `${colorCodes.gold}商品名称: ${colorCodes.white}${item.data.name}\n${colorCodes.aqua}本地化名称: ${colorCodes.white}`,
          },
          { translate: item.item.localizationKey },
          {
            text:
              `\n${colorCodes.aqua}物品ID: ${colorCodes.white}${item.item.typeId}\n` +
              `${colorCodes.aqua}卖家: ${colorCodes.white}${item.data.playerName}\n` +
              `${colorCodes.gold}单价: ${colorCodes.yellow}${item.data.price} 金币\n` +
              `${colorCodes.gold}数量: ${colorCodes.yellow}${item.data.amount}\n` +
              `${colorCodes.green}上架时间: ${colorCodes.white}${formatDateTimeBeijing(item.data.createdAt)}`,
          },
        ],
      })
      .button("修改价格", "textures/icons/edit2")
      .button("强制下架并返还卖家", "textures/icons/requeue")
      .button("没收到我的背包", "textures/icons/deny")
      .button("返回", "textures/icons/back");

    form.show(player).then((response) => {
      if (response.canceled) return;

      switch (response.selection) {
        case 0:
          this.showAdminSetPriceForm(player, item, page);
          break;
        case 1:
          this.confirmAdminReturnItem(player, item, page);
          break;
        case 2:
          this.confirmAdminConfiscateItem(player, item, page);
          break;
        default:
          this.showItemDetails(player, item, page);
          break;
      }
    });
  }

  private showAdminSetPriceForm(player: Player, item: MarketItem, page: number): void {
    const modal = new ModalFormData()
      .title("修改市场商品价格")
      .textField(
        `${colorCodes.gold}商品: ${colorCodes.white}${item.data.name}\n${colorCodes.aqua}卖家: ${colorCodes.white}${item.data.playerName}\n${colorCodes.yellow}请输入新的单价:`,
        "输入新的单价",
        { defaultValue: item.data.price.toString() }
      );

    modal.show(player).then((res) => {
      if (res.canceled || !res.formValues) {
        this.showAdminItemDetails(player, item, page);
        return;
      }

      const priceStr = res.formValues[0] as string;
      const newPrice = parseInt(priceStr);
      if (!priceStr || !Number.isInteger(newPrice) || newPrice <= 0 || !Number.isSafeInteger(newPrice)) {
        openDialogForm(player, { title: "错误", desc: `${colorCodes.red}请输入有效的正整数价格` }, () =>
          this.showAdminSetPriceForm(player, item, page)
        );
        return;
      }

      const result = playerMarket.adminSetItemPrice(player, item, newPrice);
      if (typeof result === "string") {
        openDialogForm(player, { title: "修改失败", desc: colorCodes.red + result }, () =>
          this.browseItems(player, page)
        );
        return;
      }

      openDialogForm(
        player,
        {
          title: "修改成功",
          desc: `${colorCodes.green}已将 ${colorCodes.aqua}${item.data.name}${colorCodes.green} 的单价修改为 ${colorCodes.gold}${newPrice}${colorCodes.green} 金币。`,
        },
        () => this.browseItems(player, page)
      );
    });
  }

  private confirmAdminReturnItem(player: Player, item: MarketItem, page: number): void {
    openConfirmDialogForm(
      player,
      "强制下架",
      `${colorCodes.yellow}确定要强制下架 ${colorCodes.aqua}${item.data.name}${colorCodes.yellow} 吗？\n${colorCodes.white}物品会返还给在线卖家 ${item.data.playerName} 的背包。`,
      () => {
        void playerMarket
          .adminReturnItemToSeller(player, item, () => this.browseItems(player, page))
          .then((result) => {
            if (typeof result === "string") {
              openDialogForm(player, { title: "强制下架失败", desc: colorCodes.red + result }, () =>
                this.browseItems(player, page)
              );
            }
          });
      },
      () => this.showAdminItemDetails(player, item, page),
      { dangerConfirm: true }
    );
  }

  private confirmAdminConfiscateItem(player: Player, item: MarketItem, page: number): void {
    openConfirmDialogForm(
      player,
      "没收商品",
      `${colorCodes.red}确定要没收 ${colorCodes.aqua}${item.data.name}${colorCodes.red} 吗？\n${colorCodes.white}物品会从玩家交易市场移除，并进入你的背包。`,
      () => {
        void playerMarket
          .adminConfiscateItem(player, item, () => this.browseItems(player, page))
          .then((result) => {
            if (typeof result === "string") {
              openDialogForm(player, { title: "没收失败", desc: colorCodes.red + result }, () =>
                this.browseItems(player, page)
              );
            }
          });
      },
      () => this.showAdminItemDetails(player, item, page),
      { dangerConfirm: true }
    );
  }

  /**
   * 询问购买数量
   */
  private askBuyQuantity(player: Player, item: MarketItem, page: number): void {
    void this.askBuyQuantityLiveOrFallback(player, item, page);
  }

  /**
   * 优先使用 1.26.70 DDUI CustomForm 实时计算总价、余额与快捷数量按钮（+1/+16/全部），
   * 不支持时自动回退到传统 ModalFormData。
   */
  private async askBuyQuantityLiveOrFallback(player: Player, item: MarketItem, page: number): Promise<void> {
    const ddui = await getDduiCapabilities();
    if (!ddui) {
      this.askBuyQuantityLegacy(player, item, page);
      return;
    }

    const maxQty = Math.max(1, item.data.amount);
    const unitPrice = item.data.price;
    const balance = economic.getWallet(player.name).gold;
    const qtyObs = ddui.createNumber(1, true);
    const summaryObs = ddui.createString("", false);

    const updateSummary = () => {
      const qty = Math.max(1, Math.min(maxQty, Math.floor(qtyObs.getData())));
      const total = qty * unitPrice;
      const affordable = balance >= total;
      summaryObs.setData(
        [
          `${colorCodes.aqua}商品: ${colorCodes.white}${item.data.name}`,
          `${colorCodes.gold}单价: ${colorCodes.yellow}${unitPrice} 金币  ${colorCodes.gray}|  ${colorCodes.gold}库存: ${colorCodes.white}${maxQty}`,
          `${colorCodes.gold}当前数量: ${colorCodes.yellow}${qty}  ${colorCodes.gray}|  ${colorCodes.gold}应付总价: ${affordable ? colorCodes.green : colorCodes.red}${total} 金币`,
          `${colorCodes.gray}你的余额: ${colorCodes.white}${balance} 金币${affordable ? "" : ` ${colorCodes.red}（余额不足）`}`,
        ].join("\n")
      );
    };
    updateSummary();
    qtyObs.subscribe(() => updateSummary());

    const form = ddui.createCustomForm(player, `购买 · ${item.data.name}`, { topCloseButtonVisible: true });
    form.label(summaryObs).divider();

    if (maxQty > 1) {
      form.slider("购买数量", qtyObs, 1, maxQty, { step: 1 });
      const quickButtons = [
        {
          label: "+1",
          onClick: () => qtyObs.setData(Math.min(maxQty, Math.floor(qtyObs.getData()) + 1)),
        },
        {
          label: "+16",
          onClick: () => qtyObs.setData(Math.min(maxQty, Math.floor(qtyObs.getData()) + 16)),
        },
        {
          label: `全部 (${maxQty})`,
          onClick: () => qtyObs.setData(maxQty),
        },
      ];
      if (ddui.hasMultiButtonRow) {
        form.multiButtonRow(quickButtons);
      } else {
        for (const b of quickButtons) form.button(b.label, b.onClick);
      }
      form.divider();
    }

    const actionButtons = [
      {
        label: "确认购买",
        onClick: () => {
          const qty = Math.max(1, Math.min(maxQty, Math.floor(qtyObs.getData())));
          safeCloseDduiForm(form);
          this.confirmMarketPurchase(player, item, qty, page);
        },
      },
      {
        label: "返回详情",
        onClick: () => {
          safeCloseDduiForm(form);
          this.showItemDetails(player, item, page);
        },
      },
    ];
    if (ddui.hasMultiButtonRow) {
      form.multiButtonRow(actionButtons);
    } else {
      for (const b of actionButtons) form.button(b.label, b.onClick);
    }

    try {
      await form.show();
    } catch {
      this.askBuyQuantityLegacy(player, item, page);
    }
  }

  private askBuyQuantityLegacy(player: Player, item: MarketItem, page: number): void {
    const displayName = getItemDisplayName(item.item);
    const title: RawMessage = {
      rawtext: [{ text: "购买 - " }, displayName as any],
    };

    const modal = new ModalFormData().title(title).textField("请输入购买数量", "1", { defaultValue: "1" });

    modal.show(player).then((res) => {
      if (res.canceled || !res.formValues) {
        this.showItemDetails(player, item, page);
        return;
      }

      const qtyStr = res.formValues[0] as string;
      if (!qtyStr || qtyStr.trim() === "") {
        openDialogForm(player, { title: "错误", desc: "请输入有效的购买数量" }, () =>
          this.askBuyQuantityLegacy(player, item, page)
        );
        return;
      }

      const qty = parseInt(qtyStr);
      if (isNaN(qty) || qty <= 0) {
        openDialogForm(player, { title: "错误", desc: "请输入有效的购买数量" }, () =>
          this.askBuyQuantityLegacy(player, item, page)
        );
        return;
      }

      if (qty > item.data.amount) {
        openDialogForm(player, { title: "错误", desc: "超出上架数量" }, () =>
          this.askBuyQuantityLegacy(player, item, page)
        );
        return;
      }

      this.confirmMarketPurchase(player, item, qty, page);
    });
  }

  /**
   * 检查背包容量后进入确认购买（与官方商店 confirmPurchase 一致）
   */
  private confirmMarketPurchase(player: Player, item: MarketItem, qty: number, page: number): void {
    const inventory = player.getComponent("inventory");
    if (!inventory) {
      openDialogForm(player, { title: "购买失败", desc: `${colorCodes.red}无法获取玩家背包` }, () =>
        this.browseItems(player, page)
      );
      return;
    }

    const container = inventory.container;
    if (!container) {
      openDialogForm(player, { title: "购买失败", desc: `${colorCodes.red}无法获取玩家背包` }, () =>
        this.browseItems(player, page)
      );
      return;
    }

    const itemToGive = item.item.clone();
    const canHoldAmount = this.calculateInventoryCapacity(container, itemToGive, qty);

    if (canHoldAmount === 0) {
      openDialogForm(player, { title: "购买失败", desc: `${colorCodes.red}背包已满！` }, () =>
        this.browseItems(player, page)
      );
      return;
    }

    if (canHoldAmount < qty) {
      const adjustedPrice = item.data.price * canHoldAmount;
      openDialogForm(
        player,
        {
          title: "背包空间不足",
          desc:
            `${colorCodes.yellow}您想购买 ${qty} 个，但背包只能容纳 ${canHoldAmount} 个。\n` +
            `${colorCodes.white}已自动调整为购买 ${canHoldAmount} 个\n` +
            `${colorCodes.gold}总价: ${colorCodes.yellow}${adjustedPrice} 金币`,
        },
        () => this.showBuyConfirmation(player, item, canHoldAmount, page)
      );
      return;
    }

    this.showBuyConfirmation(player, item, qty, page);
  }

  /**
   * 显示我的商品详情
   */
  private showMyItemDetails(player: Player, item: MarketItem, page: number = 1): void {
    const form = new ActionFormData()
      .title("我的商品")
      .body(
        `${colorCodes.gold}商品名称: ${colorCodes.white}${item.data.name}\n` +
          `${colorCodes.gold}单价: ${colorCodes.yellow}${item.data.price} 金币\n` +
          `${colorCodes.gold}数量: ${colorCodes.yellow}${item.data.amount}`
      )
      .button("下架", "textures/ui/cancel")
      .button("返回", "textures/icons/back");

    form.show(player).then((response) => {
      if (response.canceled) return;

      if (response.selection === 0) {
        playerMarket.unlistItem(player, item, () => this.myListedItems(player, page));
      } else {
        this.myListedItems(player, page);
      }
    });
  }

  /**
   * 显示购买确认
   */
  private showBuyConfirmation(player: Player, item: MarketItem, qty: number, page: number): void {
    const totalPrice = item.data.price * qty;

    const form = new ActionFormData()
      .title("确认购买")
      .body(
        `${colorCodes.green}您确定要购买 ${colorCodes.yellow}${qty} ${colorCodes.green}个 ${colorCodes.aqua}${item.data.name}${colorCodes.green} 吗？\n` +
          `${colorCodes.gold}总价: ${colorCodes.yellow}${totalPrice} 金币`
      )
      .button("确认购买", "textures/icons/accept")
      .button("取消", "textures/icons/deny");

    form.show(player).then((response) => {
      if (response.canceled || response.selection === 1) {
        this.showItemDetails(player, item, page);
        return;
      }

      void playerMarket.buyItem(player, item, qty, () => this.browseItems(player, page));
    });
  }

  /**
   * 显示上架物品表单
   */
  showListItemForm(player: Player): void {
    const inventory = player.getComponent("inventory");
    if (!inventory) {
      openDialogForm(player, { title: "错误", desc: "无法获取玩家背包" }, () => this.openMainMenu(player));
      return;
    }

    const chestForm = new ChestFormData("shop");
    chestForm.title("选择要上架的物品");

    const container = inventory.container;
    let hasItems = false;

    for (let i = 0; i < container.size; i++) {
      const item = container.getItem(i);
      if (item && item.typeId !== "yuehua:sm" && item.typeId !== "yuehua:log_inspector") {
        hasItems = true;
        const lores = buildChestItemListLores(item);

        chestForm.button(
          i,
          getItemDisplayName(item),
          lores,
          getChestItemTextureKey(item),
          item.amount,
          getChestItemDurabilityBarValue(item),
          hasAnyEnchantment(item)
        );
      }
    }

    if (!hasItems) {
      openDialogForm(player, { title: "背包为空", desc: "您的背包中没有可上架的物品" }, () =>
        this.openMainMenu(player)
      );
      return;
    }

    chestForm.button(49, "返回", ["§0返回上一级"], "textures/icons/back");

    chestForm.show(player).then((data) => {
      if (data.canceled) return;

      const slotIndex = data.selection;
      if (slotIndex === undefined) return;

      if (slotIndex === 49) {
        this.openMainMenu(player);
        return;
      }

      const selectedItem = container.getItem(slotIndex);
      if (!selectedItem) {
        openDialogForm(player, { title: "错误", desc: "无法获取物品信息" }, () => this.showListItemForm(player));
        return;
      }

      this.showItemListingForm(player, selectedItem, slotIndex);
    });
  }

  /**
   * 显示物品上架详情表单
   */
  private showItemListingForm(player: Player, item: ItemStack, slot: number): void {
    const form = new ModalFormData()
      .title(`上架物品`)
      .textField(`物品名称`, "请输入物品名称", {
        defaultValue: "",
      })
      .textField(`物品描述`, "请输入物品描述（可选）", {
        defaultValue: "",
      })
      .slider("数量", 1, item.amount, {
        defaultValue: 1,
        valueStep: 1,
      })
      .textField("单价", "请输入单价（金币）", {
        defaultValue: "100",
      });

    form.show(player).then((response) => {
      if (response.canceled) {
        this.showListItemForm(player);
        return;
      }

      const [name, desc, amount, priceStr] = response.formValues as [string, string, number, string];
      if (!name) {
        openDialogForm(player, { title: "错误", desc: `${colorCodes.red}请输入物品名称` }, () =>
          this.showItemListingForm(player, item, slot)
        );
        return;
      }

      const price = parseInt(priceStr);
      if (isNaN(price) || price <= 0) {
        openDialogForm(player, { title: "错误", desc: `${colorCodes.red}请输入有效的价格` }, () =>
          this.showItemListingForm(player, item, slot)
        );
        return;
      }

      playerMarket.listItem(player, slot, price, amount, name, desc, () => this.openMainMenu(player));
    });
  }
}

const playerMarketForm = new PlayerMarketForm();
export default playerMarketForm;
