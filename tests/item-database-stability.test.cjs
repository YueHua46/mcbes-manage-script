const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function loadItemDatabaseModule() {
  const filename = path.join(__dirname, "..", "scripts", "features", "economic", "services", "item-database.ts");
  const source = fs.readFileSync(filename, "utf8").replace(/^import[\s\S]*?;\r?\n/gm, "");
  const output = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText;

  const module = { exports: {} };
  const globals = {
    module,
    exports: module.exports,
    console,
    Date,
    Number,
    Math,
    Object,
    Array,
    Set,
    Map,
    Promise,
    Error,
    ReferenceError,
    JSON,
    LocationInUnloadedChunkError: class LocationInUnloadedChunkError extends Error {},
    system: {
      run: () => 0,
      runInterval: () => 0,
      runTimeout: () => 0,
      clearRun: () => {},
    },
    world: {
      getAllPlayers: () => [],
      getDimension: () => ({ getEntities: () => [], getBlock: () => ({}) }),
      beforeEvents: {
        entityRemove: { subscribe: () => {} },
        playerLeave: { subscribe: () => {} },
      },
      afterEvents: {
        playerSpawn: { subscribe: () => {} },
      },
    },
    Database: class FakeDatabase {},
    isAdmin: () => false,
    SystemLog: { info: () => {}, warn: () => {}, error: () => {} },
    deserializeItemStack: (x) => x,
    serializeItemStack: (x) => x,
    getOnlineRealPlayerCount: () => 0,
    getOnlineRealPlayers: () => [],
    isScriptFakePlayerEntity: () => false,
  };

  vm.runInNewContext(output, globals, { filename });
  return { exports: module.exports, source };
}

function makeEntity(id, { index, indexTag, spawnTime } = {}) {
  const tags = [];
  if (indexTag !== undefined) tags.push(`pao_db_index:${indexTag}`);
  if (spawnTime !== undefined) tags.push(`spawntime:${spawnTime}`);
  return {
    id,
    getTags: () => tags,
    getDynamicProperty: (key) => (key === "paoDbIndex" ? index : undefined),
  };
}

test("getEntitySpawnTime parses spawntime tag with full 10-char prefix", () => {
  const { exports } = loadItemDatabaseModule();
  const ent = makeEntity("e1", { spawnTime: 1700000001234 });
  assert.equal(exports.getEntitySpawnTime(ent), 1700000001234);
  assert.equal(exports.getEntitySpawnTime(makeEntity("e2")), Number.MAX_SAFE_INTEGER);
});

test("orderDatabaseEntities prioritizes paoDbIndex even when entity 0 was respawned later", () => {
  const { exports } = loadItemDatabaseModule();
  const ent1 = makeEntity("ent-1", { index: 1, spawnTime: 1000 });
  const ent0Respawned = makeEntity("ent-0", { index: 0, spawnTime: 5000 });
  const ordered = exports.orderDatabaseEntities([ent1, ent0Respawned]);
  assert.deepEqual(
    Array.from(ordered, (e) => e.id),
    ["ent-0", "ent-1"]
  );
});

test("orderDatabaseEntities pushes duplicate paoDbIndex clones to the tail without shifting real indices", () => {
  const { exports } = loadItemDatabaseModule();
  const ent0Original = makeEntity("ent-0-orig", { index: 0, spawnTime: 1000 });
  const ent0Duplicate = makeEntity("ent-0-dup", { index: 0, spawnTime: 4000 });
  const ent1Original = makeEntity("ent-1-orig", { index: 1, spawnTime: 2000 });

  const ordered = exports.orderDatabaseEntities([ent1Original, ent0Duplicate, ent0Original]);
  assert.deepEqual(
    Array.from(ordered, (e) => e.id),
    ["ent-0-orig", "ent-1-orig", "ent-0-dup"]
  );
});

test("orderDatabaseEntities sorts legacy entities without paoDbIndex by spawntime ascending", () => {
  const { exports } = loadItemDatabaseModule();
  const newer = makeEntity("legacy-2", { spawnTime: 2000 });
  const older = makeEntity("legacy-1", { spawnTime: 1000 });
  const ordered = exports.orderDatabaseEntities([newer, older]);
  assert.deepEqual(
    Array.from(ordered, (e) => e.id),
    ["legacy-1", "legacy-2"]
  );
});

test("formatSlotRanges compresses contiguous slot sequences cleanly", () => {
  const { exports } = loadItemDatabaseModule();
  const range256To440 = Array.from({ length: 185 }, (_, i) => 256 + i);
  assert.equal(exports.formatSlotRanges(range256To440), "256~440");
  assert.equal(exports.formatSlotRanges([10, 5, 6, 7, 3, 6]), "3, 5~7, 10");
  assert.equal(exports.formatSlotRanges([422]), "422");
  assert.equal(exports.formatSlotRanges([]), "");
});

test("prepareDatabaseAnchorRegion waits for anchor chunk and settle ticks even when ticking area already exists", () => {
  const { source } = loadItemDatabaseModule();
  assert.match(source, /isAnchorChunkLoaded\(dimension\)/);
  assert.match(source, /waitTicks\(ANCHOR_ENTITY_SETTLE_TICKS\)/);
  assert.doesNotMatch(
    source,
    /if \(!world\.tickingAreaManager\.hasTickingArea\(TICKING_AREA_ID\)\) \{[\s\S]*?\}\s*return;/
  );
  assert.match(source, /#trimEmptyTrailingEntities\(\)/);
});
