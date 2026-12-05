"use client";

import { type CSSProperties, useState } from "react";
import { links } from "@/lib/content";
import { creators } from "@/lib/creators";
import { Avatar } from "./Avatar";
import { Reveal } from "./Reveal";
import styles from "./Themes.module.css";

const themes = [
  {
    id: "sunrise",
    name: "Sunrise",
    bg: "#FFF1E4",
    word: "#1B1B1F",
    accent: "#FF6B3D",
    display: "Archivo Black",
    motion: "slam",
    weight: 900,
  },
  {
    id: "ink",
    name: "Ink",
    bg: "#131316",
    word: "#F4F1EA",
    accent: "#B6F25C",
    display: "Inter Tight",
    motion: "rise",
    weight: 700,
  },
  {
    id: "pool",
    name: "Pool",
    bg: "#DCEFFF",
    word: "#0B2540",
    accent: "#2F7BFF",
    display: "Space Grotesk",
    motion: "pop",
    weight: 600,
  },
] as const;

type Theme = (typeof themes)[number];

const toJson = (t: Theme) => `{
  "extends": "backdrop/base",
  "palette": {
    "background": "${t.bg}",
    "word": "${t.word}",
    "accent": "${t.accent}"
  },
  "type": { "display": "${t.display}" },
  "motion": { "wordIn": "${t.motion}" }
}`;

export function Themes() {
  const [theme, setTheme] = useState<Theme>(themes[0]);

  const vars = {
    "--t-bg": theme.bg,
    "--t-word": theme.word,
    "--t-accent": theme.accent,
    "--t-weight": theme.weight,
  } as CSSProperties;

  return (
    <section id="themes" className={`section ${styles.section}`}>
      <div className={`container ${styles.split}`}>
        <Reveal>
          <p className="eyebrow">Skills & themes</p>
          <h2 className="section-title">A new look is one file.</h2>
          <p className="section-lead">
            A <strong>skill</strong> is a folder holding a recipe your agent follows, plus web-style
            templates. A <strong>theme</strong> is colours, type, motion and sound, and it can
            extend another theme. Restyle any edit without re-cutting it.
          </p>
          <div className={styles.chips}>
            {themes.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={t.id === theme.id}
                className={styles.chip}
                onClick={() => setTheme(t)}
              >
                <span
                  className={styles.swatch}
                  style={{ background: t.bg, boxShadow: `inset 0 0 0 5px ${t.accent}` }}
                />
                {t.name}
              </button>
            ))}
          </div>
          <a className={`btn btn-light ${styles.more}`} href={links.skills}>
            How skills work <span className="btn-arrow">→</span>
          </a>
        </Reveal>

        <Reveal index={1} className={styles.stage}>
          <div className={styles.phone} style={vars} aria-hidden="true">
            <p key={theme.id} className={styles.cap} data-motion={theme.motion}>
              Same cuts.
              <br />
              <b>New look.</b>
            </p>
            <div className={styles.subject}>
              <Avatar creator={creators[8]} talking cutout />
            </div>
          </div>
          <pre className={styles.code} aria-live="polite">
            <span className={styles.comment}>{`// themes/${theme.id}.json`}</span>
            {"\n"}
            <code>{toJson(theme)}</code>
          </pre>
        </Reveal>
      </div>
    </section>
  );
}
