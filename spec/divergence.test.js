"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createTrace, createResultCache } = require("../divergence");
const defaults = require("../data/default_config.json").modules.divergence_cache;
const traceCache = createResultCache(defaults);
const { publish, results } = traceCache;
const fs = require("node:fs");
const vm = require("node:vm");
const ygopro = require("../ygopro");

function setupTrace(name) {
  const source = fs.readFileSync(require.resolve("../index.js"), "utf8");
  const players = [{ name: "C", pos: 0 }, { name: "O", pos: 1 }];
  const room = {
    name, trace: createTrace(name), dueling_players: players,
    duel_count: 0, hostinfo: { mode: 0 }, scores: {},
  };
  vm.runInNewContext(source.slice(source.indexOf('ygopro.stoc_follow("GAME_MSG"'), source.indexOf('// HTTP 管理接口')), {
    ygopro, getClientRoom: () => room, traceCache, Buffer,
    createHash: require("node:crypto").createHash,
  });
  const message = ygopro.stoc_follows[1].callback;
  const header = Buffer.concat([Buffer.alloc(32), Buffer.from(room.trace.seed, "base64")]);
  return { players, message, header, trace: room.trace };
}

test("challenger deck uses the recipient's counts and ignores spectator packets", () => {
  const { players, trace } = setupTrace("D#0000000000000010a");
  const challenger = players[1];
  challenger.name = "C";
  players[0].name = "O";
  const packet = Buffer.alloc(24);
  [3, 1, 12345678, 12345678, 8888, 5555].forEach((id, i) => packet.writeUInt32LE(id, i * 4));
  const update = ygopro.ctos_follows[2].callback;
  const count = ygopro.stoc_follows[9].callback;
  delete challenger.pos;
  update(packet, ygopro.decodePayload("CTOS", 2, packet), challenger);
  ygopro.stoc_follows[19].callback(null, { type: 1 }, challenger);
  const counts = Buffer.from([2, 0, 1, 0, 1, 0, 40, 0, 15, 0, 0, 0]);
  count(counts.subarray(0, 6), null, challenger);
  count(Buffer.alloc(12), null, challenger);
  assert.equal(trace.challengerDeck, undefined);
  count(counts, null, challenger);
  const digest = trace.decks.C;
  const spectator = { name: "C", pos: 7 };
  update(Buffer.alloc(8), { mainc: 0, sidec: 0 }, spectator);
  count(counts, null, spectator);
  assert.equal(trace.decks.C, digest);
  assert.deepEqual(Array.from(trace.challengerDeck.main), [12345678, 12345678]);
  const hash = bytes => require("node:crypto").createHash("sha256").update(bytes).digest("hex");
  assert.equal(trace.challengerDeck.extra, hash(packet.subarray(16, 20)));
  assert.equal(trace.challengerDeck.side, undefined);
  const noSide = Buffer.from(packet.subarray(0, 20));
  noSide.writeUInt32LE(0, 4);
  counts.writeUInt16LE(0, 4);
  for (const player of players) {
    update(noSide, ygopro.decodePayload("CTOS", 2, noSide), player);
    count(counts, null, player);
    assert.equal(trace.decks[player.name], digest);
  }
});

test("real protocol hooks trace reordered players, responses and the replay header", () => {
  const name = "D#0000000000000001a";
  const { players, message, header } = setupTrace(name);
  for (const player of players) {
    ygopro.ctos_follows[2].callback(Buffer.alloc(8), { mainc: 0, sidec: 0 }, player);
    ygopro.stoc_follows[9].callback(Buffer.alloc(12), null, player);
    message(Buffer.from([4, 1 - player.pos]), null, player);
  }
  ygopro.ctos_follows[1].callback(Buffer.from([0xab]), null, players[1]);
  message(Buffer.from([5, 0, 1]), null, players[0]);
  ygopro.stoc_follows[23].callback(header, null, players[0]);
  const data = JSON.parse(results.get(name));
  assert.equal(data.error, undefined);
  assert.equal(data.first, "O");
  assert.equal(data.winner, "O");
  assert.equal(data.verified, true);
  assert.deepEqual(data.actions, [["O", "ab", 0]]);
  assert.ok(data.decks.C);
  assert.equal(data.decks.C, data.decks.O);
});

test("a spectator's START cannot overwrite the first player", () => {
  const name = "D#0000000000000002a";
  const { players, message, header } = setupTrace(name);
  message(Buffer.from([4, 0]), null, players[0]);
  message(Buffer.from([4, 1]), null, players[1]);
  message(Buffer.from([4, 0x10]), null, { name: "spectator", pos: 7 });
  message(Buffer.from([5, 0, 1]), null, players[0]);
  ygopro.stoc_follows[23].callback(header, null, players[0]);
  assert.equal(JSON.parse(results.get(name)).first, "C");
});

for (const [reason, error] of [[3, "timeout"], [4, "disconnect"]]) {
  test(`a verified replay still reports a ${error}`, () => {
    const name = `D#000000000000000${reason}a`;
    const { players, message, header } = setupTrace(name);
    message(Buffer.from([4, 0]), null, players[0]);
    message(Buffer.from([5, 0, reason]), null, players[0]);
    ygopro.stoc_follows[23].callback(header, null, players[0]);
    const data = JSON.parse(results.get(name));
    assert.equal(data.verified, true);
    assert.equal(data.winner, "C");
    assert.equal(data.error, error);
  });
}

test("paired rooms use identical 32-byte seeds, ordinary rooms remain untracked", () => {
  const prefix = "D#0123456789abcdef";
  for (const name of ["M#123456789", "S#123", "S#D0123456789abcdea", "T#123", prefix + "x"])
    assert.equal(createTrace(name), null);
  const trace = createTrace(prefix + "a");
  const fixed = createTrace("P#0123456789abcdefa");
  assert.equal(fixed.seed, createTrace("P#0123456789abcdefb").seed);
  assert.notEqual(fixed.seed, trace.seed);
  assert.equal(createTrace("P#0123456789abcdefx"), null);
  assert.equal(Buffer.from(trace.seed, "base64").length, 32);
  assert.equal(trace.seed, createTrace(prefix + "b").seed);
  assert.notEqual(trace.seed, createTrace("D#1123456789abcdefa").seed);
  trace.winner = "C";
  trace.verified = true;
  publish({ name: prefix + "a", trace });
  publish({ name: prefix + "a", trace: createTrace(prefix + "a") });
  assert.deepEqual(JSON.parse(results.get(prefix + "a")), trace);
  publish({ name: prefix + "b", trace: createTrace(prefix + "b") });
  assert.ok(JSON.parse(results.get(prefix + "b")).error);
});

test("entry limit evicts the oldest trace first", () => {
  const cache = createResultCache({ ...defaults, max_entries: 2 });
  for (const name of ["a", "b", "c"]) {
    cache.publish({ name, trace: { verified: true, winner: "C" } });
  }
  assert.deepEqual([...cache.results.keys()], ["b", "c"]);
});

test("capacity counts UTF-8 bytes and skips oversized traces without flushing the cache", () => {
  const cache = createResultCache({ ...defaults, max_mib: 1 });
  const trace = { verified: true, winner: "C", first: "中".repeat(200000) };
  cache.publish({ name: "a", trace });
  cache.publish({ name: "b", trace });
  assert.deepEqual([...cache.results.keys()], ["b"]);
  cache.publish({ name: "c", trace: { ...trace, replay: "x".repeat(1024 * 1024) } });
  cache.publish({ name: "d", trace: { verified: true, winner: "C" } });
  assert.deepEqual([...cache.results.keys()], ["b", "d"]);
});

test("cache limits must be positive integers", () => {
  for (const key of ["max_entries", "max_mib"]) {
    for (const value of [0, -1, 1.5, "2", null]) {
      assert.throws(() => createResultCache({ ...defaults, [key]: value }), RangeError);
    }
  }
});
