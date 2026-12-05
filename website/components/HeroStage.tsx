"use client";

import { type CSSProperties, useEffect, useRef, useState } from "react";
import { clients, links } from "@/lib/content";
import { creators } from "@/lib/creators";
import { Avatar } from "./Avatar";
import styles from "./HeroStage.module.css";

/**
 * Where each card lands once the ring breaks apart on scroll: x in vw and y in vh from the
 * stage centre, a scale, and an opacity (small, faint cards read as further away).
 */
const SCATTER: [number, number, number, number][] = [
  [-38, -30, 1.5, 1],
  [-15, -22, 0.95, 1],
  [-1, -16, 0.6, 0.5],
  [14, -22, 1.05, 1],
  [31, -28, 1.45, 1],
  [-35, 2, 1.2, 1],
  [40, -2, 1.35, 1],
  [-24, 24, 1, 1],
  [-16, 18, 0.6, 0.5],
  [-5, 23, 0.65, 0.55],
  [12, 26, 0.95, 1],
  [25, 20, 1.15, 1],
  [36, 31, 1.3, 1],
  [-39, 38, 1.4, 1],
  [-12, 39, 1.05, 1],
  [17, 40, 1.4, 1],
  [44, -38, 0.7, 0.55],
  [-46, -7, 0.7, 0.55],
  [5, -38, 0.8, 0.8],
  [47, 14, 0.75, 0.55],
];

const WORD_MS = 190;

export function HeroStage() {
  const stageRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const hovering = useRef(false);

  // Pointer parallax: ease --mx/--my towards the pointer on every frame.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let tx = 0;
    let ty = 0;
    let x = 0;
    let y = 0;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      tx = (e.clientX / window.innerWidth) * 2 - 1;
      ty = (e.clientY / window.innerHeight) * 2 - 1;
    };
    const tick = () => {
      x += (tx - x) * 0.06;
      y += (ty - y) * 0.06;
      stage.style.setProperty("--mx", x.toFixed(4));
      stage.style.setProperty("--my", y.toFixed(4));
      frame = requestAnimationFrame(tick);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    frame = requestAnimationFrame(tick);
    return () => {
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(frame);
    };
  }, []);

  // Every few seconds a different creator speaks a line, captioned word by word.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timer: ReturnType<typeof setTimeout>;
    let last = -1;
    const next = () => {
      if (!hovering.current) {
        let i = Math.floor(Math.random() * creators.length);
        if (i === last) i = (i + 7) % creators.length;
        last = i;
        setActive(i);
        const words = creators[i].line.split(" ").length;
        timer = setTimeout(
          () => {
            setActive(null);
            timer = setTimeout(next, 700);
          },
          words * WORD_MS + 1600,
        );
      } else {
        timer = setTimeout(next, 1000);
      }
    };
    timer = setTimeout(next, 1800);
    return () => clearTimeout(timer);
  }, []);

  return (
    <section className={styles.section} aria-labelledby="hero-title">
      <div className={styles.stage} ref={stageRef}>
        <div className={styles.ring} aria-hidden="true">
          {creators.map((c, i) => {
            const [sx, sy, ss, so] = SCATTER[i % SCATTER.length];
            const vars = {
              "--a": `${(i / creators.length) * 360 - 90}deg`,
              "--i": i,
              "--d": ((i * 7) % 10) / 25,
              "--sx": sx,
              "--sy": sy,
              "--ss": ss,
              "--so": so,
              "--depth": ss,
              "--bob": `${5 + (i % 4)}s`,
              "--bob-delay": `${-i * 0.7}s`,
              "--blink-delay": `${(i * 0.83) % 5}s`,
            } as CSSProperties;
            const talking = active === i;
            return (
              <div
                key={c.name}
                className={styles.slot}
                style={vars}
                data-active={talking || undefined}
              >
                <div className={styles.pop}>
                  <div className={styles.bob}>
                    <div
                      className={styles.hit}
                      onPointerEnter={() => {
                        hovering.current = true;
                        setActive(i);
                      }}
                      onPointerLeave={() => {
                        hovering.current = false;
                        setActive(null);
                      }}
                    >
                      <Avatar creator={c} talking={talking} />
                    </div>
                    {talking && (
                      <p className={styles.caption}>
                        <span className={styles.who}>
                          {c.name} · {c.niche}
                        </span>
                        <span className={styles.line}>
                          {c.line.split(" ").map((w, k) => (
                            <span
                              // biome-ignore lint/suspicious/noArrayIndexKey: words can repeat
                              key={k}
                              className={styles.word}
                              style={{ animationDelay: `${k * WORD_MS}ms` }}
                            >
                              {w}{" "}
                            </span>
                          ))}
                        </span>
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className={styles.copy}>
          <h1 id="hero-title" className={styles.title}>
            Your agent is
            <br />
            the editor
          </h1>
          <p className={styles.lead}>
            Free, open-source video editing for AI agents. Hand over a raw clip and get back a
            finished short, made on your own machine.
          </p>
          <div className={styles.actions}>
            <a className="btn btn-dark" href={links.repo}>
              Star on GitHub <span className="btn-arrow">→</span>
            </a>
            <a className="btn btn-light" href="#how">
              How it works
            </a>
          </div>
        </div>

        <p className={styles.works}>
          <span>Works with</span>
          {clients.map((c) => (
            <b key={c}>{c}</b>
          ))}
        </p>
      </div>
    </section>
  );
}
