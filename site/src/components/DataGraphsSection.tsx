'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { animate, createDrawable } from 'animejs';

const RUBRIC_SLICES = [
  {
    id: 'technical',
    label: 'Technical match',
    weight: 30,
    color: '#f2f2ef',
    note: 'Core stack, languages, systems fundamentals, and real project proof.',
  },
  {
    id: 'career',
    label: 'Career fit',
    weight: 30,
    color: '#b7bbc3',
    note: 'Role scope, mentorship signal, location/remote fit, and growth path.',
  },
  {
    id: 'experience',
    label: 'Relevant experience',
    weight: 25,
    color: '#ff4a1f',
    note: 'Past internships, shipped software, research, and verified outcomes.',
  },
  {
    id: 'behavioral',
    label: 'Behavioral signals',
    weight: 15,
    color: '#5f6570',
    note: 'Communication, ownership, collaboration, and values alignment.',
  },
] as const;

const SCORE_BANDS = [
  { range: '0-29', label: 'Poor', action: 'Skip', pct: 29, tone: 'muted' },
  { range: '30-44', label: 'Weak', action: 'Usually skip', pct: 44, tone: 'muted' },
  { range: '45-59', label: 'Moderate', action: 'Upskill floor (45+)', pct: 59, tone: 'mid' },
  { range: '60-74', label: 'Good', action: 'Apply honestly', pct: 74, tone: 'light' },
  { range: '75-100', label: 'Strong', action: 'Prioritize tailoring', pct: 100, tone: 'accent' },
] as const;

const TOOLKIT_BARS = [
  { label: 'Coding agents', count: 33, max: 33, href: '/docs/agents' },
  { label: 'MCP tools', count: 23, max: 33, href: '/docs/mcp-server' },
  { label: 'CLI helpers', count: 19, max: 33, href: '/docs/cli-tools' },
  { label: 'Modular skills', count: 11, max: 33, href: '/docs/skills' },
  { label: 'ATS & remote feeds', count: 5, max: 33, href: '/docs/internship-finder' },
  { label: 'Field kits', count: 3, max: 33, href: '/docs/skills' },
] as const;

const STATE_NODES = [
  { label: 'drafted', x: 74, y: 66 },
  { label: 'applied', x: 220, y: 66 },
  { label: 'interview', x: 366, y: 66 },
  { label: 'offer', x: 512, y: 66 },
  { label: 'hired', x: 658, y: 66, final: true },
] as const;

const EXIT_NODES = [
  { label: 'withdrawn', x: 220, y: 158, fromX: 220 },
  { label: 'no_response', x: 366, y: 158, fromX: 220 },
  { label: 'rejected', x: 512, y: 158, fromX: 366 },
  { label: 'offer_declined', x: 658, y: 158, fromX: 512, final: true },
] as const;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(cx, cy, r, startAngle);
  const end = polarToCartesian(cx, cy, r, endAngle);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

const RUBRIC_ARCS = (() => {
  const gapDeg = 3.2;
  let cursor = 0;
  return RUBRIC_SLICES.map((slice) => {
    const sweep = (slice.weight / 100) * 360;
    const d = describeArc(105, 105, 78, cursor + gapDeg / 2, cursor + sweep - gapDeg / 2);
    cursor += sweep;
    return { ...slice, d };
  });
})();

export function DataGraphsSection() {
  const [activeSlice, setActiveSlice] = useState<string>('experience');
  const sectionRef = useRef<HTMLElement | null>(null);
  const donutRef = useRef<SVGSVGElement | null>(null);
  const stateRef = useRef<SVGSVGElement | null>(null);

  const sliceObj = RUBRIC_SLICES.find((s) => s.id === activeSlice) ?? RUBRIC_SLICES[2];

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let played = false;
    const obs = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting) || played) return;
        played = true;

        if (donutRef.current) {
          const arcs = createDrawable(donutRef.current.querySelectorAll('.pk-donut-seg'));
          animate(arcs, {
            draw: ['0 0', '0 1'],
            duration: 900,
            delay: (_el, i) => (i ?? 0) * 110,
            ease: 'out(3)',
          });
        }

        const bars = el.querySelectorAll<HTMLElement>('.pk-bar-fill');
        animate(bars, {
          scaleX: [0, 1],
          duration: 850,
          delay: (_el, i) => 60 + (i ?? 0) * 70,
          ease: 'out(3)',
        });

        const nums = el.querySelectorAll<HTMLElement>('.pk-count-num');
        nums.forEach((node) => {
          const target = Number(node.dataset.target || '0');
          const counter = { val: 0 };
          animate(counter, {
            val: target,
            duration: 850,
            ease: 'out(3)',
            onUpdate: () => {
              node.textContent = String(Math.round(counter.val));
            },
          });
        });

        if (stateRef.current) {
          const lines = createDrawable(stateRef.current.querySelectorAll('.pk-state-edge'));
          animate(lines, {
            draw: ['0 0', '0 1'],
            duration: 950,
            delay: (_el, i) => (i ?? 0) * 65,
            ease: 'out(3)',
          });
        }

        obs.disconnect();
      },
      { threshold: 0.16 }
    );

    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const r = 78;

  return (
    <section
      ref={sectionRef}
      className="pk-band pk-band-graphs"
      id="architecture"
      aria-labelledby="graphs-title"
    >
      <div className="pk-container">
        <div className="pk-split-head">
          <h2 id="graphs-title">Transparent scoring and real package anatomy</h2>
          <p className="pk-lead-copy">
            Every figure on this page comes straight from the published repository and scoring code.
            No invented user counts, no synthetic uptime graphs.
          </p>
        </div>

        <div className="pk-graphs-grid">
          {/* Graph 1: Interactive 30/25/15/30 Fit Rubric Donut (elevated contrast card) */}
          <div className="pk-graph-card pk-graph-paper">
            <div className="pk-graph-head">
              <h3>Weighted fit-ranking rubric</h3>
              <Link href="/docs/fit-ranking" className="pk-graph-link">
                Scoring rules
              </Link>
            </div>

            <div className="pk-donut-wrap">
              <svg
                ref={donutRef}
                className="pk-donut-svg"
                viewBox="0 0 210 210"
                role="img"
                aria-label="Fit ranking weights: 30 percent technical match, 30 percent career fit, 25 percent relevant experience, 15 percent behavioral signals"
              >
                <circle
                  cx="105"
                  cy="105"
                  r={r}
                  fill="none"
                  stroke="rgba(255,255,255,0.06)"
                  strokeWidth="22"
                />
                {RUBRIC_ARCS.map((slice) => {
                  const selected = activeSlice === slice.id;
                  return (
                    <path
                      key={slice.id}
                      className="pk-donut-seg"
                      d={slice.d}
                      fill="none"
                      stroke={slice.color}
                      strokeWidth={selected ? 26 : 20}
                      strokeLinecap="butt"
                      style={{ cursor: 'pointer', transition: 'stroke-width 180ms ease' }}
                      onMouseEnter={() => setActiveSlice(slice.id)}
                      onClick={() => setActiveSlice(slice.id)}
                    />
                  );
                })}
                <text x="105" y="100" textAnchor="middle" className="pk-donut-big">
                  {sliceObj.weight}%
                </text>
                <text x="105" y="122" textAnchor="middle" className="pk-donut-sub">
                  {sliceObj.label}
                </text>
              </svg>

              <div className="pk-donut-legend">
                {RUBRIC_SLICES.map((slice) => (
                  <button
                    key={slice.id}
                    type="button"
                    className={`pk-legend-btn${activeSlice === slice.id ? ' is-active' : ''}`}
                    onClick={() => setActiveSlice(slice.id)}
                  >
                    <span className="pk-swatch" style={{ backgroundColor: slice.color }} />
                    <span className="pk-legend-name">{slice.label}</span>
                    <strong>{slice.weight}%</strong>
                  </button>
                ))}
                <p className="pk-legend-note">{sliceObj.note}</p>
              </div>
            </div>

            <div className="pk-bands-row" aria-label="Score bands from 0 to 100">
              {SCORE_BANDS.map((band) => (
                <div key={band.range} className={`pk-score-band is-${band.tone}`}>
                  <strong>{band.range}</strong>
                  <span>{band.label}</span>
                  <small>{band.action}</small>
                </div>
              ))}
            </div>
          </div>

          {/* Graph 2: Real Toolkit Composition Bars */}
          <div className="pk-graph-card">
            <div className="pk-graph-head">
              <h3>Inside placementkit v1.0.1</h3>
              <Link href="/docs/cli-tools" className="pk-graph-link">
                Browse reference
              </Link>
            </div>

            <ul className="pk-bars-list">
              {TOOLKIT_BARS.map((row) => (
                <li key={row.label}>
                  <Link href={row.href} className="pk-bar-row">
                    <div className="pk-bar-top">
                      <span>{row.label}</span>
                      <strong className="pk-count-num" data-target={row.count}>
                        {row.count}
                      </strong>
                    </div>
                    <div className="pk-bar-track">
                      <div
                        className={`pk-bar-fill${row.count === 33 ? ' is-accent' : ''}`}
                        style={{ width: `${Math.round((row.count / row.max) * 100)}%` }}
                      />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>

            <div className="pk-kit-split-wrap">
              <div className="pk-kit-split-label">
                <span>11 modular skills split across 3 disjoint kits</span>
                <span>5 + 2 + 4</span>
              </div>
              <div className="pk-kit-split-bar" role="img" aria-label="Field kits split: discover 5 skills, apply 2 skills, track 4 skills">
                <span className="is-discover" style={{ width: '45.45%' }}>discover (5)</span>
                <span className="is-apply" style={{ width: '18.18%' }}>apply (2)</span>
                <span className="is-track" style={{ width: '36.36%' }}>track (4)</span>
              </div>
            </div>
          </div>

          {/* Graph 3: Application Lifecycle State Machine */}
          <div className="pk-graph-card pk-graph-wide">
            <div className="pk-graph-head">
              <h3>Application status state machine</h3>
              <Link href="/docs/email-sync" className="pk-graph-link">
                Email sync rules
              </Link>
            </div>
            <p className="pk-state-desc">
              Protected final states (<code>hired</code> and <code>offer_declined</code>) cannot be
              silently overwritten by automated inbox sync proposals.
            </p>
            <div className="pk-pipeline-svg-wrap">
              <svg
                ref={stateRef}
                className="pk-state-svg"
                viewBox="0 0 732 204"
                role="img"
                aria-label="Application status lifecycle from drafted through applied, interview, offer, hired, with side exit states withdrawn, no_response, rejected, and offer_declined"
              >
                <path className="pk-state-edge" d="M 128 66 L 166 66" />
                <path className="pk-state-edge" d="M 274 66 L 312 66" />
                <path className="pk-state-edge" d="M 420 66 L 458 66" />
                <path className="pk-state-edge" d="M 566 66 L 604 66" />

                {EXIT_NODES.map((ex) => (
                  <path
                    key={ex.label}
                    className="pk-state-edge is-branch"
                    d={`M ${ex.fromX} 90 C ${ex.fromX} 126, ${ex.x} 112, ${ex.x} 134`}
                  />
                ))}

                {STATE_NODES.map((n) => (
                  <g key={n.label} transform={`translate(${n.x}, ${n.y})`}>
                    <rect
                      x="-54"
                      y="-22"
                      width="108"
                      height="44"
                      rx="8"
                      className={`pk-state-box${'final' in n && n.final ? ' is-protected' : ''}`}
                    />
                    <text x="0" y="5" textAnchor="middle" className="pk-state-text">
                      {n.label}
                    </text>
                  </g>
                ))}

                {EXIT_NODES.map((n) => (
                  <g key={n.label} transform={`translate(${n.x}, ${n.y})`}>
                    <rect
                      x="-58"
                      y="-20"
                      width="116"
                      height="40"
                      rx="8"
                      className={`pk-state-box is-exit${'final' in n && n.final ? ' is-protected' : ''}`}
                    />
                    <text x="0" y="4" textAnchor="middle" className="pk-state-text is-exit">
                      {n.label}
                    </text>
                  </g>
                ))}
              </svg>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
