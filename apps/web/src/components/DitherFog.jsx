import { useEffect, useRef } from "react";
import { startDither } from "./dither-core";

// Mount ONCE near the top of the app (e.g. in App.jsx, before the routes).
export default function DitherFog({
  color = "31,78,90", opacity = 0.28, cell = 4, coverage = 0.85, animate = true,
}) {
  const ref = useRef(null);
  useEffect(
    () => startDither(ref.current, { color, cell, coverage, animate }),
    [color, cell, coverage, animate]
  );
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      style={{
        position: "fixed", inset: 0, width: "100vw", height: "100vh",
        zIndex: 0, pointerEvents: "none", opacity, imageRendering: "pixelated",
      }}
    />
  );
}
