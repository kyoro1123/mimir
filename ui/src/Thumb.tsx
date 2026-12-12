// A game image, scaled down and cached. Until it is ready (or when it cannot be
// made: not cached and the game is not running) the box stays empty.

import { useEffect, useState, type ImgHTMLAttributes } from "react";
import { api } from "./api";
import { useStore } from "./store";

type Props = { file: string; width: number } & ImgHTMLAttributes<HTMLImageElement>;

export function Thumb({ file, width, ...img }: Props) {
  const [src, setSrc] = useState<string>();
  const connected = useStore((s) => s.status.connected); // the game can make what is not cached yet
  useEffect(() => {
    let alive = true;
    api.media(file, width).then((u) => alive && setSrc(u), () => {});
    return () => {
      alive = false;
    };
  }, [file, width, connected]);
  return <img src={src} alt="" {...img} />;
}
