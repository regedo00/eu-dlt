import assert from "node:assert/strict";
import test from "node:test";
import {
  createMapSimulation,
  fitView,
  labelBox,
  labelPlacementRank,
  labelScreenSize,
  labelTextStyle,
  labelsOverlap,
  nodeRadius,
  panIntoView,
  parseLabelsParam,
  placeLabels,
  prepareNodes,
  sameIdSet,
  settleSimulation,
  unobstructedBox,
  zoomFloor,
  ZOOM_MIN,
  type LabelCandidate,
} from "../lib/network-layout";

function candidate(id: string, x: number, degree: number, priority = false, name = id): LabelCandidate {
  return { id, x, y: 0, radius: 8, name, degree, priority };
}

/** Six-plus search hits stacked on a hub, the case that used to pile labels on /map. */
function denseSearchHub(count = 8): LabelCandidate[] {
  const matches = Array.from({ length: count }, (_, index): LabelCandidate => {
    // Cluster the first six on top of the hub; park the rest farther out so at
    // least one search hit can still win a free box after collision resolution.
    const clustered = index < 6;
    return {
      id: `hit${index}`,
      x: clustered ? index * 4 : 160 + (index - 6) * 80,
      y: clustered ? (index % 3) * 3 : 0,
      radius: 8,
      name: `Match Entity ${index}`,
      degree: count - index,
      priority: false,
      searchMatch: true,
    };
  });
  return [
    { ...candidate("hub", 0, 40, false, "Selected hub"), selected: true, priority: true },
    ...matches,
  ];
}

function visibleBoxesOverlap(nodes: readonly LabelCandidate[], placed: ReadonlySet<string>, zoom: number): boolean {
  const drawn = nodes.filter((node) => placed.has(node.id));
  for (let i = 0; i < drawn.length; i += 1) {
    for (let j = i + 1; j < drawn.length; j += 1) {
      const left = drawn[i]!;
      const right = drawn[j]!;
      // Pinned labels may overlap each other; everything else must stay clear.
      if ((left.selected || left.hovered) && (right.selected || right.hovered)) continue;
      if (labelsOverlap(left, right, 13, zoom)) return true;
    }
  }
  return false;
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

test("the zoom floor sits just past the full fit and never above it", () => {
  assert.equal(zoomFloor(1), 0.85);
  assert.ok(Math.abs(zoomFloor(0.5) - 0.425) < 1e-9);
  for (const fitK of [ZOOM_MIN, 0.16, 0.2, 0.4, 0.9, 1]) {
    assert.ok(zoomFloor(fitK) <= fitK, String(fitK));
    assert.ok(zoomFloor(fitK) >= ZOOM_MIN, String(fitK));
  }
});

test("the zoom floor does not clamp the fit on a narrow viewport", () => {
  for (const size of [600, 1576, 2000, 9000]) {
    const view = fitView(
      [
        { x: 0, y: 0, degree: 1 },
        { x: size, y: size, degree: 1 },
      ],
      358,
      520,
    );
    assert.ok(view);
    assert.ok(zoomFloor(view.k) <= view.k, String(size));
  }
});

// A selected hub with 60 neighbours around it, plus one busier node that is not linked to it.
function hubLabels(): LabelCandidate[] {
  const around = Array.from({ length: 60 }, (_, index): LabelCandidate => {
    const angle = (index / 60) * Math.PI * 2;
    const distance = 70 + (index % 4) * 30;
    return {
      id: `n${index}`,
      x: Math.cos(angle) * distance,
      y: Math.sin(angle) * distance,
      radius: 8,
      name: `Neighbour ${index}`,
      degree: 1 + (index % 7),
      priority: false,
      neighbor: true,
    };
  });
  return [
    { ...candidate("hub", 0, 60, true, "Selected hub"), neighbor: true, selected: true },
    ...around,
  ];
}

function overlaps(left: LabelCandidate, right: LabelCandidate, zoom: number): boolean {
  const a = labelBox(left, 13, zoom);
  const b = labelBox(right, 13, zoom);
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

test("neighbour labels of a selected hub overlap neither each other nor the hub", () => {
  const nodes = hubLabels();
  const counts = [0.5, 1, 3].map((zoom) => {
    const placed = placeLabels(nodes, 13, zoom);
    assert.equal(placed.has("hub"), true);
    const drawn = nodes.filter((node) => placed.has(node.id));
    for (const [index, left] of drawn.entries()) {
      for (const right of drawn.slice(index + 1)) {
        assert.equal(overlaps(left, right, zoom), false, `${left.id} ${right.id} at ${zoom}`);
      }
    }
    return placed.size;
  });
  assert.ok(counts[0]! < counts[1]! && counts[1]! < counts[2]!, counts.join(" "));
  assert.ok(counts[1]! < nodes.length);
});

test("neighbours rank by degree and ahead of a busier node that is not linked", () => {
  const near = (id: string, degree: number): LabelCandidate => ({ ...candidate(id, 0, degree), neighbor: true });
  const placed = placeLabels([candidate("stranger", 2, 50), near("small", 1), near("big", 9)], 13, 1);
  assert.deepEqual([...placed], ["big"]);
});

test("the selected and the hovered label are drawn even inside a crowd", () => {
  const nodes = hubLabels().map((node) =>
    node.id === "n1" ? { ...node, x: 2, y: 2, priority: true, hovered: true } : node,
  );
  const placed = placeLabels(nodes, 13, 0.5);
  assert.equal(placed.has("hub"), true);
  assert.equal(placed.has("n1"), true);
});

test("the selected label reserves the larger box it is drawn with", () => {
  const plain = labelBox(candidate("a", 0, 1, true, "European authority"), 13, 1);
  const picked = labelBox({ ...candidate("a", 0, 1, true, "European authority"), selected: true }, 13, 1);
  assert.ok(picked.w > plain.w);
  assert.ok(picked.h > plain.h);
});

test("dense hub search matches produce no overlapping visible label boxes", () => {
  const nodes = denseSearchHub(8);
  const placed = placeLabels(nodes, 13, 1);
  assert.equal(placed.has("hub"), true);
  assert.ok(placed.size >= 2);
  assert.ok(placed.size < nodes.length, "at least one overlapping search hit is hidden");
  assert.equal(visibleBoxesOverlap(nodes, placed, 1), false);
});

test("hovered, selected, and search-match labels beat lower-degree neighbours", () => {
  assert.ok(labelPlacementRank({ ...candidate("a", 0, 1), selected: true }) > labelPlacementRank({ ...candidate("b", 0, 1), searchMatch: true }));
  assert.ok(labelPlacementRank({ ...candidate("a", 0, 1), hovered: true }) > labelPlacementRank({ ...candidate("b", 0, 1), searchMatch: true }));
  assert.ok(labelPlacementRank({ ...candidate("a", 0, 1), searchMatch: true }) > labelPlacementRank({ ...candidate("b", 0, 99), neighbor: true }));
  assert.ok(labelPlacementRank({ ...candidate("a", 0, 1), searchMatch: true }) > labelPlacementRank(candidate("b", 0, 99)));

  const nodes: LabelCandidate[] = [
    { ...candidate("picked", 0, 2, true, "Picked"), selected: true },
    { ...candidate("hover", 1, 2, true, "Hover"), hovered: true },
    { ...candidate("hit", 2, 5, false, "Search hit"), searchMatch: true },
    { ...candidate("near", 3, 40, false, "Busy neighbour"), neighbor: true },
    candidate("quiet", 4, 1, false, "Quiet"),
  ];
  // All boxes collide at this spacing; only pinned labels are forced through.
  const placed = placeLabels(nodes, 13, 1);
  assert.equal(placed.has("picked"), true);
  assert.equal(placed.has("hover"), true);
  assert.equal(placed.has("hit"), false);
  assert.equal(placed.has("near"), false);
  assert.equal(placed.has("quiet"), false);

  // With room for one contested label, the search hit wins over the higher-degree neighbour.
  const spaced: LabelCandidate[] = [
    { ...candidate("picked", 0, 2, true, "Picked"), selected: true },
    { ...candidate("hit", 80, 5, false, "Search hit"), searchMatch: true },
    { ...candidate("near", 82, 40, false, "Busy neighbour"), neighbor: true },
  ];
  const room = placeLabels(spaced, 13, 1);
  assert.equal(room.has("picked"), true);
  assert.equal(room.has("hit"), true);
  assert.equal(room.has("near"), false);
});

test("zooming in reveals a search-match label that overlapped at the default view", () => {
  const nodes: LabelCandidate[] = [
    { ...candidate("hub", 0, 20, true, "Hub"), selected: true },
    { ...candidate("near", 30, 4, false, "Near"), searchMatch: true },
    { ...candidate("far", 200, 3, false, "Far"), searchMatch: true },
  ];
  const atFit = placeLabels(nodes, 13, 1);
  assert.equal(atFit.has("hub"), true);
  assert.equal(atFit.has("near"), false);
  assert.equal(atFit.has("far"), true);
  assert.equal(visibleBoxesOverlap(nodes, atFit, 1), false);

  const zoomed = placeLabels(nodes, 13, 3);
  assert.equal(zoomed.has("hub"), true);
  assert.equal(zoomed.has("near"), true);
  assert.equal(zoomed.has("far"), true);
  assert.equal(visibleBoxesOverlap(nodes, zoomed, 3), false);
});

const canvas = { left: 100, top: 50, right: 1100, bottom: 750 };

test("only a panel over the right side of the canvas narrows the free box", () => {
  const full = { left: 0, top: 0, right: 1000, bottom: 700 };
  assert.deepEqual(unobstructedBox(canvas, null), full);
  assert.deepEqual(unobstructedBox(canvas, { left: 716, top: 50, right: 1100, bottom: 750 }), { ...full, right: 616 });
  // Beside the canvas, as in the desktop grid.
  assert.deepEqual(unobstructedBox(canvas, { left: 1112, top: 50, right: 1496, bottom: 750 }), full);
  // Stacked below it, and a full-width bottom sheet over it.
  assert.deepEqual(unobstructedBox(canvas, { left: 100, top: 762, right: 1100, bottom: 1200 }), full);
  assert.deepEqual(unobstructedBox(canvas, { left: 100, top: 500, right: 1100, bottom: 750 }), full);
});

test("a node is panned into view only when it is cropped or behind the panel", () => {
  const around = (x: number, y: number) => ({ left: x - 40, top: y - 20, right: x + 40, bottom: y + 30 });
  const open = unobstructedBox(canvas, { left: 716, top: 50, right: 1100, bottom: 750 });
  assert.deepEqual(panIntoView(around(300, 300), open), { dx: 0, dy: 0 });
  assert.deepEqual(panIntoView(around(800, 300), open), { dx: 616 - 840, dy: 0 });
  assert.deepEqual(panIntoView(around(800, 300), unobstructedBox(canvas, null)), { dx: 0, dy: 0 });
  assert.deepEqual(panIntoView(around(10, 300), open), { dx: 30, dy: 0 });
  assert.deepEqual(panIntoView(around(300, 5), open), { dx: 0, dy: 15 });
  assert.deepEqual(panIntoView(around(300, 690), open), { dx: 0, dy: -20 });
  // A label wider than the free box is centred in it.
  assert.deepEqual(panIntoView({ left: 0, top: 100, right: 800, bottom: 150 }, open), { dx: 308 - 400, dy: 0 });
});
