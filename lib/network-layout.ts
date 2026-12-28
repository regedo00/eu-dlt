import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3";

// Forces, zoom, and drag follow the reference draft's d3 simulation.
// Nothing here stores a coordinate for a particular entity. A larger
// approved set uses the same forces inside whatever box the screen gives it.

export const ZOOM_MIN = 0.15;
export const ZOOM_MAX = 4;
export const ZOOM_MS = 400;
/** How far past the full fit the reader can zoom out. */
const ZOOM_FLOOR_RATIO = 0.85;
export const DRAG_ALPHA = 0.25;
export const RESIZE_ALPHA = 0.3;

const LINK_DISTANCE = 60;
const LINK_STRENGTH = 0.5;
const CHARGE_STRENGTH = -260;
const COLLIDE_PAD = 14;
const X_STRENGTH = 0.04;
const Y_STRENGTH = 0.05;

export type ForceNode = SimulationNodeDatum & {
  id: string;
  degree: number;
};

export type ForceLink = SimulationLinkDatum<ForceNode> & {
  id: string;
};

export function nodeRadius(degree: number): number {
  return 5 + Math.sqrt(Math.max(degree, 0)) * 3.2;
}

export const LABEL_SCREEN_DESKTOP = 13;
export const LABEL_SCREEN_NARROW = 11;

/** Screen-pixel label size. Narrow viewports stay near 11px; zoom does not change it. */
export function labelScreenSize(viewportWidth: number): number {
  return viewportWidth < 640 ? LABEL_SCREEN_NARROW : LABEL_SCREEN_DESKTOP;
}

/** Graph-unit font and halo. Dividing by zoom keeps the on-screen size constant. */
export function labelTextStyle(
  screenPx: number,
  zoom: number,
  selected: boolean,
): { fontSize: number; strokeWidth: number } {
  const scale = zoom > 0 ? zoom : 1;
  return {
    fontSize: (screenPx + (selected ? 2 : 0)) / scale,
    strokeWidth: (selected ? 8 : 3) / scale,
  };
}

export function parseLabelsParam(value: string | string[] | undefined): "auto" | "all" {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === "all" ? "all" : "auto";
}

export type LabelCandidate = {
  id: string;
  x: number;
  y: number;
  radius: number;
  name: string;
  degree: number;
  /**
   * Always drawn, even when the box overlaps another label.
   * Used for label-mode "all" and for the selected / hovered node.
   */
  priority: boolean;
  /** Direct search hit. Placed early, but skipped when the box overlaps one already kept. */
  searchMatch?: boolean;
  /** Linked to the selected node. Placed before the other labels, but never over one. */
  neighbor?: boolean;
  /** Drawn larger and bold, so its box is larger too. Always kept visible. */
  selected?: boolean;
  /** Pointer is over this node. Always kept visible. */
  hovered?: boolean;
};

type LabelBox = { x: number; y: number; w: number; h: number };

function boxesOverlap(left: LabelBox, right: LabelBox): boolean {
  return left.x < right.x + right.w && left.x + left.w > right.x && left.y < right.y + right.h && left.y + left.h > right.y;
}

/** True when two label candidates' boxes overlap at the given zoom. */
export function labelsOverlap(
  left: LabelCandidate,
  right: LabelCandidate,
  screenPx: number,
  zoom: number,
  pad = 4,
): boolean {
  return boxesOverlap(labelBox(left, screenPx, zoom, pad), labelBox(right, screenPx, zoom, pad));
}

/** Label box in graph units. Screen size stays constant because the font is divided by zoom. */
export function labelBox(node: LabelCandidate, screenPx: number, zoom: number, pad = 4): LabelBox {
  const scale = zoom > 0 ? zoom : 1;
  const font = labelTextStyle(screenPx, zoom, node.selected === true).fontSize;
  const width = Math.max(node.name.length, 1) * font * (node.selected ? 0.62 : 0.58);
  const height = font;
  const padGraph = pad / scale;
  return {
    x: node.x - width / 2 - padGraph,
    y: node.y + node.radius + 14 - font * 0.85 - padGraph,
    w: width + padGraph * 2,
    h: height + padGraph * 2,
  };
}

function isPinnedLabel(node: LabelCandidate): boolean {
  return node.selected === true || node.hovered === true;
}

/**
 * Sort key for collision-resolved labels. Higher wins: pinned (selected/hovered), then
 * direct search matches, then label-mode priority, then neighbours, then degree.
 */
export function labelPlacementRank(node: LabelCandidate): number {
  if (isPinnedLabel(node)) return 4;
  if (node.searchMatch === true) return 3;
  if (node.priority) return 2;
  if (node.neighbor === true) return 1;
  return 0;
}

/**
 * Greedy labels with deterministic collision avoidance.
 * Selected and hovered labels are always kept (they may overlap each other).
 * Other labels — including search matches — are kept only when their box is free,
 * preferring search matches, then priority / neighbours, then higher degree.
 */
export function placeLabels(
  nodes: readonly LabelCandidate[],
  screenPx: number,
  zoom: number,
  pad = 4,
): Set<string> {
  const byRank = (left: LabelCandidate, right: LabelCandidate) =>
    labelPlacementRank(right) - labelPlacementRank(left) ||
    right.degree - left.degree ||
    left.id.localeCompare(right.id);

  const pinned = nodes.filter(isPinnedLabel).sort(byRank);
  // label-mode "all" (and legacy priority-only callers): force-draw, may overlap.
  const forced = nodes
    .filter((node) => node.priority && !isPinnedLabel(node))
    .sort(byRank);
  const contested = nodes
    .filter((node) => !node.priority && !isPinnedLabel(node))
    .sort(byRank);

  const boxes: LabelBox[] = [];
  const ids = new Set<string>();

  for (const node of pinned) {
    ids.add(node.id);
    boxes.push(labelBox(node, screenPx, zoom, pad));
  }
  for (const node of forced) {
    ids.add(node.id);
    boxes.push(labelBox(node, screenPx, zoom, pad));
  }
  for (const node of contested) {
    const box = labelBox(node, screenPx, zoom, pad);
    if (boxes.some((other) => boxesOverlap(box, other))) continue;
    ids.add(node.id);
    boxes.push(box);
  }
  return ids;
}

/** True when both sets hold the same ids. */
export function sameIdSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

/** Zoom that fits the nodes in the viewport and centres the bounding box. Never zooms in past 1. When `shown` is passed, nodes whose id is not in it are ignored. */
export function fitView(
  nodes: readonly { id?: string; x?: number | null; y?: number | null; degree: number }[],
  width: number,
  height: number,
  pad = 36,
  shown?: ReadonlySet<string>,
): { k: number; cx: number; cy: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;
  for (const node of nodes) {
    if (shown && (node.id == null || !shown.has(node.id))) continue;
    if (typeof node.x !== "number" || typeof node.y !== "number") continue;
    if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) continue;
    const reach = nodeRadius(node.degree) + 18;
    minX = Math.min(minX, node.x - reach);
    maxX = Math.max(maxX, node.x + reach);
    minY = Math.min(minY, node.y - reach);
    maxY = Math.max(maxY, node.y + reach + 16);
    any = true;
  }
  if (!any || width < 2 || height < 2) return null;
  const innerW = Math.max(width - pad * 2, 1);
  const innerH = Math.max(height - pad * 2, 1);
  const k = Math.min(1, Math.max(ZOOM_MIN, Math.min(innerW / Math.max(maxX - minX, 1), innerH / Math.max(maxY - minY, 1))));
  return { k, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

/** Smallest zoom for a graph that fits at `fitK`: slightly past the full fit, never above it. */
export function zoomFloor(fitK: number): number {
  return Math.max(ZOOM_MIN, fitK * ZOOM_FLOOR_RATIO);
}

export type ScreenBox = { left: number; top: number; right: number; bottom: number };

/**
 * The part of the canvas a right-side panel leaves free, in canvas pixels. A panel beside,
 * below or above the canvas, or one that spans its whole width (a bottom sheet), takes nothing.
 */
export function unobstructedBox(canvas: ScreenBox, panel: ScreenBox | null): ScreenBox {
  const width = canvas.right - canvas.left;
  const box = { left: 0, top: 0, right: width, bottom: canvas.bottom - canvas.top };
  if (!panel) return box;
  const overlaps =
    panel.left < canvas.right && panel.right > canvas.left && panel.top < canvas.bottom && panel.bottom > canvas.top;
  const onTheRight = panel.left > canvas.left && panel.right >= canvas.right;
  return overlaps && onTheRight ? { ...box, right: panel.left - canvas.left } : box;
}

function axisShift(start: number, end: number, low: number, high: number): number {
  if (end - start > high - low) return (low + high) / 2 - (start + end) / 2;
  if (start < low) return low - start;
  if (end > high) return high - end;
  return 0;
}

/** Smallest screen-pixel move that brings `target` inside `box`. Zero when it already is. */
export function panIntoView(target: ScreenBox, box: ScreenBox): { dx: number; dy: number } {
  return {
    dx: axisShift(target.left, target.right, box.left, box.right),
    dy: axisShift(target.top, target.bottom, box.top, box.bottom),
  };
}

export function linkDegrees(
  ids: readonly string[],
  links: readonly { source: string; target: string }[],
): Map<string, number> {
  const counts = new Map(ids.map((id) => [id, 0]));
  for (const link of links) {
    if (!counts.has(link.source) || !counts.has(link.target) || link.source === link.target) continue;
    counts.set(link.source, (counts.get(link.source) ?? 0) + 1);
    counts.set(link.target, (counts.get(link.target) ?? 0) + 1);
  }
  return counts;
}

export function prepareNodes(
  ids: readonly string[],
  links: readonly { source: string; target: string }[],
): ForceNode[] {
  const degrees = linkDegrees(ids, links);
  return ids.map((id) => ({ id, degree: degrees.get(id) ?? 0 }));
}

export function createMapSimulation(
  nodes: ForceNode[],
  links: ForceLink[],
  width: number,
  height: number,
): Simulation<ForceNode, ForceLink> {
  return forceSimulation(nodes)
    .force(
      "link",
      forceLink<ForceNode, ForceLink>(links)
        .id((node) => node.id)
        .distance((link) => {
          const source = link.source as ForceNode;
          const target = link.target as ForceNode;
          return LINK_DISTANCE + nodeRadius(source.degree) + nodeRadius(target.degree);
        })
        .strength(LINK_STRENGTH),
    )
    .force("charge", forceManyBody<ForceNode>().strength(CHARGE_STRENGTH))
    .force("center", forceCenter(width / 2, height / 2))
    .force(
      "collide",
      forceCollide<ForceNode>().radius((node) => nodeRadius(node.degree) + COLLIDE_PAD),
    )
    .force("x", forceX<ForceNode>(width / 2).strength(X_STRENGTH))
    .force("y", forceY<ForceNode>(height / 2).strength(Y_STRENGTH));
}

/** Stops the d3 timer and advances ticks until the simulation is cool. tick() does not dispatch "end". */
export function settleSimulation(
  simulation: Simulation<ForceNode, ForceLink>,
  maxTicks = 400,
): number {
  simulation.stop();
  const min = simulation.alphaMin();
  let ticks = 0;
  while (ticks < maxTicks && !(simulation.alpha() < min)) {
    simulation.tick();
    ticks += 1;
  }
  return ticks;
}

export function recenterSimulation(
  simulation: Simulation<ForceNode, ForceLink>,
  width: number,
  height: number,
): void {
  simulation
    .force("center", forceCenter(width / 2, height / 2))
    .force("x", forceX<ForceNode>(width / 2).strength(X_STRENGTH))
    .force("y", forceY<ForceNode>(height / 2).strength(Y_STRENGTH))
    .alpha(RESIZE_ALPHA)
    .restart();
}

export function linkNode(end: ForceLink["source"]): ForceNode | null {
  return typeof end === "object" ? end : null;
}
