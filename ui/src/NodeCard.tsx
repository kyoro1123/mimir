import { memo } from "react";
import { Handle, Position, useViewportStore, type Node, type NodeProps } from "@xyflow/react";
import { Clapperboard, MessageSquare, Repeat } from "lucide-react";
import type { StoryNode } from "./api";
import { Thumb } from "./Thumb";

export type CardData = {
  node: StoryNode;
  current: boolean;
  visited: boolean;
  dim: boolean;
};

export type CardNode = Node<CardData, "card">;

const COMPACT_BELOW = 0.5;

function Cover({ node }: { node: StoryNode }) {
  const c = node.cover;
  if (!c) return <div className="cover cover-empty">{node.lines > 0 && <MessageSquare size={26} strokeWidth={1.5} />}</div>;
  if (c.kind === "movie") return <div className="cover cover-empty"><Clapperboard size={26} strokeWidth={1.5} /></div>;
  return <Thumb className="cover" file={c.file} width={320} draggable={false} />;
}

function NodeCardImpl({ data }: NodeProps<CardNode>) {
  const compact = useViewportStore((s) => s.transform[2] < COMPACT_BELOW);
  const { node, current, visited, dim } = data;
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
            {node.lines > 0 && <span>{node.lines} 句</span>}
            {node.choices > 0 && (
              <span className={node.key_choices ? "key" : ""} title={node.key_choices ? `${node.key_choices} 个会影响后面的剧情` : undefined}>
                {node.choices} 个选择
              </span>
            )}
            {node.loop && <Repeat size={12} />}
            {node.root === "start" && <span className="tag">起点</span>}
          </div>
        )}
      </div>
      <Handle type="source" position={Position.Bottom} className="handle" />
    </div>
  );
}

export const NodeCard = memo(NodeCardImpl);
