// A titled frame behind the scenes of one group on the map; from far away only its title, large.

import { memo, type CSSProperties } from "react";
import { useViewportStore, type Node, type NodeProps } from "@xyflow/react";

type FrameData = { title: string; count: number; hue: number; active: boolean; dim: boolean };
export type FrameNode = Node<FrameData, "scene">;

/** Background frame around one scene group (core/groups.ts). */
function SceneFrameImpl({ data }: NodeProps<FrameNode>) {
  const far = useViewportStore((s) => s.transform[2] < 0.35);
  return (
    <div
      className={`scene-frame ${data.active ? "active" : ""} ${data.dim ? "dim" : ""}`}
      style={{ "--hue": data.hue } as CSSProperties}
    >
      <div className={`scene-title ${far ? "far" : ""}`}>
        {data.title}
        {!far && <span className="muted"> · {data.count}</span>}
      </div>
    </div>
  );
}

export const SceneFrame = memo(SceneFrameImpl);
