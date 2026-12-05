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
  [-4, -31, 0.6, 0.5],
  [14, -22, 1.05, 1],
  [31, -28, 1.45, 1],
  [-39, 6, 1.15, 1],
  [40, -2, 1.35, 1],
  [-24, 24, 1, 1],
  [-19, 24, 0.6, 0.5],
  [-6, 25, 0.65, 0.55],
  [12, 26, 0.95, 1],
  [27, 27, 1.1, 1],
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

const STATEMENT =
  "Vyera isn’t a timeline or a template. It’s an editing engine your agent drives: it cuts the dead air, times every caption to the word, lifts you off the background and mixes the sound. All on your own machine, free, and open all the way down.";

export function HeroStage() {
  const stageRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const hovering = useRef(false);

  const sectionRef = useRef<HTMLElement>(null);

  // Scroll: --s takes the ring apart (0 → 1), then --t reveals the statement word by word.
  useEffect(() => {
    const section = sectionRef.current;
    const stage = stageRef.current;
    if (!section || !stage) return;
    let frame = 0;
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    const update = () => {
      frame = 0;
      const rect = section.getBoundingClientRect();
      const range = rect.height - window.innerHeight;
      const p = range > 0 ? clamp(-rect.top / range) : 0;
      const s = clamp(p / 0.35);
      stage.style.setProperty("--s", s.toFixed(4));
      stage.style.setProperty("--t", clamp((p - 0.3) / 0.55).toFixed(4));
      stage.toggleAttribute("data-scattered", s > 0.35);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);

  // Pointer parallax: ease --mx/--my towards the pointer, idling once it settles.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let tx = 0;
    let ty = 0;
    let x = 0;
    let y = 0;
    let frame = 0;
    const tick = () => {
      x += (tx - x) * 0.06;
      y += (ty - y) * 0.06;
      stage.style.setProperty("--mx", x.toFixed(4));
      stage.style.setProperty("--my", y.toFixed(4));
      frame = Math.abs(tx - x) + Math.abs(ty - y) > 0.001 ? requestAnimationFrame(tick) : 0;
    };
    const onMove = (e: PointerEvent) => {
      tx = (e.clientX / window.innerWidth) * 2 - 1;
      ty = (e.clientY / window.innerHeight) * 2 - 1;
      if (!frame) frame = requestAnimationFrame(tick);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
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
    <section ref={sectionRef} className={styles.section} aria-labelledby="hero-title">
      <span id="creators" className={styles.anchor} />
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
                data-mid={Math.abs(sy) < 16 || undefined}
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
          <p className={styles.works}>
            <span>Works with</span>
            {clients.map((c) => (
              <b key={c}>{c}</b>
            ))}
          </p>
        </div>

        <p className={styles.statement}>
          {STATEMENT.split(" ").map((w, k, all) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: words can repeat
              key={k}
              style={{ "--w": (k / all.length).toFixed(3) } as CSSProperties}
            >
              {w}{" "}
            </span>
          ))}
        </p>
      </div>
    </section>
  );
}
