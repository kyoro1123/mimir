import { memo } from "react";
import { Handle, Position, useViewportStore, type Node, type NodeProps } from "@xyflow/react";
import type { StoryNode } from "./api";
import { Thumb } from "./Thumb";

export type CardData = {
  node: StoryNode;
  current: boolean;
  visited: boolean;
  dim: boolean;
  snapshot: boolean;
};

export type CardNode = Node<CardData, "card">;

const COMPACT_BELOW = 0.5;

function Cover({ node }: { node: StoryNode }) {
  const c = node.cover;
  if (!c) return <div className="cover cover-empty">{node.lines ? "💬" : "⋯"}</div>;
  if (c.kind === "movie") return <div className="cover cover-empty">🎬</div>;
  return <Thumb className="cover" file={c.file} width={320} draggable={false} />;
}

function NodeCardImpl({ data }: NodeProps<CardNode>) {
  const compact = useViewportStore((s) => s.transform[2] < COMPACT_BELOW);
  const { node, current, visited, dim, snapshot } = data;
  const cls = [
    "card",
    compact ? "compact" : "",
    current ? "current" : "",
    visited ? "visited" : "unvisited",
    dim ? "dim" : "",
    node.root === "orphan" ? "orphan" : "",
  ].join(" ");

  return (
    <div className={cls} title={node.labels.join(", ")}>
      <Handle type="target" position={Position.Top} className="handle" />
      {!compact && <Cover node={node} />}
      <div className="card-body">
        <div className="card-title">{node.title}</div>
        {!compact && (
          <div className="card-meta">
            <span>{node.lines} 句</span>
            {node.choices > 0 && (
              <span className={node.key_choices ? "key" : ""} title={`节点内 ${node.choices} 处选择，其中 ${node.key_choices} 处会在后续剧情被判断`}>
                ◇{node.choices}{node.key_choices > 0 && <>·<b>★{node.key_choices}</b></>}
              </span>
            )}
            {node.loop && <span title="包含循环 / 对话循环">↻</span>}
            {snapshot && <span title="有存档快照：可精确跳转">◉</span>}
            {node.root === "start" && <span className="tag">起点</span>}
          </div>
        )}
      </div>
      <Handle type="source" position={Position.Bottom} className="handle" />
    </div>
  );
}

export const NodeCard = memo(NodeCardImpl);
