"use client";
import type { AnalysisResult } from "@dipro/domain";
import { useQuery } from "@tanstack/react-query";
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  type Edge,
  type EdgeProps,
  getBezierPath,
  MarkerType,
  type Node,
  Position,
  type NodeChangeset,
  ReactFlow,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useMemo, useState } from "react";
import { Combobox } from "@/components/ui/combobox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/lib/api";
import { splitSymbol } from "@/lib/format";
import { useAnalysis, useResult } from "../analysis/use-analysis";
import { layout } from "./layout";

const LIMIT = 300; // P4.6: stays fluid at this size

/** P4.6 / M05.4–M05.6: the graph around one symbol, with the analysis' changes and impacts marked. */
export function GraphExplorer({ id, start }: { id: string; start?: string }) {
  const run = useAnalysis(id);
  const result = useResult(id);
  const r = result.data;
  const changed = useMemo(() => new Set(r?.changedSymbols.map((s) => s.symbolId)), [r]);
  const affected = useMemo(() => new Set(r?.impactFindings.map((f) => f.affectedSymbolId)), [r]);
  const [center, setCenter] = useState(start ?? "");
  const [depth, setDepth] = useState(1);
  const [target, setTarget] = useState("");
  const [moving, setMoving] = useState(true);
  const [picked, setPicked] = useState(""); // edge the user clicked: it stays bright, the rest fade
  // React Flow's own copy of the nodes (drag positions, measured sizes), rebuilt from `nodes` when they change.
  const [rf, setRf] = useState<{ view: string; base: Node[]; nodes: Node[] }>({ view: "", base: [], nodes: [] });
  const focus = center || (r && widest(r)) || "";
  // The graph of the head commit; uncommitted work is not indexed as a commit, so HEAD stands in for it.
  const ref = r && r.headCommit !== "WORKING_TREE" ? r.headCommit : "HEAD";
  const projectId = run.data?.projectId ?? "";

  const graph = useQuery({
    queryKey: ["graph", projectId, ref, focus, depth],
    queryFn: () => api.graph(projectId, { ref, center: focus, depth, limit: LIMIT }),
    enabled: !!projectId && !!focus,
    staleTime: Infinity,
  });
  const path = useQuery({
    queryKey: ["path", projectId, ref, target, focus],
    queryFn: () => api.path(projectId, target, focus, ref),
    enabled: !!projectId && !!focus && !!target,
    staleTime: Infinity,
  });

  const onPath = useMemo(() => {
    const p = path.data?.path ?? [];
    return { nodes: new Set(p), edges: new Set(p.slice(1).map((to, i) => `${p[i]}>${to}`)) };
  }, [path.data]);

  const { nodes, edges } = useMemo(() => {
    const g = graph.data;
    if (!g) return { nodes: [] as Node[], edges: [] as Edge[] };
    const pos = layout(
      focus,
      g.nodes.map((n) => n.id),
      g.edges,
    );
    const nodes: Node[] = g.nodes.map((n) => {
      const p = pos.get(n.id)!;
      const tone = changed.has(n.id) ? "changed" : affected.has(n.id) ? "affected" : n.id === focus ? "focus" : "plain";
      return {
        id: n.id,
        position: p,
        // Edges run dependency → user, i.e. left → right: out on the right side, in on the left.
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        data: { label: <NodeLabel id={n.id} tone={tone} kind={n.kind} /> },
        className: `!w-[230px] !rounded-xl !px-2.5 !py-2 !text-left ${NODE_TONE[tone]} ${
          onPath.nodes.size && !onPath.nodes.has(n.id) ? "opacity-35" : ""
        }`,
      };
    });
    const edgeId = (e: (typeof g.edges)[number]) => `${e.from}>${e.to}>${e.kind}`;
    const pick = g.edges.some((e) => edgeId(e) === picked) ? picked : ""; // ignore a pick from another view
    const edges: Edge[] = g.edges.map((e, i) => {
      const id = edgeId(e);
      const hot = pick ? id === pick : onPath.edges.has(`${e.to}>${e.from}`) || onPath.edges.has(`${e.from}>${e.to}`);
      const faded = (pick || onPath.edges.size) && !hot;
      // Animate how the change spreads: along the chosen path, else every edge between changed/affected symbols.
      const touched = (id: string) => changed.has(id) || affected.has(id);
      const flow = moving && (pick || onPath.edges.size ? hot : touched(e.to) && touched(e.from));
      return {
        id,
        type: "flow",
        data: { flow, delay: (i % 6) * 0.3 }, // stagger so dots leaving one node do not overlap
        // Drawn from the dependency to its user, the direction impact travels.
        source: e.to,
        target: e.from,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 14,
          height: 14,
          color: hot ? "var(--color-pencil)" : undefined,
        },
        zIndex: hot ? 1 : 0,
        style: {
          stroke: hot ? "var(--color-pencil)" : "var(--color-muted)",
          strokeWidth: hot ? 2.5 : 1 + e.confidence,
          strokeDasharray: e.confidence < 1 ? "4 3" : undefined,
          opacity: faded ? 0.15 : 1,
        },
      };
    });
    return { nodes, edges };
  }, [graph.data, focus, changed, affected, onPath, moving, picked]);

  const view = `${focus} ${depth}`;
  // Same view: keep where the user dragged nodes and their measured size, so edges never unmount mid-drag.
  const sync = (st: typeof rf) => {
    if (st.base === nodes) return st.nodes;
    const old = st.view === view ? new Map(st.nodes.map((n) => [n.id, n])) : new Map<string, Node>();
    return nodes.map((n) => {
      const o = old.get(n.id);
      return o ? { ...n, position: o.position, measured: o.measured } : n;
    });
  };
  const shown = useMemo(() => sync(rf), [rf, nodes, view]);
  const onNodesChange = (changes: NodeChangeset) =>
    setRf((st) => ({ view, base: nodes, nodes: changes.applyTo(sync(st)) }));

  const byName = (ids: Iterable<string>) =>
    [...ids].sort((a, b) => splitSymbol(a).name.localeCompare(splitSymbol(b).name));
  const onlyAffected = [...affected].filter((x) => !changed.has(x));
  const choices: [string, string[]][] = [
    // A node picked in the drawing may be neither changed nor affected.
    ["Đang xem", focus && !changed.has(focus) && !affected.has(focus) ? [focus] : []],
    ["Đã thay đổi", byName(changed)],
    ["Bị ảnh hưởng", byName(onlyAffected)],
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-64 flex-1">
          <span id="g-center" className="block text-sm font-medium">
            Symbol ở giữa
          </span>
          <Combobox
            aria-labelledby="g-center"
            className="mt-1"
            value={focus}
            onChange={(v) => (setCenter(v), setTarget(""))}
            groups={choices.map(([heading, ids]) => ({
              heading,
              items: ids.map((c) => ({ value: c, label: splitSymbol(c).name, hint: splitSymbol(c).file })),
            }))}
          />
        </div>
        <div>
          <span id="g-depth" className="block text-sm font-medium">
            Số bước
          </span>
          <Select value={String(depth)} onValueChange={(v) => setDepth(Number(v))}>
            <SelectTrigger aria-labelledby="g-depth" className="mt-1 w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[1, 2, 3].map((d) => (
                <SelectItem key={d} value={String(d)}>
                  {d}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-64 flex-1">
          <span id="g-target" className="block text-sm font-medium">
            Tô đậm đường tới symbol
          </span>
          <Combobox
            aria-labelledby="g-target"
            className="mt-1"
            value={target}
            onChange={setTarget}
            clearLabel="Không chọn"
            groups={[
              {
                items: (graph.data?.nodes ?? [])
                  .filter((n) => n.id !== focus)
                  .map((n) => ({ value: n.id, label: n.name, hint: n.filePath })),
              },
            ]}
          />
        </div>
      </div>

      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted">
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="size-3.5 rounded-[4px] border-[1.5px] border-ink bg-butter" /> Đã thay đổi
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="size-3.5 rounded-[4px] border-2 border-pencil bg-sheet" /> Bị ảnh hưởng
        </li>
        <li>Trái: thứ nó phụ thuộc. Phải: nơi dùng nó.</li>
        <li>Nét đứt: quan hệ suy luận, chưa được TypeChecker chứng minh.</li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-full border border-sheet bg-pencil ring-1 ring-pencil" /> Chấm
          chạy: hướng thay đổi lan đi
        </li>
        <li>Bấm vào một ô để đưa nó vào giữa. Bấm vào một đường để làm nổi nó, bấm chỗ trống để bỏ.</li>
        <li>
          <button
            type="button"
            className="underline underline-offset-2 hover:text-ink"
            onClick={() => setMoving((m) => !m)}
          >
            {moving ? "Dừng chuyển động" : "Chạy lại chuyển động"}
          </button>
        </li>
      </ul>
      {r?.headCommit === "WORKING_TREE" && (
        <p className="mt-1 text-[13px] text-muted">
          Đồ thị lấy từ HEAD vì thay đổi chưa commit không được lập chỉ mục.
        </p>
      )}
      {graph.data?.truncated && (
        <p className="mt-1 text-[13px] text-pencil">Chỉ hiện {LIMIT} node gần nhất. Giảm số bước để xem rõ hơn.</p>
      )}
      {target && path.data && !path.data.path && (
        <p className="mt-1 text-[13px] text-muted">Không có đường phụ thuộc giữa hai symbol này.</p>
      )}

      <div data-tour="graph" className="panel mt-3 h-[max(26rem,calc(100dvh-21rem))] overflow-hidden">
        {graph.isError ? (
          <p className="p-4 text-pencil">{graph.error.message}</p>
        ) : !graph.data ? (
          <p className="p-4 text-muted">
            {focus || !r ? "Đang dựng đồ thị (lần đầu có thể mất vài giây)…" : "Không có symbol nào để vẽ."}
          </p>
        ) : (
          <ReactFlow
            key={`${focus} ${depth}`} // fit the view again when the graph changes
            nodes={shown}
            onNodesChange={onNodesChange}
            edges={edges}
            edgeTypes={EDGE_TYPES}
            fitView
            minZoom={0.1}
            nodesConnectable={false}
            onlyRenderVisibleElements
            onNodeClick={(_, n) => (setCenter(n.id), setTarget(""))}
            onEdgeClick={(_, e) => setPicked((p) => (p === e.id ? "" : e.id))}
            onPaneClick={() => setPicked("")}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Lines} gap={28} color="rgb(36 33 28 / 0.07)" />
            <Controls showInteractive={false} />
          </ReactFlow>
        )}
      </div>
    </div>
  );
}

/** A bezier edge with a dot travelling source → target when the change flows through it. */
function FlowEdge(p: EdgeProps) {
  const [d] = getBezierPath(p);
  return (
    <>
      <BaseEdge path={d} markerEnd={p.markerEnd} style={p.style} />
      {p.data?.flow ? (
        <circle r={4.5} className="flow-dot" fill="var(--color-pencil)" stroke="var(--color-sheet)" strokeWidth={1.5}>
          <animateMotion dur="1.8s" begin={`${Number(p.data.delay ?? 0)}s`} repeatCount="indefinite" path={d} />
        </circle>
      ) : null}
    </>
  );
}
const EDGE_TYPES = { flow: FlowEdge };

/** The changed symbol that reaches the most: a first picture worth looking at. */
function widest(r: AnalysisResult) {
  const n = new Map<string, number>();
  for (const f of r.impactFindings) n.set(f.sourceSymbolId, (n.get(f.sourceSymbolId) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? r.changedSymbols[0]?.symbolId;
}

// Opaque fills: edges run behind the nodes.
const NODE_TONE = {
  changed: "!border-[1.5px] !border-ink !bg-butter !shadow-[0_3px_0_var(--color-ink)]",
  affected: "!border-2 !border-pencil !bg-sheet !shadow-[0_3px_0_var(--color-pencil)]",
  focus: "!border-2 !border-ink !bg-sheet !shadow-[0_3px_0_var(--color-ink)]",
  plain: "!border-[1.5px] !border-ink/30 !bg-sheet",
} as const;

function NodeLabel({ id, kind, tone }: { id: string; kind: string; tone: keyof typeof NODE_TONE }) {
  const { name, file } = splitSymbol(id);
  return (
    <span className="block leading-tight">
      <span className="block truncate font-mono text-[12px] font-semibold text-ink">{name}</span>
      <span className="block truncate font-mono text-[10.5px] text-muted">
        {kind} | {file}
      </span>
      <span className="sr-only">
        {tone === "changed" ? ", đã thay đổi" : tone === "affected" ? ", bị ảnh hưởng" : ""}
      </span>
    </span>
  );
}
