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
  return { exports: module.exports, source };
}

test("one-click preferences enforce admin-first priority over personal toggles", () => {
  const serverState = {
    enableTreeCutOneClick: true,
    enableDigOreOneClick: false,
    enableCropHarvestOneClick: true,
    enableCropPlantOneClick: true,
  };
  const { exports } = loadTsModule("scripts/features/one-click/one-click-preferences.ts", {
    setting: { getState: (k) => serverState[k] },
    Map,
  });

  const props = new Map();
  const player = {
    getDynamicProperty: (k) => props.get(k),
    setDynamicProperty: (k, v) => props.set(k, v),
  };

  // Defaults to enabled when server allows it
  assert.equal(exports.isOneClickEnabledForPlayer(player, "treeCut"), true);
  // Server disabled -> always false even if player explicitly enables it
  exports.setPlayerOneClickPreference(player, "digOre", true);
  assert.equal(exports.isOneClickEnabledForPlayer(player, "digOre"), false);

  // Player disables treeCut -> false while server stays enabled
  exports.setPlayerOneClickPreference(player, "treeCut", false);
  assert.equal(exports.isOneClickEnabledForPlayer(player, "treeCut"), false);

  // Player re-enables treeCut, then admin disables globally -> admin wins
  exports.setPlayerOneClickPreference(player, "treeCut", true);
  assert.equal(exports.isOneClickEnabledForPlayer(player, "treeCut"), true);
  serverState.enableTreeCutOneClick = false;
  assert.equal(exports.isOneClickEnabledForPlayer(player, "treeCut"), false);
});

test("tree.ts uses player one-click preference without restricting leaves to persistent_bit", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "scripts", "features", "one-click", "tree.ts"), "utf8");
  assert.doesNotMatch(src, /persistent_bit/);
  assert.match(src, /isOneClickEnabledForPlayer\(player, "treeCut"\)/);
});

test("drop cleanup broadcast uses clean [清理] tag instead of undefined other.note", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "scripts", "events", "handlers", "system.ts"), "utf8");
  assert.doesNotMatch(src, /other\.note/);
  assert.match(src, /\[清理\]/);
});
