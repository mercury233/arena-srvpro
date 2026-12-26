"use strict";

const { createHash } = require("node:crypto");

// The last character distinguishes the two single-duel rooms, not their seeds.
function createTrace(name) {
  if (!/^[DP]#[0-9a-f]{16}[ab]$/.test(name)) return null;
  return {
    seed: createHash("sha256").update(name.slice(0, -1)).digest("base64"),
    decks: {},
    actions: [],
  };
}

function createResultCache(config) {
  const maxEntries = config?.max_entries;
  const maxMiB = config?.max_mib;
  if (!Number.isSafeInteger(maxEntries) || maxEntries <= 0 ||
      !Number.isSafeInteger(maxMiB) || maxMiB <= 0) {
    throw new RangeError("modules.divergence_cache.max_entries and max_mib must be positive integers");
  }
  const maxBytes = maxMiB * 1024 * 1024;
  const results = new Map();
  let bytes = 0;

  function publish(room) {
    const trace = room.trace;
    if (!trace || results.has(room.name)) return;
    if (!trace.verified || !trace.winner) trace.error ||= "missing replay or result";
    const data = JSON.stringify(trace);
    const size = Buffer.byteLength(data);
    if (size > maxBytes) return;
    results.set(room.name, data);
    bytes += size;
    while (bytes > maxBytes || results.size > maxEntries) {
      const oldest = results.keys().next().value;
      bytes -= Buffer.byteLength(results.get(oldest));
      results.delete(oldest);
    }
  }

  return { publish, results };
}

module.exports = { createTrace, createResultCache };
