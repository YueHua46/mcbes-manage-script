/**
 * 玩家相关事件处理器
 */

import { ItemStack, Player, RawMessage, system, world } from "@minecraft/server";
import { eventRegistry } from "../registry";
import { welcomeCharacterGlyphs, welcomeGlyphs } from "../../assets/glyph-map";
import playerSettings from "../../features/player/services/player-settings";
import setting from "../../features/system/services/setting";
import { showJoinPopupAnnouncements } from "../../features/system/services/join-popup-announcement";
import economic from "../../features/economic/services/economic";
import { BRANDING } from "../../core/constants";
import { isFakePlayer } from "../../features/fake-player/services/fake-player";
import { playerPersistentIdMap } from "../../features/blacklist/services/persistent-id-map";
import { registerBlockSitHandler } from "../../features/other/services/block-sit";
import { returnItemToPlayerOrDrop } from "../../features/platform/sapi-capabilities";

const WELCOME_SOUNDS = [
  { id: "yuehua.welcome_0", title: "トーン高めのオープニング" },
  { id: "yuehua.welcome_1", title: "アコーディオンのかわいいジングル" },
  { id: "yuehua.welcome_2", title: "陽気なジングル" },
  { id: "yuehua.welcome_3", title: "少年は自転車に乗って！" },
  { id: "yuehua.welcome_4", title: "Cats Survival" },
  { id: "yuehua.welcome_5", title: "Child Play" },
  { id: "yuehua.welcome_6", title: "お気楽ジングル" },
  { id: "yuehua.welcome_7", title: "Clear Sky" },
  { id: "yuehua.welcome_8", title: "pop step!!" },
  { id: "yuehua.welcome_9", title: "Green Stage" },
] as const;

// 欢迎音走独立音效通道，避免覆盖玩家已在播放的维度背景音乐。
const WELCOME_PRESENTATION_DELAY_TICKS = 70;

function playRandomWelcomeSound(player: Player): void {
  const index = Math.floor(Math.random() * WELCOME_SOUNDS.length);
  const sound = WELCOME_SOUNDS[index];
  try {
    player.playSound(sound.id, { volume: 1, pitch: 1 });
  } catch (error) {
    console.warn(`播放进服欢迎音乐失败：${sound.id}`, error);
  }
}

/**
 * 注册玩家事件处理器
 */
export function registerPlayerEvents(): void {
  // 1.26.70 原生右键楼梯/半砖坐下
  registerBlockSitHandler();

  // 全版本（普通/Realms/BDS）同步记录 player.persistentId，不再仅依赖 BDS asyncPlayerJoin
  world.afterEvents.playerSpawn.subscribe((event) => {
    const { player } = event;
    if (isFakePlayer(player)) return;
    try {
      const pid = (player as unknown as { persistentId?: string }).persistentId;
      if (typeof pid === "string" && pid.trim().length > 0) {
        playerPersistentIdMap.set(player.name, pid.trim());
      }
    } catch {
      // ignore unsupported runtimes
    }
  });

  // 玩家欢迎事件（首次加入）
  world.afterEvents.playerSpawn.subscribe(async (event) => {
    const { player } = event;
    if (isFakePlayer(player)) return;
    if (!event.initialSpawn) return;
    await system.waitTicks(WELCOME_PRESENTATION_DELAY_TICKS);

    system.run(() => {
      const left = `${welcomeGlyphs[1]}${welcomeGlyphs[8]}${welcomeGlyphs[6]}${welcomeGlyphs[7]}${welcomeGlyphs[4]}${welcomeGlyphs[2]}`;
      const right = `${welcomeGlyphs[3]}${welcomeGlyphs[4]}${welcomeGlyphs[7]}${welcomeGlyphs[6]}${welcomeGlyphs[8]}${welcomeGlyphs[0]}`;
      const welcomeCharacter = welcomeCharacterGlyphs[Math.floor(Math.random() * welcomeCharacterGlyphs.length)];
      const serverName = (setting.getState("serverName") as string) || "服务器";

      // 先播放欢迎音，再用原生 onScreenDisplay.setTitle 同步显示标题与副标题，消除 titleraw runCommand
      playRandomWelcomeSound(player);
      player.onScreenDisplay.setTitle(
        { text: " " },
        {
          subtitle: {
            rawtext: [{ text: `${welcomeCharacter}\n\n\n\n${left} §d欢迎来到 ${right}\n§s${serverName}` }],
          },
          fadeInDuration: 10,
          stayDuration: 70,
          fadeOutDuration: 20,
        }
      );

      // 获取自定义的欢迎消息并处理换行符
      const welcomeMessageRaw = (setting.getState("welcomeMessage") as string) || "";
      const welcomeMessage = welcomeMessageRaw.replace(/\\n/g, "\n");

      if (welcomeMessage) {
        player.sendMessage(welcomeMessage);
      }

      system.runTimeout(() => {
        showJoinPopupAnnouncements(player);
      }, 40);
    });
  });

  // 玩家首次加入服务器初始化
  world.afterEvents.playerSpawn.subscribe((event) => {
    const { player } = event;
    if (isFakePlayer(player)) return;

    const isFirstJoin = player?.getDynamicProperty("isFirst");

    if (!isFirstJoin) {
      player?.setDynamicProperty("isFirst", true);
      player?.sendMessage(
        `§e欢迎你加入服务器！使用${BRANDING.MENU_ITEM_LABEL}可以快捷执行一些服务器操作，如果你丢失了菜单，可以在聊天栏里输入：${BRANDING.MENU_ITEM_LABEL}，然后点击功能：给予${BRANDING.MENU_ITEM_LABEL}即可。`
      );
      returnItemToPlayerOrDrop(player, new ItemStack("yuehua:sm", 1));
    }
  });

  // 玩家生成时设置显示名称
  world.afterEvents.playerSpawn.subscribe((e) => {
    const { player } = e;
    if (isFakePlayer(player)) return;

    const alias = playerSettings.getPlayerAlias(player);
    const nameColor = playerSettings.getPlayerNameColor(player);

    if (alias) {
      player.nameTag = `${nameColor}[${alias}] ${player.name}`;
    } else {
      player.nameTag = `${nameColor}${player.name}`;
    }
  });

  // 玩家死亡事件
  world.afterEvents.entityDie.subscribe((event) => {
    const { deadEntity } = event;
    if (deadEntity.typeId === "minecraft:player") {
      const player = deadEntity as Player;
      if (isFakePlayer(player)) return;
      const backToDeath = setting.getState("backToDeath") as boolean;

      // 只有在功能开启时才显示提示消息
      if (backToDeath) {
        player.sendMessage(
          `§e你死了，但你可以通过 §b${BRANDING.MENU_ITEM_LABEL} -> 其他功能 -> 回到上次死亡地点 §e来传送回上次死亡点。`
        );
      }

      const killedByOtherPlayer =
        event.damageSource.damagingEntity?.typeId === "minecraft:player" &&
        event.damageSource.damagingEntity.id !== player.id;

      if (
        !killedByOtherPlayer &&
        setting.getState("economy") === true &&
        setting.getState("deathGoldPenaltyEnabled") === true
      ) {
        const configuredAmount = Math.floor(Number(setting.getState("deathGoldPenaltyAmount")));
        if (Number.isFinite(configuredAmount) && configuredAmount > 0) {
          const allowNegativeBalance = setting.getState("deathGoldPenaltyAllowNegativeBalance") === true;
          const previousGold = economic.getWallet(player.name).gold;
          if (economic.removeGold(player.name, configuredAmount, "死亡金币惩罚", allowNegativeBalance)) {
            const currentGold = economic.getWallet(player.name).gold;
            const penaltyAmount = previousGold - currentGold;
            player.sendMessage(`§c死亡惩罚：扣除 §e${penaltyAmount} §c金币，当前余额 §e${currentGold}§c。`);
          }
        }
      }

      // 保存死亡地点（即使功能关闭也保存，以防以后开启时使用）
      deadEntity.setDynamicProperty(
        "lastDeath",
        JSON.stringify({
          location: deadEntity.location,
          dimension: deadEntity.dimension,
        })
      );
    }
  });

  // 使用物品事件（打开苦力怕菜单）
  world.afterEvents.itemUse.subscribe(async (event) => {
    const { itemStack, source } = event;
    if (itemStack.typeId.includes("yuehua:sm")) {
      const { openServerMenuForm } = await import("../../ui/forms/server");
      openServerMenuForm(source);
    }
  });
}

// 注册到事件中心
eventRegistry.register("player", registerPlayerEvents);
