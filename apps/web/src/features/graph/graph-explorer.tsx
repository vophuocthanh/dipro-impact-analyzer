"use client";
import type { AnalysisResult } from "@dipro/domain";
import { useQuery } from "@tanstack/react-query";
import { Background, Controls, type Edge, MarkerType, type Node, Position, ReactFlow } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useMemo, useState } from "react";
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
        className: `!w-[230px] !rounded-md !px-2 !py-1.5 !text-left ${NODE_TONE[tone]} ${
          onPath.nodes.size && !onPath.nodes.has(n.id) ? "opacity-35" : ""
        }`,
      };
    });
    const edges: Edge[] = g.edges.map((e) => {
      const hot = onPath.edges.has(`${e.to}>${e.from}`) || onPath.edges.has(`${e.from}>${e.to}`);
      return {
        id: `${e.from}>${e.to}>${e.kind}`,
        // Drawn from the dependency to its user, the direction impact travels.
        source: e.to,
        target: e.from,
        markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
        style: {
          stroke: hot ? "var(--color-pencil)" : "var(--color-muted)",
          strokeWidth: hot ? 2.5 : 1 + e.confidence,
          strokeDasharray: e.confidence < 1 ? "4 3" : undefined,
          opacity: onPath.edges.size && !hot ? 0.25 : 1,
        },
      };
    });
    return { nodes, edges };
  }, [graph.data, focus, changed, affected, onPath]);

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
        <label className="min-w-64 flex-1">
          <span className="block text-sm font-medium">Symbol ở giữa</span>
          <select
            className="field mt-1 font-mono"
            value={focus}
            onChange={(e) => (setCenter(e.target.value), setTarget(""))}
          >
            {choices.map(
              ([group, ids]) =>
                ids.length > 0 && (
                  <optgroup key={group} label={group}>
                    {ids.map((c) => (
                      <option key={c} value={c}>
                        {splitSymbol(c).name} | {splitSymbol(c).file}
                      </option>
                    ))}
                  </optgroup>
                ),
            )}
          </select>
        </label>
        <label>
          <span className="block text-sm font-medium">Số bước</span>
          <select className="field mt-1 w-24" value={depth} onChange={(e) => setDepth(Number(e.target.value))}>
            {[1, 2, 3].map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </label>
        <label className="min-w-64 flex-1">
          <span className="block text-sm font-medium">Tô đậm đường tới symbol</span>
          <select className="field mt-1 font-mono" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Không chọn</option>
            {(graph.data?.nodes ?? [])
              .filter((n) => n.id !== focus)
              .map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name} | {n.filePath}
                </option>
              ))}
          </select>
        </label>
      </div>

      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted">
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="size-3.5 rounded-sm border border-ink bg-[#f7e28b]" /> Đã thay đổi
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="size-3.5 rounded-sm border-2 border-pencil bg-sheet" /> Bị ảnh hưởng
        </li>
        <li>Trái: thứ nó phụ thuộc. Phải: nơi dùng nó.</li>
        <li>Nét đứt: quan hệ suy luận, chưa được TypeChecker chứng minh.</li>
        <li>Bấm vào một ô để đưa nó vào giữa.</li>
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

      <div className="panel mt-3 h-[max(26rem,calc(100dvh-21rem))] overflow-hidden">
        {graph.isError ? (
          <p className="p-4 text-pencil">{graph.error.message}</p>
        ) : !graph.data ? (
          <p className="p-4 text-muted">
            {focus || !r ? "Đang dựng đồ thị (lần đầu có thể mất vài giây)…" : "Không có symbol nào để vẽ."}
          </p>
        ) : (
          <ReactFlow
            key={`${focus} ${depth}`} // fit the view again when the graph changes
            nodes={nodes}
            edges={edges}
            fitView
            minZoom={0.1}
            nodesConnectable={false}
            onlyRenderVisibleElements
            onNodeClick={(_, n) => (setCenter(n.id), setTarget(""))}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={24} size={1} color="var(--color-rule)" />
            <Controls showInteractive={false} />
          </ReactFlow>
        )}
      </div>
    </div>
  );
}

/** The changed symbol that reaches the most: a first picture worth looking at. */
function widest(r: AnalysisResult) {
  const n = new Map<string, number>();
  for (const f of r.impactFindings) n.set(f.sourceSymbolId, (n.get(f.sourceSymbolId) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? r.changedSymbols[0]?.symbolId;
}

// Opaque fills: edges run behind the nodes.
const NODE_TONE = {
  changed: "!border-ink !bg-[#f7e28b]",
  affected: "!border-pencil !border-2 !bg-sheet",
  focus: "!border-ink !border-2 !bg-sheet",
  plain: "!border-rule !bg-sheet",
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
