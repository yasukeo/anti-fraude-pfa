import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { levelOf } from "../format";
import type { GraphData, GraphEdge, GraphNode } from "../types";

export type GraphSelection = { kind: "node"; node: GraphNode } | { kind: "edge"; edge: GraphEdge } | null;
export type GraphLayout = "cose" | "concentric" | "breadthfirst";
export interface GraphHandle {
  fit: () => void;
  exportPng: () => string | null;
}

const SHAPES: Record<string, string> = { customer: "ellipse", merchant: "round-rectangle", agent: "diamond" };
/** Palette « Calm Ops » : indigo pour le flux normal, ocre et rouge pour le risque. */
const GRAPH_COLORS = { low: "#818cf8", medium: "#b45309", high: "#c81e1e" } as const;
const NEUTRAL = "#cfd4de";
const riskColor = (score: number | null | undefined) => (score == null ? NEUTRAL : GRAPH_COLORS[levelOf(score)]);

function toElements(data: GraphData): ElementDefinition[] {
  const maxAmount = Math.max(1, ...data.edges.map((e) => e.amount));
  const nodes: ElementDefinition[] = data.nodes.map((n) => {
    const degree = n.tx_in + n.tx_out;
    return {
      data: {
        id: n.id,
        label: n.id,
        color: n.kind === "customer" ? riskColor(n.max_risk) : NEUTRAL,
        size: n.is_center ? 34 : Math.min(30, 14 + Math.sqrt(degree) * 3),
        shape: SHAPES[n.kind] ?? "ellipse",
        bw: n.is_center ? 3 : n.in_alert && n.kind === "customer" ? 2 : 0.8,
        bc: n.is_center ? "#0b1220" : n.in_alert && n.kind === "customer" ? "#c81e1e" : "#ffffff",
        center: n.is_center ? 1 : 0,
        raw: n,
      },
    };
  });
  const edges: ElementDefinition[] = data.edges.map((e) => ({
    data: {
      id: e.id,
      source: e.source,
      target: e.target,
      color: e.highlight ? "#c81e1e" : e.max_risk != null && levelOf(e.max_risk) !== "low" ? riskColor(e.max_risk) : "#a5b4fc",
      width: 0.8 + 5 * Math.sqrt(e.amount / maxAmount),
      label: e.count > 1 ? `×${e.count}` : "",
      raw: e,
    },
    classes: e.highlight ? "hl" : "",
  }));
  return [...nodes, ...edges];
}

// Feuille de style Cytoscape (valeurs dynamiques via data()).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const STYLE: any[] = [
  {
    selector: "node",
    style: {
      "background-color": "data(color)",
      width: "data(size)",
      height: "data(size)",
      shape: "data(shape)",
      "border-width": "data(bw)",
      "border-color": "data(bc)",
      label: "data(label)",
      "font-family": "JetBrains Mono Variable, monospace",
      "font-size": 7.5,
      color: "#344054",
      "text-valign": "bottom",
      "text-margin-y": 3,
      "text-background-color": "#fafbfc",
      "text-background-opacity": 0.9,
      "text-background-padding": 1,
    },
  },
  { selector: "node[center = 1]", style: { "font-size": 9, "font-weight": 600 } },
  {
    selector: "edge",
    style: {
      width: "data(width)",
      "line-color": "data(color)",
      "target-arrow-color": "data(color)",
      "target-arrow-shape": "triangle",
      "arrow-scale": 0.75,
      "curve-style": "bezier",
      opacity: 0.8,
      label: "data(label)",
      "font-family": "JetBrains Mono Variable, monospace",
      "font-size": 7,
      color: "#5d6679",
      "text-background-color": "#fafbfc",
      "text-background-opacity": 1,
      "text-background-padding": 1,
    },
  },
  { selector: "edge.hl", style: { opacity: 1, "z-index": 10 } },
  { selector: ":selected", style: { "overlay-color": "#4f46e5", "overlay-opacity": 0.18, "overlay-padding": 4 } },
];

function layoutOptions(name: GraphLayout): cytoscape.LayoutOptions {
  if (name === "concentric") {
    return { name: "concentric", concentric: (n: cytoscape.NodeSingular) => (n.data("center") ? 10 : n.data("bw") > 1 ? 5 : 1), levelWidth: () => 2, padding: 24, animate: false } as cytoscape.LayoutOptions;
  }
  if (name === "breadthfirst") {
    return { name: "breadthfirst", directed: true, padding: 24, spacingFactor: 1.1, animate: false } as cytoscape.LayoutOptions;
  }
  return { name: "cose", animate: false, padding: 24, nodeRepulsion: () => 14000, idealEdgeLength: () => 70, numIter: 1500 } as cytoscape.LayoutOptions;
}

export default function GraphView({
  data,
  layout = "cose",
  height = 560,
  onSelect,
  handle,
}: {
  data: GraphData;
  layout?: GraphLayout;
  height?: number;
  onSelect?: (s: GraphSelection) => void;
  handle?: Ref<GraphHandle>;
}) {
  const container = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useImperativeHandle(handle, () => ({
    fit: () => cyRef.current?.fit(undefined, 24),
    exportPng: () => cyRef.current?.png({ full: true, scale: 2, bg: "#ffffff" }) ?? null,
  }));

  useEffect(() => {
    if (!container.current) return;
    const cy = cytoscape({
      container: container.current,
      elements: toElements(data),
      style: STYLE,
      layout: layoutOptions(layout),
      minZoom: 0.15,
      maxZoom: 3,
    });
    cy.on("tap", "node", (e) => onSelectRef.current?.({ kind: "node", node: e.target.data("raw") as GraphNode }));
    cy.on("tap", "edge", (e) => onSelectRef.current?.({ kind: "edge", edge: e.target.data("raw") as GraphEdge }));
    cy.on("tap", (e) => {
      if (e.target === cy) onSelectRef.current?.(null);
    });
    // Petits graphes : éviter un zoom démesuré après l'ajustement automatique.
    const capZoom = () => {
      if (cy.zoom() > 1.6) {
        cy.zoom(1.6);
        cy.center();
      }
    };
    capZoom();
    cy.on("layoutstop", capZoom);
    cyRef.current = cy;
    return () => {
      cy.destroy();
      cyRef.current = null;
    };
  }, [data, layout]);

  return <div ref={container} style={{ height }} className="w-full rounded-[22px] bg-[#fafbfc] [background-image:radial-gradient(circle_at_1px_1px,#e6e8ee_1px,transparent_0)] [background-size:22px_22px]" aria-label="Graphe transactionnel" />;
}

export function GraphLegend() {
  const item = (shape: string, color: string, label: string, border?: string) => (
    <span className="inline-flex items-center gap-1.5">
      <span
        className="inline-block h-3 w-3"
        style={{
          background: color,
          borderRadius: shape === "ellipse" ? "50%" : shape === "diamond" ? "1px" : "3px",
          transform: shape === "diamond" ? "rotate(45deg) scale(0.8)" : undefined,
          border: border ? `2px solid ${border}` : undefined,
        }}
      />
      {label}
    </span>
  );
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-ink-3">
      {item("ellipse", GRAPH_COLORS.low, "Client (risque faible)")}
      {item("ellipse", GRAPH_COLORS.medium, "Risque modéré")}
      {item("ellipse", GRAPH_COLORS.high, "Risque élevé")}
      {item("round-rectangle", NEUTRAL, "Marchand")}
      {item("diamond", NEUTRAL, "Agent / guichet")}
      {item("ellipse", "#ffffff", "Compte central", "#0b1220")}
      <span className="inline-flex items-center gap-1.5"><span className="inline-block h-0.5 w-5 rounded-full bg-stamp" />Flux lié à l'alerte</span>
      <span>Épaisseur = montant · ×n = nombre d'opérations</span>
    </div>
  );
}
