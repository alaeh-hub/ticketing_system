import { useEffect, useRef } from "react";

/**
 * Text that resolves left to right out of ASCII noise when the pointer enters it.
 * The effect idea follows the MIT-licensed "ascii-glitch-ripple" from Vengeance UI
 * (https://www.vengenceui.com); this is a small independent implementation.
 * Screen readers always get the plain text.
 */
const NOISE = "▒░#%&*+=-:;<>/\\|01";

export function Scramble({ text, className }: { text: string; className?: string }) {
  const el = useRef<HTMLSpanElement>(null);
  const raf = useRef(0);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  function run() {
    const node = el.current;
    if (!node || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    cancelAnimationFrame(raf.current);
    const start = performance.now();
    const duration = 520;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const settled = Math.floor(p * text.length * 1.4);
      node.textContent = [...text]
        .map((ch, i) => (ch === " " || i < settled ? ch : NOISE[Math.floor(Math.random() * NOISE.length)]))
        .join("");
      if (p < 1) raf.current = requestAnimationFrame(tick);
      else node.textContent = text;
    };
    raf.current = requestAnimationFrame(tick);
  }

  return (
    <span className={className} onPointerEnter={run} onFocus={run}>
      <span className="visually-hidden">{text}</span>
      <span ref={el} aria-hidden>{text}</span>
    </span>
  );
}
