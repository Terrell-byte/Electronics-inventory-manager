import { filterParts, partMatchesQuery } from "../frontend/search.js";

const parts = [
  {
    id: 153,
    name: "47µF electrolytic",
    value: "47uF 16V",
    notes: "kit pack",
    qty: 10,
    drawerNumber: "25",
    drawerLabel: "16V electrolytics",
  },
  {
    id: 161,
    name: "10Ω metal film",
    value: "10 ohm",
    notes: "1% 1/4W",
    qty: 20,
    drawerNumber: "33",
    drawerLabel: "resistors",
  },
  {
    id: 191,
    name: "4N35",
    value: "Everlight DIP-6",
    notes: "optocoupler",
    qty: 1,
    drawerNumber: "28",
    drawerLabel: "optocouplers",
  },
];

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

assert(filterParts(parts, "").length === 3, "empty query returns all");
assert(filterParts(parts, "   ").length === 3, "whitespace query returns all");
assert(filterParts(null, "4N35").length === 0, "non-array parts is empty");
assert(partMatchesQuery(parts[2], "4n35"), "name is case-insensitive");
assert(filterParts(parts, "4N35").map((p) => p.id).join() === "191", "name match");
assert(filterParts(parts, "47uf").map((p) => p.id).join() === "153", "value is case-insensitive");
assert(filterParts(parts, "kit pack").map((p) => p.id).join() === "153", "notes match");
assert(filterParts(parts, "#153").map((p) => p.id).join() === "153", "hash item id");
assert(filterParts(parts, "153").map((p) => p.id).join() === "153", "bare item id");
assert(filterParts(parts, "33").map((p) => p.id).join() === "161", "drawer number");
assert(filterParts(parts, "resistors").map((p) => p.id).join() === "161", "drawer label");
assert(filterParts(parts, "10Ω 33").map((p) => p.id).join() === "161", "AND tokens across fields");
assert(filterParts(parts, "4N35 resistor").length === 0, "AND rejects a partial match");
assert(filterParts(parts, "optocoupler").map((p) => p.id).join() === "191", "notes match optocoupler");

console.log("test_part_search: ok");
