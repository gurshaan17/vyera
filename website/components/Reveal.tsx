"use client";

import { type CSSProperties, type ElementType, type ReactNode, useEffect, useRef } from "react";

interface Props {
  children: ReactNode;
  as?: ElementType;
  className?: string;
  /** Stagger index: each step delays the reveal by 80ms. */
  index?: number;
}

/** Fades its content up the first time it scrolls into view. */
export function Reveal({ children, as: Tag = "div", className, index = 0 }: Props) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          el.dataset.visible = "";
          io.disconnect();
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.1 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <Tag
      ref={ref}
      className={["reveal", className].filter(Boolean).join(" ")}
      style={{ "--i": index } as CSSProperties}
    >
      {children}
    </Tag>
  );
}
