import { useId } from "react";
import type { Creator } from "@/lib/creators";
import styles from "./Avatar.module.css";

/** Shift a #rrggbb colour towards white (amount > 0) or black (amount < 0). */
function shade(hex: string, amount: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const channel = (c: number) => {
    const target = amount > 0 ? 255 : 0;
    return Math.round(c + (target - c) * Math.abs(amount));
  };
  const r = channel((n >> 16) & 255);
  const g = channel((n >> 8) & 255);
  const b = channel(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

interface Props {
  creator: Creator;
  talking?: boolean;
  /** Drop the card and backdrop, leaving just the subject (as Vyera's cut-out does). */
  cutout?: boolean;
  className?: string;
}

/**
 * A clay-style portrait card for a talking-head creator. Everything is drawn in SVG on a
 * 120×150 canvas, so the card scales cleanly at any size.
 */
export function Avatar({ creator: c, talking = false, cutout = false, className }: Props) {
  const uid = useId().replace(/:/g, "");
  const id = (name: string) => `${name}-${uid}`;
  const has = (a: string) => c.accessories?.includes(a as never) ?? false;

  // The head is drawn on a 64-centred grid, then enlarged and lowered as one group.
  const head = "translate(60 68) scale(1.28) translate(-60 -64)";
  const hairBack = c.hairStyle === "long" || c.hairStyle === "wavy" || c.hairStyle === "bob";

  return (
    <div
      className={[styles.card, cutout && styles.cutout, className].filter(Boolean).join(" ")}
      data-talking={talking || undefined}
      style={
        cutout
          ? undefined
          : { background: `linear-gradient(180deg, ${c.backdrop[0]}, ${c.backdrop[1]})` }
      }
    >
      <svg
        viewBox="0 0 120 150"
        className={styles.svg}
        role="img"
        aria-label={`${c.name}, ${c.niche} creator`}
      >
        <defs>
          <radialGradient id={id("skin")} cx="0.36" cy="0.3" r="0.8">
            <stop offset="0" stopColor={shade(c.skin, 0.28)} />
            <stop offset="0.55" stopColor={c.skin} />
            <stop offset="1" stopColor={shade(c.skin, -0.18)} />
          </radialGradient>
          <radialGradient id={id("hair")} cx="0.35" cy="0.2" r="0.9">
            <stop offset="0" stopColor={shade(c.hair, 0.3)} />
            <stop offset="0.6" stopColor={c.hair} />
            <stop offset="1" stopColor={shade(c.hair, -0.22)} />
          </radialGradient>
          <linearGradient id={id("cloth")} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={shade(c.cloth, 0.2)} />
            <stop offset="1" stopColor={shade(c.cloth, -0.12)} />
          </linearGradient>
          <radialGradient id={id("shadow")} cx="0.5" cy="0" r="1">
            <stop offset="0" stopColor="#000" stopOpacity="0.28" />
            <stop offset="1" stopColor="#000" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* soft studio light behind the subject */}
        {!cutout && <ellipse cx="60" cy="58" rx="54" ry="48" fill="#fff" opacity="0.18" />}

        {/* hair that falls behind the shoulders */}
        {hairBack && (
          <path
            transform={head}
            d={
              c.hairStyle === "bob"
                ? "M30 66 C30 34 90 34 90 66 L92 98 C80 104 40 104 28 98 Z"
                : "M30 64 C28 30 92 30 90 64 L96 128 C80 136 40 136 24 128 Z"
            }
            fill={`url(#${id("hair")})`}
          />
        )}

        {/* neck */}
        <path d="M47 92 L47 112 C52 119 68 119 73 112 L73 92 Z" fill={shade(c.skin, -0.14)} />

        {/* torso */}
        <path
          d="M6 150 C6 126 24 113 46 110 C52 116 68 116 74 110 C96 113 114 126 114 150 Z"
          fill={`url(#${id("cloth")})`}
        />
        <Outfit kind={c.outfit} cloth={c.cloth} skin={c.skin} />
        {has("lav") && <circle cx="72" cy="124" r="2.2" fill="#1c1c1e" />}

        {/* long hair resting over the shoulders */}
        {(c.hairStyle === "long" || c.hairStyle === "wavy") && (
          <path
            transform={head}
            d="M32 80 C30 100 34 118 26 132 C34 134 42 128 44 116 L44 86 Z M88 80 C90 100 86 118 94 132 C86 134 78 128 76 116 L76 86 Z"
            fill={`url(#${id("hair")})`}
          />
        )}

        <g transform={head}>
          {/* ears */}
          <ellipse cx="37" cy="68" rx="4.5" ry="6" fill={shade(c.skin, -0.08)} />
          <ellipse cx="83" cy="68" rx="4.5" ry="6" fill={shade(c.skin, -0.08)} />
          {has("earrings") && (
            <>
              <circle cx="37" cy="77" r="2" fill="#f3d27a" />
              <circle cx="83" cy="77" r="2" fill="#f3d27a" />
            </>
          )}

          {/* head */}
          <ellipse cx="60" cy="64" rx="23" ry="27" fill={`url(#${id("skin")})`} />
          <ellipse cx="60" cy="90" rx="16" ry="4" fill={`url(#${id("shadow")})`} opacity="0.6" />

          {/* face */}
          <ellipse cx="46" cy="74" rx="5" ry="3" fill="#ff8a8a" opacity="0.28" />
          <ellipse cx="74" cy="74" rx="5" ry="3" fill="#ff8a8a" opacity="0.28" />
          <g className={styles.eyes}>
            <ellipse cx="51.5" cy="64" rx="3" ry="3.8" fill="#1d1a1c" />
            <ellipse cx="68.5" cy="64" rx="3" ry="3.8" fill="#1d1a1c" />
            <circle cx="52.6" cy="62.6" r="1.1" fill="#fff" />
            <circle cx="69.6" cy="62.6" r="1.1" fill="#fff" />
          </g>
          <path
            d="M47 56.5 Q51.5 54 56 56"
            stroke={shade(c.hair, -0.25)}
            strokeWidth="1.6"
            strokeLinecap="round"
            fill="none"
            opacity="0.7"
          />
          <path
            d="M64 56 Q68.5 54 73 56.5"
            stroke={shade(c.hair, -0.25)}
            strokeWidth="1.6"
            strokeLinecap="round"
            fill="none"
            opacity="0.7"
          />
          <g className={styles.mouth}>
            <path d="M54.5 78 Q60 84 65.5 78 Q60 80.5 54.5 78 Z" fill="#4a1f24" />
          </g>

          {has("beard") && (
            <path
              d="M38 66 C40 92 50 96 60 96 C70 96 80 92 82 66 C78 78 72 84 60 84 C48 84 42 78 38 66 Z"
              fill={`url(#${id("hair")})`}
            />
          )}

          <HairFront style={c.hairStyle} fill={`url(#${id("hair")})`} />

          {has("glasses") && (
            <g fill="none" stroke="#1d1a1c" strokeWidth="1.8">
              <circle cx="51.5" cy="64" r="7" />
              <circle cx="68.5" cy="64" r="7" />
              <path d="M58.5 64 H61.5" />
            </g>
          )}
          {has("beanie") && (
            <g>
              <path d="M34 54 C34 22 86 22 86 54 Z" fill={shade(c.hair, 0.1)} />
              <rect x="32" y="48" width="56" height="10" rx="5" fill={shade(c.hair, -0.1)} />
            </g>
          )}
          {has("headphones") && (
            <g>
              <path
                d="M33 66 C30 26 90 26 87 66"
                fill="none"
                stroke="#f1ede6"
                strokeWidth="4.5"
                strokeLinecap="round"
              />
              <rect x="27" y="60" width="10" height="16" rx="5" fill="#f1ede6" />
              <rect x="83" y="60" width="10" height="16" rx="5" fill="#f1ede6" />
            </g>
          )}
        </g>
      </svg>
    </div>
  );
}

function Outfit({ kind, cloth, skin }: { kind: Creator["outfit"]; cloth: string; skin: string }) {
  switch (kind) {
    case "turtle":
      return <rect x="47" y="104" width="26" height="12" rx="6" fill={shade(cloth, 0.08)} />;
    case "hoodie":
      return (
        <g>
          <path
            d="M36 112 C42 124 78 124 84 112 C78 116 42 116 36 112 Z"
            fill={shade(cloth, -0.1)}
          />
          <path d="M55 120 V134 M65 120 V134" stroke={shade(cloth, -0.25)} strokeWidth="1.4" />
        </g>
      );
    case "jacket":
      return (
        <g>
          <path d="M50 112 L60 136 L70 112 C66 116 54 116 50 112 Z" fill="#f7f4ee" />
          <path d="M44 110 L58 140 L50 150 L34 150 Z" fill={shade(cloth, -0.08)} />
          <path d="M76 110 L62 140 L70 150 L86 150 Z" fill={shade(cloth, -0.08)} />
        </g>
      );
    default:
      return <path d="M50 111 C54 120 66 120 70 111" fill={shade(skin, -0.14)} />;
  }
}

function HairFront({ style, fill }: { style: Creator["hairStyle"]; fill: string }) {
  switch (style) {
    case "bob":
      return (
        <path d="M35 64 C33 36 87 36 85 64 C80 52 72 46 60 47 C48 46 40 52 35 64 Z" fill={fill} />
      );
    case "long":
    case "wavy":
      return (
        <path d="M35 70 C30 34 90 34 85 70 C82 56 74 46 62 44 C58 52 46 56 35 70 Z" fill={fill} />
      );
    case "curly":
      return (
        <g fill={fill}>
          {[
            [40, 50, 9],
            [50, 41, 10],
            [62, 38, 10],
            [73, 42, 10],
            [81, 51, 8],
            [36, 60, 6],
            [84, 60, 6],
            [56, 46, 7],
            [68, 47, 7],
          ].map(([cx, cy, r]) => (
            <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r} />
          ))}
        </g>
      );
    case "buns":
      return (
        <g fill={fill}>
          <circle cx="40" cy="38" r="9" />
          <circle cx="80" cy="38" r="9" />
          <path d="M36 62 C34 36 86 36 84 62 C78 50 68 47 60 50 C52 47 42 50 36 62 Z" />
        </g>
      );
    case "short":
      return (
        <path d="M37 60 C34 34 86 32 83 60 C78 48 66 42 52 46 C44 48 40 54 37 60 Z" fill={fill} />
      );
    case "spiky":
      return (
        <path
          d="M37 60 L36 44 L44 46 L45 34 L53 41 L58 30 L64 40 L72 32 L74 43 L83 40 L83 60 C76 48 66 46 58 48 C48 48 42 52 37 60 Z"
          fill={fill}
        />
      );
    default:
      return null;
  }
}
