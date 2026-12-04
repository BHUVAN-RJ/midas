// A small Sidekick for the Sidekicks in Claude run tests (founder, 2026-12-03): one handler per
// behaviour the connector must handle (a write, a refusal, a read, an op its schema refuses, a
// write with a new random key each run, a handler that throws).

export const TESTER_ID = "tester";

const TOOL_SCHEMA_ADD = {
  type: "object",
  additionalProperties: false,
  required: ["id", "title"],
  properties: { id: { type: "string" }, title: { type: "string" } },
};

const EMPTY_SCHEMA = { type: "object", additionalProperties: false, properties: {} };

export const TESTER_MANIFEST = {
  id: TESTER_ID,
  name: "Tester",
  icon: { symbol: "star", background: "#000000" },
  reads: [],
  types: {
    "item:": {
      $type: "tester.item",
      schema: {
        type: "object",
        required: ["title"],
        properties: { $type: { type: "string" }, title: { type: "string", minLength: 1 } },
      },
    },
  },
  agent: {
    description: "Keeps test items.",
    rules: ["Items are named as said."],
    notFor: ["Anything real."],
    examples: ["add apples"],
    tools: [
      { name: "tester.add", description: "Add an item.", inputSchema: TOOL_SCHEMA_ADD },
      { name: "tester.refuse", description: "Always refuses.", inputSchema: EMPTY_SCHEMA },
      { name: "tester.read", description: "Counts items.", inputSchema: EMPTY_SCHEMA },
      { name: "tester.bad", description: "Writes an item its schema refuses.", inputSchema: EMPTY_SCHEMA },
      { name: "tester.random", description: "Adds an item under a new random key.", inputSchema: EMPTY_SCHEMA },
      { name: "tester.throw", description: "Throws.", inputSchema: EMPTY_SCHEMA },
      { name: "tester.delete_all", description: "Deletes every item.", inputSchema: EMPTY_SCHEMA },
    ],
  },
};

export const TESTER_TOOLS = `
var MidasSidekickTools = (function makeTesterTools() {
  function recordKeys(records) {
    var keys = [];
    for (var index = 0; index < records.length; index += 1) {
      keys.push(records[index].key);
    }
    return keys;
  }
  function addItem(input) {
    return { ops: [{ op: 'set', key: 'item:' + input.id, value: { $type: 'tester.item', title: input.title } }], result: { text: input.title } };
  }
  function refuseAlways() {
    return { refused: 'not-today', result: { text: 'Not today' } };
  }
  function countItems(input, records) {
    return { ops: [], result: { text: records.length + ' items' } };
  }
  function writeBadItem() {
    return { ops: [{ op: 'set', key: 'item:bad', value: { $type: 'tester.item', title: '' } }], result: { text: 'bad' } };
  }
  function addRandomItem() {
    var key = 'item:' + Math.random().toString(36).slice(2, 12);
    return { ops: [{ op: 'set', key: key, value: { $type: 'tester.item', title: 'Random' } }], result: { text: 'Random' } };
  }
  function throwAlways() {
    throw new Error('boom');
  }
  function deleteAll(input, records) {
    var ops = [];
    for (var index = 0; index < records.length; index += 1) {
      ops.push({ op: 'delete', key: records[index].key });
    }
    return { ops: ops, result: { text: 'Deleted' } };
  }
  return {
    context: function testerContext(records) {
      return { keys: recordKeys(records) };
    },
    handlers: { add: addItem, refuse: refuseAlways, read: countItems, bad: writeBadItem, random: addRandomItem, throw: throwAlways, delete_all: deleteAll }
  };
})();
`;
