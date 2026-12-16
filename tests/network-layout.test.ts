import assert from "node:assert/strict";
import test from "node:test";
import {
  createMapSimulation,
  fitView,
  labelScreenSize,
  labelTextStyle,
  nodeRadius,
  parseLabelsParam,
  placeLabels,
  prepareNodes,
  sameIdSet,
  settleSimulation,
  ZOOM_MIN,
  type LabelCandidate,
} from "../lib/network-layout";

function candidate(id: string, x: number, degree: number, priority = false, name = id): LabelCandidate {
  return { id, x, y: 0, radius: 8, name, degree, priority };
}

test("auto labels keep the highest degree and skip a colliding neighbour", () => {
  const placed = placeLabels(
    [candidate("hub", 0, 20, false, "Hub"), candidate("near", 4, 1, false, "Near")],
    13,
    1,
  );
  assert.equal(placed.has("hub"), true);
  assert.equal(placed.has("near"), false);
});

test("priority labels stay visible even when they overlap each other", () => {
  const placed = placeLabels(
    [candidate("hub", 0, 20, true, "Hub"), candidate("picked", 4, 1, true, "Picked")],
    13,
    1,
  );
  assert.equal(placed.has("hub"), true);
  assert.equal(placed.has("picked"), true);
});

test("zooming in frees space for a label that overlapped at the default view", () => {
  const nodes = [candidate("hub", 0, 20, false, "Hub"), candidate("near", 30, 1, false, "Near")];
  assert.equal(placeLabels(nodes, 13, 1).has("near"), false);
  assert.equal(placeLabels(nodes, 13, 3).has("near"), true);
});

test("label size stays 11px on a narrow screen and the URL only opts into all", () => {
  assert.equal(labelScreenSize(390), 11);
  assert.equal(labelScreenSize(1440), 13);
  assert.equal(parseLabelsParam("all"), "all");
  assert.equal(parseLabelsParam(["all"]), "all");
  assert.equal(parseLabelsParam("auto"), "auto");
  assert.equal(parseLabelsParam(undefined), "auto");
});

test("the fitted view centres the graph and does not zoom in past 1", () => {
  const wide = fitView(
    [
      { x: 0, y: 0, degree: 1 },
      { x: 800, y: 0, degree: 1 },
    ],
    400,
    400,
  );
  assert.ok(wide);
  assert.ok(wide.k < 1);
  assert.equal(wide.cx, 400);
  const small = fitView([{ x: 10, y: 10, degree: 1 }], 800, 600);
  assert.equal(small?.k, 1);
});

test("test_settle_simulation_cools_without_timer", () => {
  const ids = Array.from({ length: 12 }, (_, index) => `n${index}`);
  const pairs: { source: string; target: string }[] = [];
  for (let index = 0; index < ids.length; index += 1) {
    pairs.push({ source: ids[index]!, target: ids[(index + 1) % ids.length]! });
  }
  pairs.push({ source: ids[0]!, target: ids[4]! });
  pairs.push({ source: ids[1]!, target: ids[7]! });
  pairs.push({ source: ids[2]!, target: ids[9]! });
  const nodes = prepareNodes(ids, pairs);
  const links = pairs.map((pair, index) => ({ id: `l${index}`, ...pair }));
  const simulation = createMapSimulation(nodes, links, 800, 600);
  let ended = 0;
  simulation.on("end", () => {
    ended += 1;
  });
  const ticks = settleSimulation(simulation);
  assert.ok(ticks > 0);
  assert.ok(simulation.alpha() < simulation.alphaMin());
  for (const node of nodes) {
    assert.equal(Number.isFinite(node.x), true);
    assert.equal(Number.isFinite(node.y), true);
  }
  assert.equal(settleSimulation(simulation), 0);
  assert.equal(ended, 0);
});

test("test_fit_view_fits_a_phone_box", () => {
  const nodes = [
    { x: 0, y: 0, degree: 1 },
    { x: 1576, y: 1569, degree: 1 },
  ];
  const view = fitView(nodes, 390, 520);
  assert.ok(view);
  assert.ok(view.k >= ZOOM_MIN);
  let minX = Infinity;
  let maxX = -Infinity;
  for (const node of nodes) {
    const reach = nodeRadius(node.degree) + 18;
    minX = Math.min(minX, node.x - reach);
    maxX = Math.max(maxX, node.x + reach);
  }
  assert.ok((maxX - minX) * view.k <= 390 - 72);
});

test("test_fit_view_ignores_hidden_nodes", () => {
  const nodes = [
    { id: "a", x: 100, y: 100, degree: 1 },
    { id: "b", x: 140, y: 110, degree: 1 },
    { id: "c", x: 120, y: 150, degree: 1 },
    { id: "far", x: 3000, y: 3000, degree: 1 },
  ];
  const shown = new Set(["a", "b", "c"]);
  const fitted = fitView(nodes, 800, 600, 36, shown);
  assert.ok(fitted);
  assert.equal(fitted.k, 1);
  assert.ok(fitted.cx > 90 && fitted.cx < 180);
  assert.ok(fitted.cy > 90 && fitted.cy < 220);
  const all = fitView(nodes, 800, 600);
  assert.ok(all);
  assert.ok(all.k < 1);
});

test("test_same_id_set", () => {
  assert.equal(sameIdSet(new Set(["a", "b"]), new Set(["b", "a"])), true);
  assert.equal(sameIdSet(new Set(["a"]), new Set(["a", "b"])), false);
  assert.equal(sameIdSet(new Set(["a", "b"]), new Set(["a", "c"])), false);
  assert.equal(sameIdSet(new Set<string>(), new Set<string>()), true);
});

test("test_label_text_style", () => {
  const selected = labelTextStyle(13, 2, true);
  assert.equal(selected.fontSize, (13 + 2) / 2);
  assert.equal(selected.strokeWidth, 8 / 2);
  const other = labelTextStyle(13, 2, false);
  assert.equal(other.fontSize, 13 / 2);
  assert.equal(other.strokeWidth, 3 / 2);
  const frozen = labelTextStyle(13, 0, false);
  assert.equal(frozen.fontSize, 13);
  assert.equal(frozen.strokeWidth, 3);
  const narrow = labelTextStyle(11, 2, false);
  assert.equal(narrow.fontSize, 11 / 2);
  assert.equal(narrow.strokeWidth, 3 / 2);
});

test("test_moved_node_changes_label_placement", () => {
  const close = placeLabels(
    [candidate("hub", 0, 20, false, "Hub"), candidate("other", 4, 1, false, "Other")],
    13,
    1,
  );
  assert.equal(close.has("hub"), true);
  assert.equal(close.has("other"), false);
  const moved = placeLabels(
    [candidate("hub", 0, 20, false, "Hub"), candidate("other", 200, 1, false, "Other")],
    13,
    1,
  );
  assert.equal(moved.has("other"), true);
});
