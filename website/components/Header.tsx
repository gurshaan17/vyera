"use client";

import { useEffect, useState } from "react";
import { links } from "@/lib/content";
import styles from "./Header.module.css";
import { Logo } from "./Logo";

const nav = [
  { href: "#how", label: "How it works" },
  { href: "#creators", label: "Creators" },
  { href: "#themes", label: "Themes" },
  { href: "#roadmap", label: "Roadmap" },
];

export function Header() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={styles.header}
      data-scrolled={scrolled || undefined}
      data-open={open || undefined}
    >
      <div className={styles.inner}>
        <a className={styles.brand} href="/" aria-label="Vyera home">
          <Logo />
          Vyera
        </a>

        <nav className={styles.nav} id="primary-nav" aria-label="Primary">
          {nav.map((item) => (
            <a key={item.href} href={item.href} onClick={() => setOpen(false)}>
              {item.label}
            </a>
          ))}
          <a className={styles.navMobileOnly} href={links.spec} onClick={() => setOpen(false)}>
            Read the spec
          </a>
        </nav>

        <div className={styles.actions}>
          <a className={styles.textLink} href={links.spec}>
            Spec
          </a>
          <a className="btn btn-dark" href={links.repo}>
            Star on GitHub
          </a>
          <button
            type="button"
            className={styles.menu}
            aria-label="Menu"
            aria-expanded={open}
            aria-controls="primary-nav"
            onClick={() => setOpen((v) => !v)}
          >
            <span />
            <span />
          </button>
        </div>
      </div>
    </header>
  );
}
