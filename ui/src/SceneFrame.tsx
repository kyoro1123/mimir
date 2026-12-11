import { memo } from "react";
import { useViewportStore, type Node, type NodeProps } from "@xyflow/react";

export type FrameData = { title: string; count: number; active: boolean; dim: boolean };
export type FrameNode = Node<FrameData, "scene">;

/** Background frame around the labels of one source file (one scene). */
function SceneFrameImpl({ data }: NodeProps<FrameNode>) {
  const far = useViewportStore((s) => s.transform[2] < 0.35);
  return (
    <div className={`scene-frame ${data.active ? "active" : ""} ${data.dim ? "dim" : ""}`}>
      <div className={`scene-title ${far ? "far" : ""}`}>
        {data.title}
        {!far && <span className="muted"> · {data.count} 段</span>}
      </div>
    </div>
  );
}

export const SceneFrame = memo(SceneFrameImpl);
