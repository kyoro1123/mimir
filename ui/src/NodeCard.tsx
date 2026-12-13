import { memo } from "react";
import { Handle, Position, useViewportStore, type Node, type NodeProps } from "@xyflow/react";
import type { CSSProperties } from "react";
import { Clapperboard, Flag, MessageSquare, Repeat, Split } from "lucide-react";
import { Count } from "./Count";
import type { StoryNode } from "./api";
import { Thumb } from "./Thumb";
import { useT } from "./i18n";

type CardData = {
  node: StoryNode;
  current: boolean;
  visited: boolean;
  dim: boolean;
  /** Its scene group's hue: tints a card without a picture. */
  hue: number | null;
};

export type CardNode = Node<CardData, "card">;

export const COMPACT_BELOW = 0.5;

function Cover({ node, hue }: { node: StoryNode; hue: number | null }) {
  const c = node.cover;
  if (!c || c.kind === "movie")
    return (
      <div className="cover cover-empty" style={{ "--hue": hue ?? 225 } as CSSProperties}>
        {c && <Clapperboard size={22} strokeWidth={1.5} />}
      </div>
    );
  return <Thumb className="cover" file={c.file} width={320} draggable={false} />;
}

function NodeCardImpl({ data }: NodeProps<CardNode>) {
  const t = useT();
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
    <div className={cls}>
      <Handle type="target" position={Position.Top} className="handle" />
      {!compact && <Cover node={node} hue={data.hue} />}
      <div className="card-body">
        <div className="card-title">{node.title}</div>
        {!compact && (
          <div className="card-meta">
            {node.lines > 0 && <Count icon={MessageSquare} n={node.lines} tip={t("count.lines", { n: node.lines })} />}
            {node.choices > 0 && (
              <span className={node.keyChoices ? "key" : ""}>
                <Count
                  icon={Split}
                  n={node.choices}
                  tip={[t("count.choices", { n: node.choices }), ...(node.keyChoices ? [t("card.keyChoices", { n: node.keyChoices })] : [])].join("\n")}
                />
              </span>
            )}
            {node.loop && <Repeat size={12} />}
            {node.root === "start" && <Flag size={12} />}
          </div>
        )}
      </div>
      <Handle type="source" position={Position.Bottom} className="handle" />
    </div>
  );
}

export const NodeCard = memo(NodeCardImpl);
