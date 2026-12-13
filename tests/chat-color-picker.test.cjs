const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function loadTsModule(relativePath, globals) {
  const filename = path.join(__dirname, "..", relativePath);
  const source = fs.readFileSync(filename, "utf8").replace(/^import[\s\S]*?;\r?\n/gm, "");
  const output = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText;

  const module = { exports: {} };
  vm.runInNewContext(output, { module, exports: module.exports, ...globals }, { filename });
  return module.exports;
}

test("formatColorCodeLabel and getPlainColorName handle single and composite Minecraft color codes", () => {
  const playerSettings = loadTsModule("scripts/features/player/services/player-settings.ts", {
    hudBroker: {},
    namePrefixMap: {},
    Object,
  });

  assert.equal(playerSettings.formatColorCodeLabel("§3"), "§3深青色§r");
  assert.equal(playerSettings.formatColorCodeLabel("§f§e"), "§e黄色§r");
  assert.equal(playerSettings.getPlainColorName("§f§e"), "黄色");
  assert.equal(playerSettings.formatColorCodeLabel(""), "默认");
});

test("buildColorDropdownChoices uses plain DDUI-safe labels without raw § codes and normalizes composite values", () => {
  const playerSettings = loadTsModule("scripts/features/player/services/player-settings.ts", {
    hudBroker: {},
    namePrefixMap: {},
    Object,
  });

  const picker = loadTsModule("scripts/ui/components/chat-color-picker.ts", {
    CHAT_COLOR_PALETTE: playerSettings.CHAT_COLOR_PALETTE,
    extractEffectiveColorCode: playerSettings.extractEffectiveColorCode,
    formatColorCodeLabel: playerSettings.formatColorCodeLabel,
    getPlainColorName: playerSettings.getPlainColorName,
    ModalFormData: class {},
    openDialogForm: () => {},
    getDduiCapabilities: async () => null,
    safeCloseDduiForm: () => {},
    setting: { getState: () => "§f", setState: () => {} },
    PlayerSetting: {},
    nameDisplay: { forceUpdatePlayerNameDisplay: () => {} },
    formatPlayerChatLine: () => "",
    Object,
    Array,
    Math,
    Number,
    String,
    Boolean,
  });

  const serverRes = picker.buildColorDropdownChoices("§3");
  assert.equal(serverRes.choices[serverRes.defaultIndex].code, "§3");
  assert.equal(serverRes.choices[serverRes.defaultIndex].label, "深青色");
  for (const choice of serverRes.choices) {
    assert.doesNotMatch(choice.label, /§/);
  }

  const compositeRes = picker.buildColorDropdownChoices("§f§e");
  assert.equal(compositeRes.choices[compositeRes.defaultIndex].code, "§e");
  assert.equal(compositeRes.choices[compositeRes.defaultIndex].label, "黄色");

  const playerInherit = picker.buildColorDropdownChoices(undefined, {
    includeInheritOption: true,
    serverFallbackCode: "§b",
  });
  assert.equal(playerInherit.defaultIndex, 0);
  assert.equal(playerInherit.choices[0].code, "");
  assert.equal(playerInherit.choices[0].label, "跟随服务器默认（当前: 青色）");
  assert.doesNotMatch(playerInherit.choices[0].label, /§/);
});

test("legacy default §f nameColor does not override server default until player explicitly customizes it", () => {
  const playerSettings = loadTsModule("scripts/features/player/services/player-settings.ts", {
    hudBroker: {},
    namePrefixMap: {},
    Object,
  });
  const service = playerSettings.default;

  const props = new Map([["nameColor", "§f"]]);
  const player = {
    getDynamicProperty: (k) => props.get(k),
    setDynamicProperty: (k, v) => props.set(k, v),
  };

  // Legacy default "§f" without nameColorCustomized flag -> inherits server default
  assert.equal(service.getPlayerCustomNameColor(player), undefined);

  // Explicit choice of white -> overrides server default
  assert.equal(service.setPlayerNameColor(player, "§f"), true);
  assert.equal(service.getPlayerCustomNameColor(player), "§f");

  // Clearing returns back to server default
  service.clearPlayerNameColor(player);
  assert.equal(service.getPlayerCustomNameColor(player), undefined);
});
