import { links, pipeline, principles, roadmap, statusLabel } from "@/lib/content";
import { creators } from "@/lib/creators";
import { Avatar } from "./Avatar";
import { Logo } from "./Logo";
import { Reveal } from "./Reveal";
import styles from "./Sections.module.css";

export function Principles() {
  return (
    <section id="principles" className="section">
      <div className="container">
        <Reveal className="center">
          <p className="eyebrow">Principles</p>
          <h2 className="section-title">Made to be owned, not rented.</h2>
        </Reveal>
        <div className={styles.bento}>
          {principles.map((p, i) => (
            <Reveal
              as="article"
              key={p.title}
              index={i}
              className={i === 0 ? `${styles.tile} ${styles.tileDark}` : styles.tile}
            >
              <span className={styles.stat} aria-hidden="true">
                {p.stat}
              </span>
              <div>
                <h3>{p.title}</h3>
                <p>{p.body}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

export function Engine() {
  return (
    <div className={styles.dark}>
      <section id="pipeline" className="section">
        <div className="container">
          <Reveal>
            <p className="eyebrow">Under the hood</p>
            <h2 className="section-title">Analyse once. Edit freely. Render exactly.</h2>
          </Reveal>
          <ol className={styles.pipeline}>
            {pipeline.map((p, i) => (
              <Reveal as="li" key={p.title} index={i} className={styles.stage}>
                <span className={styles.stageN}>{String(i + 1).padStart(2, "0")}</span>
                <h3>{p.title}</h3>
                <p>{p.body}</p>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>

      <section id="roadmap" className={`section ${styles.roadmapSection}`}>
        <div className="container">
          <Reveal>
            <p className="eyebrow">Roadmap</p>
            <h2 className="section-title">Where we are.</h2>
          </Reveal>
          <ol className={styles.roadmap}>
            {roadmap.map((m, i) => (
              <Reveal as="li" key={m.id} index={i} className={styles.milestone}>
                <span className={styles.mId} data-status={m.status}>
                  {m.id}
                </span>
                <div>
                  <h3 data-status={m.status}>{m.title}</h3>
                  <p>{m.detail}</p>
                </div>
                <span className={styles.mStatus} data-status={m.status}>
                  {statusLabel[m.status]}
                </span>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>
    </div>
  );
}

export function Closing() {
  const row = [...creators, ...creators];
  return (
    <>
      <section id="contribute" className={`section ${styles.cta}`}>
        <Reveal className="container center">
          <h2 className={styles.ctaTitle}>Build it with us.</h2>
          <p className="section-lead">
            Engine work, skills, themes, sound design and docs: every contribution is welcome. Start
            with the spec and the open issues.
          </p>
          <div className={styles.ctaActions}>
            <a className="btn btn-dark" href={links.repo}>
              View on GitHub <span className="btn-arrow">→</span>
            </a>
            <a className="btn btn-light" href={links.contributing}>
              Contributing guide
            </a>
          </div>
        </Reveal>
        <div className={styles.marquee} aria-hidden="true">
          <div className={styles.track}>
            {row.map((c, i) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: the row repeats on purpose
                key={i}
                className={styles.marqueeItem}
              >
                <Avatar creator={c} />
              </div>
            ))}
          </div>
        </div>
      </section>

      <footer className={styles.footer}>
        <div className={`container ${styles.footerInner}`}>
          <span className={styles.footerBrand}>
            <Logo size={22} /> Vyera
          </span>
          <nav className={styles.footerLinks} aria-label="Footer">
            <a href={links.repo}>GitHub</a>
            <a href={links.spec}>Spec</a>
            <a href={links.contributing}>Contribute</a>
            <a href={links.license}>Apache-2.0</a>
          </nav>
          <span>No cookies. No ad trackers.</span>
        </div>
        <p className={styles.wordmark} aria-hidden="true">
          vyera
        </p>
      </footer>
    </>
  );
}
