import { useEffect, useRef, useState, type CSSProperties } from "react";

/**
 * Renders an image as live ASCII. The image is sampled once on a canvas and turned into text;
 * a second, brighter copy of the same text is revealed under the pointer with a CSS mask, so
 * moving over the crest "lights" it with no re-render and no per-frame JavaScript work.
 * ASCII look inspired by ascii-magic.com (a free web tool); the renderer here is original code.
 */
const RAMP = " .,:;-=+*#%@";
const CELL = 0.6; // IBM Plex Mono advance width over line height

export function AsciiCrest({ src, label, cols = 132 }: { src: string; label: string; cols?: number }) {
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let dead = false;
    const img = new Image();
    img.onload = () => {
      if (dead) return;
      try {
        const rows = Math.round(cols * CELL);
        const canvas = document.createElement("canvas");
        canvas.width = cols;
        canvas.height = rows;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("no canvas");
        ctx.drawImage(img, 0, 0, cols, rows);
        const { data } = ctx.getImageData(0, 0, cols, rows);
        const lines: string[] = [];
        for (let y = 0; y < rows; y++) {
          let line = "";
          for (let x = 0; x < cols; x++) {
            const i = (y * cols + x) * 4;
            const lum = (0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!) / 255;
            const v = Math.pow(lum * (data[i + 3]! / 255), 0.75);
            line += RAMP[Math.min(RAMP.length - 1, Math.floor(v * RAMP.length))];
          }
          lines.push(line);
        }
        setText(lines.join("\n"));
      } catch {
        setFailed(true);
      }
    };
    img.onerror = () => !dead && setFailed(true);
    img.src = src;
    return () => {
      dead = true;
    };
  }, [src, cols]);

  function onMove(e: React.PointerEvent<HTMLDivElement>) {
    const el = box.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${e.clientX - r.left}px`);
    el.style.setProperty("--my", `${e.clientY - r.top}px`);
    el.dataset.lit = "1";
  }

  if (failed) return <img className="crest-img" src={src} alt={label} />;

  return (
    <div
      ref={box}
      className="crest"
      style={{ "--cols": cols } as CSSProperties}
      role="img"
      aria-label={label}
      onPointerMove={onMove}
      onPointerLeave={() => box.current && delete box.current.dataset.lit}
    >
      <pre className="crest-base" aria-hidden>{text ?? ""}</pre>
      <pre className="crest-hot" aria-hidden>{text ?? ""}</pre>
    </div>
  );
}
