import { steps } from "@/lib/content";
import { creators } from "@/lib/creators";
import { Avatar } from "./Avatar";
import styles from "./HowItWorks.module.css";
import { Reveal } from "./Reveal";

// Waveform for step 2: bar heights in px; 0 marks dead air that the edit removes.
const WAVE = [
  6, 14, 22, 10, 18, 26, 12, 0, 0, 0, 0, 8, 20, 30, 16, 24, 12, 0, 0, 0, 10, 22, 14, 28, 18, 8, 0,
  0, 0, 0, 0, 12, 24, 16, 20, 10,
];

function InstallVisual() {
  return (
    <div className={`${styles.visual} ${styles.term}`} aria-hidden="true">
      <p className={styles.cmd}>
        <span className={styles.prompt}>$</span> npx vyera init
      </p>
      <p style={{ animationDelay: "0.5s" }}>✓ Engine installed</p>
      <p style={{ animationDelay: "0.9s" }}>✓ Connected to your agent</p>
      <p style={{ animationDelay: "1.3s" }}>✓ Ready to edit</p>
    </div>
  );
}

function ClipVisual() {
  return (
    <div className={`${styles.visual} ${styles.clip}`} aria-hidden="true">
      <div className={styles.clipAvatar}>
        <Avatar creator={creators[3]} talking />
      </div>
      <div className={styles.wave}>
        {WAVE.map((h, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: static decorative bars
            key={i}
            className={h === 0 ? styles.silence : undefined}
            style={{ height: `${Math.max(h, 4)}px` }}
          />
        ))}
      </div>
      <p className={styles.clipMeta}>
        <span>2:14</span> → <b>0:58</b>
      </p>
    </div>
  );
}

function ReviseVisual() {
  return (
    <div className={`${styles.visual} ${styles.revise}`} aria-hidden="true">
      <p className={styles.bubble}>make “editor” orange</p>
      <p className={styles.capPill}>
        Your agent is the <b>editor</b>
      </p>
    </div>
  );
}

const visuals = [InstallVisual, ClipVisual, ReviseVisual];

export function HowItWorks() {
  return (
    <section id="how" className="section">
      <div className="container">
        <Reveal className="center">
          <p className="eyebrow">How it works</p>
          <h2 className="section-title">Three steps. No timeline.</h2>
          <p className="section-lead">
            Your agent makes the decisions and Vyera does the heavy lifting: transcription, subject
            cut-out, rendering and the audio mix.
          </p>
        </Reveal>
        <ol className={styles.steps}>
          {steps.map((s, i) => {
            const Visual = visuals[i];
            return (
              <Reveal as="li" key={s.n} index={i} className={styles.step}>
                <Visual />
                <div className={styles.body}>
                  <span className={styles.n}>{s.n}</span>
                  <h3>{s.title}</h3>
                  <p>{s.body}</p>
                  <code>{s.code}</code>
                </div>
              </Reveal>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
