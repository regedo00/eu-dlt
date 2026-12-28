"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { drag, select, zoom, zoomIdentity, zoomTransform, type Simulation, type ZoomBehavior } from "d3";
import { FlagClaim } from "@/components/public-submission-dialog";
import { useMessages } from "@/components/messages-provider";
import { fill } from "@/lib/messages";
import { Button } from "@/components/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  entityMetaLine,
  httpUrl,
  kindColor,
  kindLabel,
  kindsIn,
  initialShownEntity,
  linkDate,
  matchingNodeIds,
  nodeDetail,
  nodeShown,
  orderedLinks,
  parseThemeParam,
  sourceChipText,
  sourcesForNode,
  hasThemeFilter,
  themeParam,
  themesIn,
  type NetworkGraph,
  type NetworkSource,
} from "@/lib/network";
import { legalStateLabel } from "@/lib/console-labels";
import {
  createMapSimulation,
  DRAG_ALPHA,
  linkDegrees,
  linkNode,
  fitView,
  labelBox,
  labelScreenSize,
  labelTextStyle,
  nodeRadius,
  panIntoView,
  parseLabelsParam,
  placeLabels,
  prepareNodes,
  recenterSimulation,
  sameIdSet,
  settleSimulation,
  unobstructedBox,
  zoomFloor,
  type LabelCandidate,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_MS,
  type ForceLink,
  type ForceNode,
  type ScreenBox,
} from "@/lib/network-layout";
import { cn } from "@/lib/utils";

type MapModel = {
  byId: Map<string, ForceNode>;
  linkById: Map<string, ForceLink>;
  zoom: string;
};

function zoomDuration(): number {
  if (typeof window === "undefined") return ZOOM_MS;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ZOOM_MS;
}

/** Breathing room, in screen pixels, around a node that is panned into view. */
const PAN_MARGIN = 12;

/** The canvas area the detail panel leaves free. Today the panel sits beside or below the canvas. */
function freeBox(svg: SVGSVGElement): ScreenBox {
  const panel = document.getElementById("map-detail");
  return unobstructedBox(svg.getBoundingClientRect(), panel?.getBoundingClientRect() ?? null);
}

function applyPositions(model: MapModel | null, layer: SVGGElement | null) {
  if (!model || !layer) return;
  if (model.zoom !== "" && layer.getAttribute("transform") !== model.zoom) {
    layer.setAttribute("transform", model.zoom);
  }
  for (const el of layer.querySelectorAll<SVGGElement>("[data-id]")) {
    const node = model.byId.get(el.dataset.id ?? "");
    if (!node || node.x == null || node.y == null) continue;
    el.setAttribute("transform", `translate(${node.x},${node.y})`);
  }
  for (const el of layer.querySelectorAll<SVGTextElement>("[data-label]")) {
    const node = model.byId.get(el.dataset.label ?? "");
    if (!node || node.x == null || node.y == null) continue;
    el.setAttribute("transform", `translate(${node.x},${node.y})`);
  }
  for (const el of layer.querySelectorAll<SVGLineElement>("[data-link]")) {
    const link = model.linkById.get(el.dataset.link ?? "");
    if (!link) continue;
    const source = linkNode(link.source);
    const target = linkNode(link.target);
    if (!source || !target || source.x == null || source.y == null || target.x == null || target.y == null) {
      continue;
    }
    el.setAttribute("x1", String(source.x));
    el.setAttribute("y1", String(source.y));
    el.setAttribute("x2", String(target.x));
    el.setAttribute("y2", String(target.y));
  }
}

export function NetworkMap({
  graph,
  notice,
  initialSelected = null,
  initialThemes = [],
  initialLabelMode = "auto",
  variant = "full",
}: {
  graph: NetworkGraph;
  notice: string;
  initialSelected?: string | null;
  initialThemes?: string[];
  initialLabelMode?: "auto" | "all";
  variant?: "full" | "embedded";
}) {
  const copy = useMessages().map;
  const kinds = useMemo(() => kindsIn(graph), [graph]);
  const degrees = useMemo(
    () => linkDegrees(
      graph.nodes.map((node) => node.id),
      graph.links,
    ),
    [graph],
  );
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(initialSelected);
  const [active, setActive] = useState<string[]>(() => kinds.map((item) => item.kind));
  const [pickedThemes, setPickedThemes] = useState<string[]>(initialThemes);
  const [filtersOpen, setFiltersOpen] = useState(initialThemes.length > 0);
  const [labelMode, setLabelMode] = useState<"auto" | "all">(initialLabelMode);
  const [placedIds, setPlacedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [zoomK, setZoomK] = useState(1);
  const [minK, setMinK] = useState(ZOOM_MIN);
  const [screenPx, setScreenPx] = useState(13);
  const [hovered, setHovered] = useState<string | null>(null);
  const [touchHint, setTouchHint] = useState(false);
  const [hintShown, setHintShown] = useState(true);
  const chooseRef = useRef<(id: string | null) => void>(() => {});
  const applyThemesRef = useRef<(themes: string[]) => void>(() => {});
  const selectedRef = useRef<string | null>(initialSelected);
  const returnFocus = useRef<HTMLElement | SVGElement | null>(null);
  const themeGroups = useMemo(() => themesIn(graph), [graph]);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const layerRef = useRef<SVGGElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);
  const modelRef = useRef<MapModel | null>(null);
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const dragMoved = useRef(false);
  const centerRequest = useRef<string | null>(initialSelected);
  /** Entity the URL centred the view on, until the reader or a fit moves the view. */
  const centeredOn = useRef<string | null>(null);
  const centerOnRef = useRef<(id: string) => void>(() => {});
  const simAlpha = useRef(1);
  const applyFromUrlRef = useRef<() => void>(() => {});
  const recomputeLabelsRef = useRef<() => void>(() => {});
  const fitGraphRef = useRef<(animate?: boolean) => void>(() => {});
  const updateZoomFloorRef = useRef<() => void>(() => {});
  const hintTimer = useRef<number | null>(null);
  const userMoved = useRef(false);
  const zoomKRef = useRef(1);
  const activeSet = useMemo(() => new Set(active), [active]);
  const themeSet = useMemo(() => new Set(pickedThemes), [pickedThemes]);
  const matched = useMemo(
    () => matchingNodeIds(graph, query, activeSet, themeSet),
    [graph, query, activeSet, themeSet],
  );
  const shown = useMemo(() => {
    const ids = new Set<string>();
    for (const node of graph.nodes) if (nodeShown(node, activeSet, themeSet)) ids.add(node.id);
    return ids;
  }, [graph, activeSet, themeSet]);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const shownLinks = useMemo(
    () => graph.links.filter((link) => shown.has(link.source) && shown.has(link.target)).length,
    [graph.links, shown],
  );
  const filtering = shown.size !== graph.nodes.length || shownLinks !== graph.links.length;

  useLayoutEffect(() => {
    const svgNode = svgRef.current;
    const layerNode = layerRef.current;
    if (!svgNode || !layerNode || graph.nodes.length === 0) return;
    const svg: SVGSVGElement = svgNode;
    const layer: SVGGElement = layerNode;

    const nodes = prepareNodes(
      graph.nodes.map((node) => node.id),
      graph.links,
    );
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const links: ForceLink[] = graph.links.map((link) => ({
      id: link.id,
      source: link.source,
      target: link.target,
    }));
    const linkById = new Map(links.map((link) => [link.id, link]));
    let simulation: Simulation<ForceNode, ForceLink> | null = null;
    let width = 0;
    let height = 0;
    const model: MapModel = { byId, linkById, zoom: "" };
    let lastLabelMs = 0;

    function paint() {
      simAlpha.current = simulation?.alpha() ?? simAlpha.current;
      applyPositions(modelRef.current, layer);
      if (!simulation || simulation.alpha() < simulation.alphaMin()) return;
      const now = performance.now();
      if (now - lastLabelMs < 200) return;
      lastLabelMs = now;
      recomputeLabelsRef.current();
    }

    function bindDrag() {
      if (!simulation) return;
      if (window.matchMedia("(pointer: coarse)").matches) return;
      const running = simulation;
      for (const el of layer.querySelectorAll<SVGGElement>("[data-id]")) {
        const node = byId.get(el.dataset.id ?? "");
        if (!node) continue;
        let originX = 0;
        let originY = 0;
        select(el)
          .datum(node)
          .call(
            drag<SVGGElement, ForceNode>()
              .clickDistance(4)
              .on("start", (event, datum) => {
                userMoved.current = true;
                dragMoved.current = false;
                originX = event.x;
                originY = event.y;
                if (!event.active) running.alphaTarget(DRAG_ALPHA).restart();
                datum.fx = datum.x;
                datum.fy = datum.y;
              })
              .on("drag", (event, datum) => {
                if (Math.hypot(event.x - originX, event.y - originY) > 4) dragMoved.current = true;
                datum.fx = event.x;
                datum.fy = event.y;
              })
              .on("end", (event, datum) => {
                if (!event.active) running.alphaTarget(0);
                datum.fx = null;
                datum.fy = null;
                if (dragMoved.current) {
                  window.setTimeout(() => {
                    dragMoved.current = false;
                  }, 0);
                }
                recomputeLabelsRef.current();
              }),
          );
      }
    }

    function bindZoom() {
      const behavior = zoom<SVGSVGElement, unknown>()
        .scaleExtent([ZOOM_MIN, ZOOM_MAX])
        .filter((event) => {
          const touches = (event as TouchEvent).touches;
          if (touches) return touches.length >= 2;
          const target = event.target;
          if (event.type !== "wheel" && target instanceof Element && target.closest("[data-id]")) return false;
          const mouse = event as MouseEvent;
          return (!mouse.ctrlKey || event.type === "wheel") && !mouse.button;
        })
        .on("start", (event) => {
          if (event.sourceEvent) userMoved.current = true;
          const touches = (event.sourceEvent as TouchEvent | null)?.touches;
          if (touches && touches.length >= 2) dismissTouchHint();
        })
        .on("zoom", (event) => {
          const scale = event.transform.k || 1;
          zoomKRef.current = scale;
          model.zoom = event.transform.toString();
          layer.setAttribute("transform", model.zoom);
          const px = labelScreenSize(svg.clientWidth);
          const selectedId = selectedRef.current;
          for (const text of layer.querySelectorAll<SVGTextElement>("text[data-label]")) {
            const style = labelTextStyle(px, scale, text.dataset.label === selectedId);
            text.setAttribute("font-size", String(style.fontSize));
            text.setAttribute("stroke-width", String(style.strokeWidth));
          }
        })
        .on("end", () => {
          updateZoomFloorRef.current();
          recomputeLabelsRef.current();
        });
      zoomRef.current = behavior;
      select(svg).call(behavior);
    }

    function start(boxWidth: number, boxHeight: number) {
      if (simulation) return;
      width = boxWidth;
      height = boxHeight;
      simulation = createMapSimulation(nodes, links, boxWidth, boxHeight);
      settleSimulation(simulation);
      modelRef.current = model;
      simulation.on("tick", paint);
      simulation.on("end", () => {
        updateZoomFloorRef.current();
        recomputeLabelsRef.current();
        if (centerRequest.current || userMoved.current) return;
        // The layout can still drift after a deep link was centred. Follow it, do not zoom out.
        if (centeredOn.current) centerOnRef.current(centeredOn.current);
        else fitGraphRef.current();
      });
      bindDrag();
      bindZoom();
      paint();
      updateZoomFloorRef.current();
      if (!centerRequest.current) fitGraphRef.current(false);
      recomputeLabelsRef.current();
    }

    if (svg.clientWidth >= 2 && svg.clientHeight >= 2) start(svg.clientWidth, svg.clientHeight);

    const observer = new ResizeObserver(() => {
      const nextWidth = svg.clientWidth;
      const nextHeight = svg.clientHeight;
      if (nextWidth < 2 || nextHeight < 2) return;
      if (!simulation) {
        start(nextWidth, nextHeight);
        return;
      }
      if (Math.round(nextWidth) === Math.round(width) && Math.round(nextHeight) === Math.round(height)) return;
      width = nextWidth;
      height = nextHeight;
      recenterSimulation(simulation, nextWidth, nextHeight);
      updateZoomFloorRef.current();
      recomputeLabelsRef.current();
    });
    observer.observe(svg);

    return () => {
      observer.disconnect();
      simulation?.stop();
      select(svg).interrupt();
      select(svg).on(".zoom", null);
      modelRef.current = null;
      zoomRef.current = null;
    };
  }, [graph]);

  useLayoutEffect(() => {
    applyPositions(modelRef.current, layerRef.current);
  });

  useEffect(() => {
    setCanFullscreen(document.fullscreenEnabled === true);
    const coarse = window.matchMedia("(pointer: coarse)");
    const applyHint = () => setTouchHint(coarse.matches);
    applyHint();
    coarse.addEventListener("change", applyHint);
    const onChange = () => setFullscreen(document.fullscreenElement === frameRef.current);
    const openFilters = () => setFiltersOpen(true);
    document.addEventListener("fullscreenchange", onChange);
    const onSetThemes = (event: Event) => {
      const themes = (event as CustomEvent<{ themes?: string[] }>).detail?.themes;
      applyThemesRef.current(Array.isArray(themes) ? themes : []);
      if (Array.isArray(themes) && themes.length > 0) setFiltersOpen(true);
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document.getElementById("map")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    };
    const onPop = () => applyFromUrlRef.current();
    window.addEventListener("dlt-open-filters", openFilters);
    window.addEventListener("dlt-set-themes", onSetThemes);
    window.addEventListener("popstate", onPop);
    if (window.location.hash === "#search") document.getElementById("map-search")?.focus();
    if (window.location.hash === "#map-filters") setFiltersOpen(true);
    return () => {
      coarse.removeEventListener("change", applyHint);
      document.removeEventListener("fullscreenchange", onChange);
      window.removeEventListener("dlt-open-filters", openFilters);
      window.removeEventListener("dlt-set-themes", onSetThemes);
      window.removeEventListener("popstate", onPop);
    };
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      // An open dialog takes Escape. The selection behind it stays.
      if (event.key === "Escape" && document.querySelector('[data-slot="dialog-content"]')) return;
      if (event.key === "Escape" && document.fullscreenElement === frameRef.current) {
        void document.exitFullscreen();
        return;
      }
      if (event.key !== "Escape" || document.fullscreenElement || selectedRef.current == null) return;
      chooseRef.current(null);
      const back = returnFocus.current;
      const search = document.getElementById("map-search");
      window.requestAnimationFrame(() => {
        if (back && document.contains(back)) back.focus();
        else if (search instanceof HTMLElement) search.focus();
      });
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!selected) return;
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    const narrow = window.matchMedia("(max-width: 1023px)").matches;
    if (!coarse && !narrow) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById("map-detail")?.scrollIntoView({
      behavior: reduce ? "auto" : "smooth",
      block: "start",
    });
  }, [selected]);

  useEffect(() => {
    if (!centerRequest.current) return;
    let frames = 0;
    let handle = 0;
    const step = () => {
      frames += 1;
      const id = centerRequest.current;
      const model = modelRef.current;
      const svg = svgRef.current;
      const behavior = zoomRef.current;
      const node = id ? model?.byId.get(id) : undefined;
      const placed = node != null && Number.isFinite(node.x) && Number.isFinite(node.y);
      if (id && svg && behavior && placed && (simAlpha.current < 0.05 || frames > 150)) {
        centerRequest.current = null;
        centerOnRef.current(id);
        return;
      }
      if (id && frames < 180) handle = window.requestAnimationFrame(step);
    };
    handle = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(handle);
  }, [selected]);

  function dismissTouchHint() {
    setHintShown(false);
    if (hintTimer.current != null) window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => {
      hintTimer.current = null;
      setTouchHint(false);
    }, 400);
  }

  useEffect(() => {
    return () => {
      if (hintTimer.current != null) window.clearTimeout(hintTimer.current);
    };
  }, []);

  applyFromUrlRef.current = () => {
    const params = new URLSearchParams(window.location.search);
    const themes = parseThemeParam(params.get("theme") ?? undefined, graph);
    const entity = initialShownEntity(params.get("entity") ?? undefined, graph, themes);
    setPickedThemes(themes);
    if (entity) centerRequest.current = entity;
    setSelected(entity);
    setLabelMode(parseLabelsParam(params.get("labels") ?? undefined));
    if (themes.length > 0) setFiltersOpen(true);
    window.dispatchEvent(new Event("dlt-map-url"));
  };

  async function toggleFullscreen() {
    const node = frameRef.current;
    if (!node || document.fullscreenEnabled !== true) return;
    if (document.fullscreenElement === node) await document.exitFullscreen();
    else await node.requestFullscreen();
  }

  function syncUrl(next: { entity: string | null; themes: readonly string[]; labels?: "auto" | "all" }) {
    const url = new URL(window.location.href);
    if (next.entity) url.searchParams.set("entity", next.entity);
    else url.searchParams.delete("entity");
    const theme = themeParam(next.themes, graph);
    if (theme) url.searchParams.set("theme", theme);
    else url.searchParams.delete("theme");
    if ((next.labels ?? labelMode) === "all") url.searchParams.set("labels", "all");
    else url.searchParams.delete("labels");
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== current) {
      window.history.replaceState(window.history.state, "", nextUrl);
      window.dispatchEvent(new Event("dlt-map-url"));
    }
  }

  function choose(id: string | null) {
    const active = document.activeElement;
    if (id != null && (active instanceof HTMLElement || active instanceof SVGElement)) {
      returnFocus.current = active;
    }
    setSelected(id);
    syncUrl({ entity: id, themes: pickedThemes });
    if (id !== centeredOn.current) centeredOn.current = null;
    if (id != null) revealNode(id);
  }
  chooseRef.current = choose;
  selectedRef.current = selected;

  applyThemesRef.current = applyThemes;

  function applyThemes(next: string[]) {
    const ordered = themeParam(next, graph).split(",").filter((slug) => slug !== "");
    const kept =
      selected != null &&
      graph.nodes.some((node) => node.id === selected && nodeShown(node, activeSet, new Set(ordered)))
        ? selected
        : null;
    setPickedThemes(ordered);
    setSelected(kept);
    syncUrl({ entity: kept, themes: ordered });
  }

  function centerOn(id: string) {
    const svg = svgRef.current;
    const behavior = zoomRef.current;
    const node = modelRef.current?.byId.get(id);
    if (!svg || !behavior || node?.x == null || node.y == null) return;
    const box = freeBox(svg);
    const next = zoomIdentity.translate((box.left + box.right) / 2 - node.x, (box.top + box.bottom) / 2 - node.y);
    centeredOn.current = id;
    select(svg).interrupt().transition().duration(zoomDuration()).call(behavior.transform, next);
  }

  centerOnRef.current = centerOn;

  /** Desktop only: pans, at the same zoom, when the node or its label is cropped or covered. */
  function revealNode(id: string) {
    const svg = svgRef.current;
    const behavior = zoomRef.current;
    const force = modelRef.current?.byId.get(id);
    const name = graph.nodes.find((node) => node.id === id)?.name;
    if (!svg || !behavior || name == null || force?.x == null || force.y == null) return;
    if (centerRequest.current || window.matchMedia("(max-width: 1023px)").matches) return;
    const { x, y } = force;
    const view = zoomTransform(svg);
    const radius = nodeRadius(force.degree);
    const label = labelBox(
      { id, x, y, radius, name, degree: force.degree, priority: true, selected: true },
      labelScreenSize(svg.clientWidth),
      view.k,
    );
    // The dashed ring of the selected node is drawn 8 units outside its radius.
    const ring = radius + 8;
    const target = {
      left: view.applyX(Math.min(x - ring, label.x)) - PAN_MARGIN,
      right: view.applyX(Math.max(x + ring, label.x + label.w)) + PAN_MARGIN,
      top: view.applyY(y - ring) - PAN_MARGIN,
      bottom: view.applyY(Math.max(y + ring, label.y + label.h)) + PAN_MARGIN,
    };
    const { dx, dy } = panIntoView(target, freeBox(svg));
    if (dx === 0 && dy === 0) return;
    // The reader chose this view: a late layout settle must not refit over it.
    userMoved.current = true;
    select(svg)
      .interrupt()
      .transition()
      .duration(zoomDuration())
      .call(behavior.translateBy, dx / view.k, dy / view.k);
  }

  // Measured on the whole graph, so a filter does not move the floor. It never passes the
  // current zoom: otherwise the next wheel step would jump in.
  function updateZoomFloor() {
    const svg = svgRef.current;
    const behavior = zoomRef.current;
    const model = modelRef.current;
    if (!svg || !behavior || !model) return;
    const view = fitView([...model.byId.values()], svg.clientWidth, svg.clientHeight);
    if (!view) return;
    const floor = Math.min(zoomFloor(view.k), zoomTransform(svg).k);
    behavior.scaleExtent([floor, ZOOM_MAX]);
    setMinK(floor);
  }

  updateZoomFloorRef.current = updateZoomFloor;

  function fitGraph(animate = true) {
    const svg = svgRef.current;
    const behavior = zoomRef.current;
    const model = modelRef.current;
    if (!svg || !behavior || !model) return;
    const view = fitView([...model.byId.values()], svg.clientWidth, svg.clientHeight, 36, shownRef.current);
    if (!view) return;
    centeredOn.current = null;
    const next = zoomIdentity
      .translate(svg.clientWidth / 2, svg.clientHeight / 2)
      .scale(view.k)
      .translate(-view.cx, -view.cy);
    const root = select(svg);
    root.interrupt();
    if (animate) root.transition().duration(zoomDuration()).call(behavior.transform, next);
    else root.call(behavior.transform, next);
  }

  fitGraphRef.current = fitGraph;

  function reset() {
    const nextActive = kinds.map((item) => item.kind);
    const nextShown = new Set<string>();
    const kindsOn = new Set(nextActive);
    for (const node of graph.nodes) if (nodeShown(node, kindsOn, new Set())) nextShown.add(node.id);
    // Filters clear in this call. Fit the nodes that stay, which is the full graph.
    shownRef.current = nextShown;
    setQuery("");
    setPickedThemes([]);
    setSelected(null);
    userMoved.current = false;
    syncUrl({ entity: null, themes: [] });
    setActive(nextActive);
    fitGraph();
  }

  const needle = query.trim();
  const neighbors = new Set<string>();
  if (selected) {
    neighbors.add(selected);
    for (const link of graph.links) {
      if (link.source === selected) neighbors.add(link.target);
      if (link.target === selected) neighbors.add(link.source);
    }
  }
  function labelLayer(id: string): number {
    if (id === selected) return 3;
    if (id === hovered) return 2;
    if (isSearchHit(id)) return 1;
    return isPriority(id) ? 1 : 0;
  }

  /** Always-drawn labels: label-mode "all", or the selected / hovered node. */
  function isPriority(id: string): boolean {
    if (labelMode === "all") return true;
    return id === selected || id === hovered;
  }

  function isSearchHit(id: string): boolean {
    return needle !== "" && matched.has(id);
  }

  recomputeLabelsRef.current = () => {
    const model = modelRef.current;
    const svg = svgRef.current;
    if (!model || !svg) return;
    const scale = zoomKRef.current || 1;
    const px = labelScreenSize(svg.clientWidth || 1024);
    const candidates: LabelCandidate[] = [];
    for (const node of graph.nodes) {
      if (!shown.has(node.id)) continue;
      const force = model.byId.get(node.id);
      const x = force?.x;
      const y = force?.y;
      if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) continue;
      const pinned = node.id === selected || node.id === hovered;
      candidates.push({
        id: node.id,
        x,
        y,
        radius: nodeRadius(degrees.get(node.id) ?? 0),
        name: node.name,
        degree: degrees.get(node.id) ?? 0,
        priority: isPriority(node.id),
        searchMatch: isSearchHit(node.id) && !pinned,
        neighbor: neighbors.has(node.id),
        selected: node.id === selected,
        hovered: node.id === hovered,
      });
    }
    const next = placeLabels(candidates, px, scale);
    setScreenPx(px);
    setZoomK(scale);
    setPlacedIds((prev) => (sameIdSet(prev, next) ? prev : next));
  };

  useEffect(() => {
    recomputeLabelsRef.current();
  }, [labelMode, selected, hovered, query, pickedThemes, active, shown, graph, degrees]);
  const atZoomFloor = zoomK <= minK * 1.001;
  const typesOff = kinds.reduce((count, item) => count + (activeSet.has(item.kind) ? 0 : 1), 0);
  const filterCount = typesOff + pickedThemes.length;
  const noTypes = graph.nodes.length > 0 && active.length === 0;
  const searchMiss = needle !== "" && matched.size === 0 && !noTypes;
  const themeMiss = !noTypes && !searchMiss && shown.size === 0 && pickedThemes.length > 0;
  const counter = noTypes
    ? fill(copy.counterNone, { entities: graph.nodes.length, links: graph.links.length })
    : searchMiss
      ? fill(copy.counterSearchMiss, { entities: graph.nodes.length })
      : filtering
        ? fill(copy.counterFiltered, {
            shown: shown.size,
            entities: graph.nodes.length,
            shownLinks,
            links: graph.links.length,
          })
        : fill(copy.counterAll, { entities: graph.nodes.length, links: graph.links.length });

  function scaleMap(factor: number) {
    const svg = svgRef.current;
    const behavior = zoomRef.current;
    if (!svg || !behavior) return;
    const root = select(svg);
    root.interrupt();
    root.transition().duration(zoomDuration()).call(behavior.scaleBy, factor);
  }

  function fitMap() {
    userMoved.current = false;
    fitGraph();
  }

  return (
    <div className={cn("flex min-h-0 flex-col gap-3", variant === "full" && "lg:flex-1")}>
      {graph.nodes.length > 0 ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <Input
              type="search"
              value={query}
              aria-label={copy.searchLabel}
              placeholder={copy.searchPlaceholder}
              onChange={(event) => {
                const value = event.target.value;
                setQuery(value);
                if (value.trim() === "") {
                  choose(null);
                  return;
                }
                const hits = [...matchingNodeIds(graph, value, activeSet, themeSet)];
                choose(hits.length === 1 ? hits[0] : null);
              }}
              id="map-search"
              className="touch-h min-h-10 w-full max-w-[420px] rounded-full bg-card"
            />
            <button
              type="button"
              id="map-filters-toggle"
              aria-expanded={filtersOpen}
              aria-controls="map-filters"
              onClick={() => setFiltersOpen((open) => !open)}
              className="touch-h inline-flex min-h-10 items-center rounded-full border-[1.5px] border-foreground bg-card px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {fill(copy.filters, { count: filterCount })}
            </button>
            <button
              type="button"
              onClick={reset}
              className="inline-flex min-h-11 items-center px-3 text-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {copy.resetView}
            </button>
            <p className="font-mono text-xs text-muted-foreground tabular-nums">{counter}</p>
          </div>
        </div>
      ) : null}
      <div
        ref={frameRef}
        className={cn(
          "flex flex-col gap-2",
          variant === "full" && !fullscreen && "min-h-0 lg:flex-1",
          fullscreen && "h-svh bg-background p-3",
        )}
      >
        {canFullscreen ? (
          <div className="flex justify-end">
            <button
              type="button"
              aria-pressed={fullscreen}
              onClick={() => void toggleFullscreen()}
              className="touch-h inline-flex min-h-10 items-center rounded-full border-[1.5px] border-foreground px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {fullscreen ? copy.exitFullScreen : copy.fullScreen}
            </button>
          </div>
        ) : null}
      <div
        className={cn(
          "grid gap-3 lg:grid-cols-[minmax(0,1fr)_24rem]",
          variant === "full" && "lg:h-full lg:min-h-0 lg:flex-1 lg:grid-rows-[minmax(0,1fr)]",
          fullscreen && "min-h-0 flex-1",
        )}
      >
        <div
          className={cn(
            "relative flex flex-col overflow-hidden rounded-xl border border-border bg-card",
            fullscreen
              ? "min-h-0 flex-1"
              : variant === "embedded"
                ? "h-[420px] lg:h-[560px]"
                : "h-[70vh] min-h-[24rem] lg:h-full lg:min-h-0",
          )}
        >
          {filtersOpen ? (
            <div id="map-filters" className="absolute inset-x-2 top-2 z-20 flex max-h-[42%] w-[calc(100%-1rem)] flex-col overflow-hidden rounded-md border border-border bg-card/95 shadow-md lg:max-h-[calc(100%-1rem)] lg:w-[min(22rem,calc(100%-4.5rem))]">
              <div className="flex shrink-0 items-center justify-end border-b border-[var(--rule-soft)] px-2 py-1.5">
                <button
                  type="button"
                  aria-label={copy.closeFilters}
                  onClick={() => {
                    setFiltersOpen(false);
                    document.getElementById("map-filters-toggle")?.focus();
                  }}
                  className="inline-flex size-8 items-center justify-center rounded-full text-base leading-none hover:bg-[var(--paper-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <span aria-hidden>×</span>
                </button>
              </div>
              <div className="grid gap-3 overflow-auto p-3">
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label={copy.labels}>
                <p className="font-mono text-[11px] tracking-[0.08em] uppercase">{copy.labels}</p>
                <button
                  type="button"
                  aria-pressed={labelMode === "auto"}
                  className={cn(
                    "touch-h min-h-10 rounded-full border px-3 text-sm",
                    labelMode === "auto" ? "border-foreground bg-foreground text-background" : "border-border",
                  )}
                  onClick={() => {
                    setLabelMode("auto");
                    syncUrl({ entity: selected, themes: pickedThemes, labels: "auto" });
                  }}
                >
                  {copy.labelsAuto}
                </button>
                <button
                  type="button"
                  aria-pressed={labelMode === "all"}
                  className={cn(
                    "touch-h min-h-10 rounded-full border px-3 text-sm",
                    labelMode === "all" ? "border-foreground bg-foreground text-background" : "border-border",
                  )}
                  onClick={() => {
                    setLabelMode("all");
                    syncUrl({ entity: selected, themes: pickedThemes, labels: "all" });
                  }}
                >
                  {copy.labelsAll}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-mono text-[11px] tracking-[0.08em] uppercase">{copy.types}</p>
                <button type="button" className="touch-h min-h-10 px-2 text-sm underline-offset-4 hover:underline" onClick={() => { choose(null); setActive(kinds.map((item) => item.kind)); }}>
                  {copy.showAll}
                </button>
                <button type="button" className="touch-h min-h-10 px-2 text-sm underline-offset-4 hover:underline" onClick={() => { choose(null); setActive([]); }}>
                  {copy.hideAll}
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={copy.filterByType}>
            {kinds.map((item) => {
              const on = activeSet.has(item.kind);
              return (
                <button
                  key={item.kind || "other"}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    choose(null);
                    setActive((current) =>
                      current.includes(item.kind)
                        ? current.filter((kind) => kind !== item.kind)
                        : [...current, item.kind],
                    );
                  }}
                  className={cn(
                    "touch-h inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground",
                    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                    !on && "opacity-40",
                  )}
                >
                  <span
                    className="size-2 rounded-full"
                    style={{ background: kindColor(item.kind) }}
                    aria-hidden
                  />
                  {kindLabel(item.kind)}
                  <span className="text-muted-foreground tabular-nums">{item.count}</span>
                </button>
              );
            })}
              </div>
              {hasThemeFilter(graph) ? (
              <div className="grid min-w-0 gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs text-muted-foreground">{copy.themeHelp}</p>
                  {pickedThemes.length > 0 ? (
                    <button type="button" className="touch-h min-h-10 px-2 text-sm underline-offset-4 hover:underline" onClick={() => applyThemes([])}>
                      {copy.clearThemes}
                    </button>
                  ) : null}
                </div>
                {themeGroups.map((group) => (
                  <div key={group.group} role="group" aria-label={group.label} className="flex min-w-0 flex-wrap gap-1.5">
                    <p className="w-full font-mono text-[11px] font-semibold tracking-[0.07em] text-muted-foreground uppercase">
                      {group.label}
                    </p>
                    {group.themes.map((theme) => {
                      const on = themeSet.has(theme.slug);
                      const description = graph.themes.find((item) => item.slug === theme.slug)?.description ?? "";
                      return (
                        <button
                          key={theme.slug}
                          type="button"
                          aria-pressed={on}
                          aria-label={`${theme.label} ${theme.count}`}
                          title={description ? `${theme.label} — ${description}` : theme.label}
                          onClick={() =>
                            applyThemes(
                              on
                                ? pickedThemes.filter((slug) => slug !== theme.slug)
                                : [...pickedThemes, theme.slug],
                            )
                          }
                          className={cn(
                            "touch-h inline-flex min-h-10 max-w-full min-w-0 items-center gap-1.5 overflow-hidden rounded-full border border-border bg-card px-2.5 py-1 text-left text-xs font-medium text-foreground",
                            "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                            !on && "opacity-40",
                          )}
                        >
                          <span className="min-w-0 truncate">{theme.label}</span>
                          <span className="shrink-0 text-muted-foreground tabular-nums">{theme.count}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
              ) : null}
              </div>
            </div>
          ) : null}
          {graph.nodes.length === 0 ? (
            <Empty className="h-full border-0">
              <EmptyHeader>
                <EmptyTitle>{notice || copy.noClaims}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <>
              <svg
                ref={svgRef}
                id="map-canvas"
                role="group"
                className="absolute inset-0 h-full w-full touch-pan-y select-none"
                aria-label={copy.graphLabel}
                onPointerDown={() => dismissTouchHint()}
                onClick={() => {
                  if (dragMoved.current) return;
                  choose(null);
                }}
              >
                <g ref={layerRef}>
                  {graph.links.map((link) => {
                    const hidden = !shown.has(link.source) || !shown.has(link.target);
                    const on = selected != null && (link.source === selected || link.target === selected);
                    const dim = !on && (selected != null || needle !== "");
                    return (
                      <line
                        key={link.id}
                        data-link={link.id}
                        stroke={on ? "var(--map-hl)" : "var(--map-edge)"}
                        strokeWidth={on ? 2.5 : 1.25}
                        opacity={hidden ? 0 : on ? 1 : dim ? 0.32 : 0.55}
                        display={hidden ? "none" : undefined}
                      >
                        <title>{link.relation || link.legalState}</title>
                      </line>
                    );
                  })}
                  {graph.nodes.map((node) => {
                    const hidden = !shown.has(node.id);
                    const dim =
                      !hidden &&
                      (selected
                        ? !neighbors.has(node.id)
                        : needle !== "" && !matched.has(node.id));
                    const radius = nodeRadius(degrees.get(node.id) ?? 0);
                    const picked = selected === node.id;
                    return (
                      <g
                        key={node.id}
                        data-id={node.id}
                        className="cursor-pointer"
                        opacity={hidden ? 0 : dim ? 0.32 : 1}
                        display={hidden ? "none" : undefined}
                        tabIndex={hidden ? -1 : 0}
                        role="button"
                        aria-label={node.name}
                        aria-pressed={picked}
                        data-selected={picked ? "true" : undefined}
                        onClick={(event) => {
                          event.stopPropagation();
                          if (dragMoved.current) return;
                          returnFocus.current = event.currentTarget;
                          choose(node.id);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            choose(node.id);
                          }
                        }}
                        onPointerEnter={() => setHovered(node.id)}
                        onPointerLeave={() => setHovered((current) => (current === node.id ? null : current))}
                      >
                        <title>{node.name}</title>
                        <circle r={Math.max(radius + 12, 22)} fill="transparent" />
                        {picked ? (
                          <circle
                            r={radius + 8}
                            fill="none"
                            stroke="var(--map-hl)"
                            strokeWidth={2}
                            strokeDasharray="4 3"
                          />
                        ) : null}
                        <circle
                          r={radius}
                          fill={kindColor(node.kind)}
                          stroke={picked ? "var(--map-hl)" : "var(--card)"}
                          strokeWidth={picked ? 3 : 1.5}
                        />
                      </g>
                    );
                  })}
                  {graph.nodes
                    .filter((node) => shown.has(node.id))
                    .map((node) => {
                      const radius = nodeRadius(degrees.get(node.id) ?? 0);
                      const priority = isPriority(node.id);
                      // Search hits go through placeLabels collision avoidance; only
                      // pinned / label-mode-all labels bypass that set.
                      const visible = priority || placedIds.has(node.id);
                      return { node, radius, priority, visible };
                    })
                    .sort((left, right) => labelLayer(left.node.id) - labelLayer(right.node.id))
                    .map(({ node, radius, priority, visible }) => {
                      const force = modelRef.current?.byId.get(node.id);
                      const placed =
                        force != null && Number.isFinite(force.x) && Number.isFinite(force.y)
                          ? `translate(${force.x},${force.y})`
                          : undefined;
                      const textStyle = labelTextStyle(screenPx, zoomK, node.id === selected);
                      return (
                      <text
                        key={`label-${node.id}`}
                        data-label={node.id}
                        transform={placed}
                        dy={radius + 14}
                        textAnchor="middle"
                        fontSize={textStyle.fontSize}
                        fontWeight={node.id === selected ? 700 : 500}
                        className="fill-foreground"
                        stroke="var(--card)"
                        strokeWidth={textStyle.strokeWidth}
                        paintOrder="stroke"
                        style={{
                          pointerEvents: "none",
                          opacity: visible ? 1 : 0,
                          transition: priority ? "none" : "opacity 150ms linear",
                        }}
                      >
                        {node.name}
                      </text>
                      );
                    })}
                </g>
              </svg>
              <div className="absolute right-2 bottom-2 z-10 flex flex-col overflow-hidden rounded-md border border-border bg-card">
                <button type="button" aria-label={copy.zoomIn} className="size-11 min-h-11 min-w-11 border-b border-border text-lg" onClick={() => scaleMap(1.4)}>
                  +
                </button>
                <button type="button" aria-label={copy.zoomOut} aria-disabled={atZoomFloor} className="size-11 min-h-11 min-w-11 border-b border-border text-lg aria-disabled:cursor-default aria-disabled:text-muted-foreground/50" onClick={() => { if (!atZoomFloor) scaleMap(1 / 1.4); }}>
                  −
                </button>
                <button type="button" aria-label={copy.fit} className="size-11 min-h-11 min-w-11 text-xs" onClick={fitMap}>
                  {copy.fit}
                </button>
              </div>
              {touchHint ? (
                <p
                  className={cn(
                    "pointer-events-none absolute top-2 left-1/2 z-10 max-w-[calc(100%-5.5rem)] -translate-x-1/2 rounded-full border border-border bg-card/95 px-3 py-2 text-center font-mono text-[11px] text-foreground shadow-sm transition-opacity duration-300",
                    hintShown ? "opacity-100" : "opacity-0",
                  )}
                >
                  {copy.touchHint}
                </p>
              ) : null}
              <p className="pointer-events-none absolute right-16 bottom-2 max-w-[12rem] text-right text-[11px] leading-4 text-muted-foreground">
                {copy.hint}
              </p>
              {noTypes ? (
                <div role="status" className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-card/90 p-4 text-center">
                  <p className="font-mono text-xs tracking-[0.08em] uppercase">{copy.noTypesKicker}</p>
                  <p className="font-display text-2xl">{copy.noTypesTitle}</p>
                  <Button type="button" variant="outline" className="touch-h min-h-10" onClick={() => setActive(kinds.map((item) => item.kind))}>
                    {copy.showAllTypes}
                  </Button>
                </div>
              ) : null}
              {searchMiss ? (
                <div role="status" className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-card/90 p-4 text-center">
                  <p className="font-mono text-xs tracking-[0.08em] uppercase">{copy.noMatches}</p>
                  <p className="font-display text-2xl text-balance">{fill(copy.noEntityMatches, { query: needle })}</p>
                  <Button type="button" variant="outline" className="touch-h min-h-10" onClick={() => { setQuery(""); choose(null); }}>
                    {copy.clearSearch}
                  </Button>
                </div>
              ) : null}
              {themeMiss ? (
                <div role="status" className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-card/90 p-4 text-center">
                  <p className="font-mono text-xs tracking-[0.08em] uppercase">{copy.noMatches}</p>
                  <p className="font-display text-2xl">{copy.noThemeTitle}</p>
                  <Button type="button" variant="outline" className="touch-h min-h-10" onClick={() => applyThemes([])}>
                    {copy.clearThemes}
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </div>
        <aside
          id="map-detail"
          className={cn(
            "min-h-0 min-w-0 overflow-auto rounded-xl border border-border bg-card p-4 lg:p-5",
            variant === "embedded" ? "max-h-[420px] lg:max-h-[560px]" : "max-h-[70vh] lg:h-full lg:max-h-full",
          )}
        >
          <a href="#map-canvas" className="mb-3 inline-flex min-h-10 items-center text-sm lg:hidden">
            {copy.backToMap}
          </a>
          <Detail
            graph={graph}
            selected={selected}
            notice={notice}
            onSelect={choose}
            onPickTheme={(slug) => applyThemes([slug])}
          />
        </aside>
      </div>
      </div>
    </div>
  );
}

const LINK_PAGE_SIZE = 6;
const SOURCE_PAGE_SIZE = 4;

function pageWindow(total: number, requested: number, size: number): { page: number; pageCount: number } {
  const pageCount = Math.max(1, Math.ceil(total / size));
  return { page: Math.min(Math.max(requested, 0), pageCount - 1), pageCount };
}

function PageControls({
  page,
  pageCount,
  total,
  size,
  onPage,
}: {
  page: number;
  pageCount: number;
  total: number;
  size: number;
  onPage: (page: number) => void;
}) {
  const copy = useMessages().map;
  if (total <= size) return null;
  const start = page * size + 1;
  const end = Math.min(total, (page + 1) * size);
  return (
    <div className="mt-3 flex items-center justify-between gap-2">
      <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
        {fill(copy.pageRange, { start, end, total })}
      </p>
      <div className="flex gap-1">
        <button
          type="button"
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-[var(--rule-soft)] px-3 text-xs disabled:opacity-40 lg:min-h-8 lg:min-w-8"
          disabled={page === 0}
          onClick={() => onPage(page - 1)}
        >
          {copy.previous}
        </button>
        <button
          type="button"
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-[var(--rule-soft)] px-3 text-xs disabled:opacity-40 lg:min-h-8 lg:min-w-8"
          disabled={page >= pageCount - 1}
          onClick={() => onPage(page + 1)}
        >
          {copy.next}
        </button>
      </div>
    </div>
  );
}

function Detail({
  graph,
  selected,
  notice,
  onSelect,
  onPickTheme,
}: {
  graph: NetworkGraph;
  selected: string | null;
  notice: string;
  onSelect: (id: string) => void;
  onPickTheme: (slug: string) => void;
}) {
  const copy = useMessages().map;
  const [linkPage, setLinkPage] = useState(0);
  const [notePage, setNotePage] = useState(0);
  const [sourcePage, setSourcePage] = useState(0);
  const [pageFor, setPageFor] = useState(selected);
  if (selected !== pageFor) {
    setPageFor(selected);
    setLinkPage(0);
    setNotePage(0);
    setSourcePage(0);
  }
  const detail = nodeDetail(graph, selected);
  if (!detail) {
    return (
      <div>
        <p className="font-mono text-[11px] font-medium tracking-[0.06em] text-muted-foreground uppercase">
          {copy.linksAndSources}
        </p>
        <h2 id="map-detail-heading" className="mt-1 font-display text-3xl leading-tight text-balance">
          {graph.nodes.length === 0
            ? notice || copy.noClaims
            : copy.selectEntity}
        </h2>
      </div>
    );
  }

  const sources = sourcesForNode(graph, detail.node.id);
  const links = orderedLinks(detail.links);
  const notes = orderedLinks(detail.notes);
  const linkWindow = pageWindow(links.length, selected === pageFor ? linkPage : 0, LINK_PAGE_SIZE);
  const noteWindow = pageWindow(notes.length, selected === pageFor ? notePage : 0, SOURCE_PAGE_SIZE);
  const sourceWindow = pageWindow(sources.length, selected === pageFor ? sourcePage : 0, SOURCE_PAGE_SIZE);
  const visibleLinks = links.slice(
    linkWindow.page * LINK_PAGE_SIZE,
    linkWindow.page * LINK_PAGE_SIZE + LINK_PAGE_SIZE,
  );
  const visibleNotes = notes.slice(
    noteWindow.page * SOURCE_PAGE_SIZE,
    noteWindow.page * SOURCE_PAGE_SIZE + SOURCE_PAGE_SIZE,
  );
  const visibleSources = sources.slice(
    sourceWindow.page * SOURCE_PAGE_SIZE,
    sourceWindow.page * SOURCE_PAGE_SIZE + SOURCE_PAGE_SIZE,
  );

  return (
    <div>
      <p className="flex items-center gap-1.5 font-mono text-[11px] font-medium tracking-[0.06em] text-muted-foreground uppercase">
        <span
          className="size-[9px] rounded-full"
          style={{ background: kindColor(detail.node.kind) }}
          aria-hidden
        />
        {kindLabel(detail.node.kind)}
        {detail.node.jurisdiction !== "" ? ` · ${detail.node.jurisdiction}` : ""}
      </p>
      <h2
        id="map-detail-heading"
        aria-live="polite"
        className="mt-1 font-sans text-[22px] font-semibold leading-tight tracking-tight text-primary text-balance break-words"
      >
        {detail.node.name}
      </h2>
      {entityMetaLine(detail.node) !== "" ? (
        <p className="mt-1 text-sm break-words text-muted-foreground">{entityMetaLine(detail.node)}</p>
      ) : null}
      {detail.node.description !== "" ? (
        <p className="mt-2 line-clamp-3 text-sm leading-6 break-words">{detail.node.description}</p>
      ) : null}
      {detail.node.themes.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {detail.node.themes.map((slug) => (
            <button
              key={slug}
              type="button"
              onClick={() => onPickTheme(slug)}
              className="max-w-full rounded-full bg-[var(--paper-2)] px-2.5 py-1 text-left text-xs leading-4 text-[var(--ink-soft)] hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {graph.themes.find((theme) => theme.slug === slug)?.label ?? slug}
            </button>
          ))}
        </div>
      ) : null}
      <a
        href={`/entity/${detail.node.id}`}
        className="mt-4 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
      >
        {copy.openEntity}
      </a>
      <h3 className={sectionLabel}>
        {fill(copy.linksCount, { count: links.length })}
      </h3>
      {links.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">{copy.noLink}</p>
      ) : (
        <ul className="mt-1">
          {visibleLinks.map((link) => {
            const other = link.other;
            return (
              <li key={link.id} className="border-t border-[var(--rule-soft)] py-3">
                <ClaimDate date={linkDate(link)} legalState={link.legalState} />
                <p className="mt-1 text-sm leading-5 break-words">
                  <span className="text-muted-foreground">{link.direction === "out" ? "→ " : "← "}</span>
                  {other ? (
                    <button
                      type="button"
                      className="text-left font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      onClick={() => onSelect(other.id)}
                    >
                      {other.name}
                    </button>
                  ) : null}
                </p>
                {link.body !== "" ? (
                  <p className="mt-1 line-clamp-2 text-[13px] leading-5 text-[var(--ink-soft)]">{link.body}</p>
                ) : null}
                <LinkMeta link={link} sources={sources} />
              </li>
            );
          })}
        </ul>
      )}
      <PageControls
        page={linkWindow.page}
        pageCount={linkWindow.pageCount}
        total={links.length}
        size={LINK_PAGE_SIZE}
        onPage={setLinkPage}
      />
      {notes.length > 0 ? (
        <>
          <h3 className={sectionLabel}>
            {fill(copy.notesCount, { count: notes.length })}
          </h3>
          <ul className="mt-1">
            {visibleNotes.map((note) => (
              <li key={note.id} className="border-t border-[var(--rule-soft)] py-3">
                <ClaimDate date={linkDate(note)} legalState={note.legalState} />
                {note.body !== "" ? (
                  <p className="mt-1 line-clamp-2 text-[13px] leading-5 text-[var(--ink-soft)]">{note.body}</p>
                ) : null}
                <LinkMeta link={note} sources={sources} />
              </li>
            ))}
          </ul>
          <PageControls
            page={noteWindow.page}
            pageCount={noteWindow.pageCount}
            total={notes.length}
            size={SOURCE_PAGE_SIZE}
            onPage={setNotePage}
          />
        </>
      ) : null}
      <h3 className={sectionLabel}>
        {fill(copy.sourcesCount, { count: sources.length })}
      </h3>
      {sources.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">{copy.noSources}</p>
      ) : (
        <>
          <ul className="mt-1">
            {visibleSources.map((source) => (
              <SourceItem key={source.id} source={source} />
            ))}
          </ul>
          <PageControls
            page={sourceWindow.page}
            pageCount={sourceWindow.pageCount}
            total={sources.length}
            size={SOURCE_PAGE_SIZE}
            onPage={setSourcePage}
          />
        </>
      )}
      <a
        href={`/timeline?entity=${detail.node.id}`}
        className="mt-2 inline-flex items-center border-t border-[var(--rule-soft)] pt-4 text-sm font-medium text-primary underline-offset-4 hover:underline"
      >
        {copy.seeTimeline}
      </a>
    </div>
  );
}

const sectionLabel =
  "mt-6 font-mono text-[11px] font-semibold tracking-[0.07em] text-muted-foreground uppercase";

function ClaimDate({ date, legalState }: { date: string; legalState: string }) {
  const state = legalStateLabel(legalState);
  if (date === "" && state === "") return null;
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="shrink-0 font-mono text-[11px] tabular-nums whitespace-nowrap text-muted-foreground">{date}</span>
      {state !== "" ? (
        <span
          title={state}
          className="max-w-[46%] truncate rounded-full bg-[var(--paper-2)] px-2 py-0.5 font-mono text-[11px] leading-none text-[var(--ink-soft)]"
        >
          {state}
        </span>
      ) : null}
    </div>
  );
}

function LinkMeta({
  link,
  sources,
}: {
  link: { id: string; body: string; relation: string; sources: NetworkSource[] };
  sources: NetworkSource[];
}) {
  return (
    <p className="mt-1.5 text-xs leading-5 break-words text-muted-foreground">
      {link.relation !== "" ? <span className="text-[var(--ink-soft)]">{link.relation}</span> : null}
      {link.relation !== "" && link.sources.length > 0 ? <span aria-hidden> · </span> : null}
      {link.sources.map((source, index) => (
        <span key={source.id}>
          {index > 0 ? <span aria-hidden> · </span> : null}
          <SourceChip source={source} label={sourceChipText(source, sources)} />
        </span>
      ))}
      {link.relation !== "" || link.sources.length > 0 ? <span aria-hidden> · </span> : null}
      <FlagClaim claimId={link.id} claimText={link.body || link.relation} />
    </p>
  );
}

function SourceChip({ source, label }: { source: NetworkSource; label: string }) {
  const href = httpUrl(source.url);
  const className =
    "font-mono text-[11px] text-muted-foreground underline decoration-[var(--rule-soft)] underline-offset-2 hover:text-primary";
  if (!href) {
    return (
      <span className={className} title={label}>
        {label}
      </span>
    );
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className} title={label}>
      {label}
    </a>
  );
}

function SourceItem({ source }: { source: NetworkSource }) {
  const href = httpUrl(source.url);
  return (
    <li className="border-t border-[var(--rule-soft)] py-3 text-sm">
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium leading-5 break-words text-foreground underline-offset-2 hover:text-primary hover:underline"
        >
          {source.title}
        </a>
      ) : (
        <span className="font-medium leading-5 break-words">{source.title}</span>
      )}
      {source.publisher ? (
        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">{source.publisher}</p>
      ) : null}
      {source.quoteOrLocator ? (
        <p className="mt-1 line-clamp-2 text-[13px] leading-5 text-[var(--ink-soft)]">{source.quoteOrLocator}</p>
      ) : null}
    </li>
  );
}
