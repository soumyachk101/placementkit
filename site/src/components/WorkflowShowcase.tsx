'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { animate, createDrawable, createMotionPath } from 'animejs';
import { CopyButton } from './CopyButton';

interface StageNode {
  id: string;
  label: string;
  x: number;
  y: number;
  title: string;
  feeling: string;
  cmd: string;
  docHref: string;
  detail: string[];
  guard?: boolean;
}

const STAGES: StageNode[] = [
  {
    id: 'setup',
    label: 'Setup',
    x: 80,
    y: 96,
    title: 'Write your story once, truthfully',
    feeling:
      'Turn scattered PDFs, project notes, and degree transcripts into one structured local profile that never invents a metric.',
    cmd: 'npx placementkit add pk-setup --agent claude-code --yes',
    docHref: '/docs/setup-and-profile',
    detail: [
      'Creates local job-search/profile.md and search-queries.md',
      'Gitignored on your laptop, never overwriting existing files',
      'Records work auth, target batches, and preferred locations',
    ],
  },
  {
    id: 'discover',
    label: 'Discover',
    x: 218,
    y: 96,
    title: 'Fresh roles without tab overload',
    feeling:
      'Query auth-free Greenhouse, Lever, Ashby, Remotive, and Arbeitnow boards with canonical deduplication.',
    cmd: 'npx placementkit internships --remote --paid --batch 2027 --since 14 --digest',
    docHref: '/docs/internship-finder',
    detail: [
      'Five public providers configured in watchlist.json (opt-in)',
      'DNS/IP SSRF guards, 15s timeout, 5 MB cap, no redirects',
      'Stores only unseen postings via canonical job keys',
    ],
  },
  {
    id: 'guard',
    label: 'Guard',
    x: 356,
    y: 96,
    title: 'Stop traps before you care about them',
    feeling:
      'Every untrusted page and internship listing passes a deterministic local guard first, diverting fee scams and prompt injection out of the funnel.',
    cmd: 'node tools/internship-guard.js --in documents/postings/example-posting.example.txt --json',
    docHref: '/docs/web-research-and-safety',
    guard: true,
    detail: [
      'Rejects registration_fee, security_deposit, certificate_only, messaging_only_apply',
      'Flags hidden CSS, invisible Unicode, homoglyphs, and instruction-shaped lines',
      'Clean listings proceed forward; traps divert immediately to blocked',
    ],
  },
  {
    id: 'rank',
    label: 'Rank',
    x: 494,
    y: 96,
    title: 'Save your energy for roles that fit',
    feeling:
      'Hard gates verify eligibility, work permits, and language before scoring surviving roles on a transparent 30 / 25 / 15 / 30 rubric.',
    cmd: 'npx placementkit add pk-rank --agent claude-code --yes',
    docHref: '/docs/fit-ranking',
    detail: [
      '30% Technical match, 30% Career fit, 25% Experience, 15% Behavioral',
      'Hard gates stop ineligible roles before weighted scoring',
      'Roles scoring 45+ feed directly into the Upskill gap report',
    ],
  },
  {
    id: 'apply',
    label: 'Apply',
    x: 632,
    y: 96,
    title: 'Tailored drafts with a calm second check',
    feeling:
      'Draft LaTeX CVs and cover letters grounded strictly in your real files, then verify page limits and ATS date strings locally.',
    cmd: 'node tools/verify-pdf.js cv/main.pdf --pages 1 --ascii-dates',
    docHref: '/docs/cv-and-cover-letter',
    detail: [
      'Separate drafter and reviewer checklist keeps claims honest',
      'verify-layout.js checks footer crowding, holes, and orphans',
      'You review the PDF and click Send yourself',
    ],
  },
  {
    id: 'interview',
    label: 'Interview',
    x: 770,
    y: 96,
    title: 'Walk in grounded, not cramming',
    feeling:
      'Generate stage-specific prep packs, STAR story banks, and interactive mock interviews tied directly to the archived posting.',
    cmd: 'npx placementkit add pk-interview --agent claude-code --yes',
    docHref: '/docs/interview-prep',
    detail: [
      'Connects real project writeups to behavioral prompts',
      'Builds stack-specific technical drills from the job spec',
      'Runs interactive mock rounds inside your coding agent',
    ],
  },
  {
    id: 'track',
    label: 'Track',
    x: 908,
    y: 96,
    title: 'Know what moved without spreadsheets',
    feeling:
      'Propose conservative email updates for explicit approval, export offline HTML dashboards, and protect final statuses.',
    cmd: 'node tools/email-sync.js status --root .',
    docHref: '/docs/outcome-tracking',
    detail: [
      'Batch-approve tracker updates before CSV rows mutate',
      'Sanitizes notes and guards hired / offer_declined rows',
      'External sync sends filenames only, never document contents',
    ],
  },
  {
    id: 'upskill',
    label: 'Upskill',
    x: 1046,
    y: 96,
    title: 'Turn gaps into a calm next month',
    feeling:
      'Aggregate recurring missing skills across target roles and produce a dependency-ordered study plan feeding right back into Discover.',
    cmd: 'npx placementkit add pk-upskill --agent claude-code --yes',
    docHref: '/docs/upskill-plan',
    detail: [
      'Ranks recurring skill gaps from roles scored 45 and above',
      'Orders prerequisites first into a practical study sequence',
      'Writes timestamped reports under job-search/upskill/',
    ],
  },
];

export function WorkflowShowcase() {
  const [activeId, setActiveId] = useState<string>('guard');
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const animsRef = useRef<Array<{ pause: () => void; play: () => void }>>([]);
  const stage = STAGES.find((s) => s.id === activeId) ?? STAGES[2];

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setIsPlaying(false);
      return;
    }

    const activeAnims: Array<{ pause: () => void; play: () => void }> = [];
    let started = false;

    const startGraph = () => {
      if (started) return;
      started = true;

      const drawMain = createDrawable(svg.querySelectorAll('.pk-flow-draw'));
      const lineAnim = animate(drawMain, {
        draw: ['0 0', '0 1'],
        ease: 'out(3)',
        duration: 1200,
        delay: 120,
      });
      activeAnims.push(lineAnim);

      const nodesAnim = animate(svg.querySelectorAll('.pk-flow-node-inner'), {
        opacity: [0.25, 1],
        translateY: [8, 0],
        duration: 480,
        delay: (_el, i) => 90 + (i ?? 0) * 70,
        ease: 'out(3)',
      });
      activeAnims.push(nodesAnim);

      const mainPath = svg.querySelector('#pk-main-track');
      const trapPath = svg.querySelector('#pk-trap-track');
      const cleanPacket = svg.querySelector('#pk-packet-clean');
      const trapPacket = svg.querySelector('#pk-packet-trap');

      if (mainPath && cleanPacket) {
        const mp = createMotionPath(mainPath);
        const a1 = animate(cleanPacket, {
          translateX: mp.translateX,
          translateY: mp.translateY,
          duration: 5200,
          loop: true,
          ease: 'linear',
        });
        activeAnims.push(a1);
      }

      if (trapPath && trapPacket) {
        const tp = createMotionPath(trapPath);
        const a2 = animate(trapPacket, {
          translateX: tp.translateX,
          translateY: tp.translateY,
          opacity: [0, 1, 1, 0],
          duration: 3600,
          loop: true,
          ease: 'inOut(2)',
        });
        activeAnims.push(a2);
      }

      animsRef.current = activeAnims;
    };

    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          startGraph();
          obs.disconnect();
        }
      },
      { threshold: 0.2 }
    );
    obs.observe(svg);

    return () => {
      obs.disconnect();
      activeAnims.forEach((a) => a.pause());
      animsRef.current = [];
    };
  }, []);

  useEffect(() => {
    animsRef.current.forEach((a) => {
      if (isPlaying) a.play();
      else a.pause();
    });
  }, [isPlaying]);

  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    animate(card, {
      opacity: [0.6, 1],
      translateY: [8, 0],
      duration: 280,
      ease: 'out(3)',
    });
  }, [activeId]);

  return (
    <section className="pk-band pk-band-workflow" id="workflow" aria-labelledby="workflow-title">
      <div className="pk-container">
        <div className="pk-split-head">
          <h2 id="workflow-title">Calm structure for every step of the search</h2>
          <p className="pk-lead-copy">
            Watch how a real listing flows through all eight stages while fee traps and prompt
            injection get diverted at Guard. Click any node to inspect its command and rules.
          </p>
        </div>

        <div className="pk-stage-backdrop pk-backdrop-workflow">
          <div className="pk-pipeline-frame" data-ui="true">
          <div className="pk-pipeline-toolbar">
            <div className="pk-pipeline-legend">
              <span>
                <i className="pk-dot-clean" aria-hidden="true" /> Clean posting flow
              </span>
              <span>
                <i className="pk-dot-trap" aria-hidden="true" /> Trap intercepted at Guard
              </span>
            </div>
            <button
              type="button"
              className="pk-motion-toggle"
              onClick={() => setIsPlaying((p) => !p)}
              aria-pressed={!isPlaying}
            >
              {isPlaying ? 'Pause flow' : 'Play flow'}
            </button>
          </div>

          <div className="pk-pipeline-svg-wrap">
            <svg
              ref={svgRef}
              className="pk-pipeline-svg"
              viewBox="0 0 1120 278"
              role="img"
              aria-label="Animated eight-stage placementkit pipeline showing clean postings advancing to Upskill and trapped postings diverted at Guard"
            >
              {/* Main pipeline track */}
              <path
                id="pk-main-track"
                className="pk-flow-track"
                d="M 80 86 L 1046 86"
              />
              <path
                className="pk-flow-draw pk-flow-active-line"
                d="M 80 86 L 1046 86"
              />

              {/* Guard rejection branch */}
              <path
                id="pk-trap-track"
                className="pk-flow-track"
                d="M 218 86 L 356 86 L 356 164"
              />
              <path
                className="pk-flow-draw pk-flow-reject-line"
                d="M 356 112 L 356 164"
              />

              {/* Feedback loop from Upskill back to Discover */}
              <path
                className="pk-flow-draw pk-flow-loop-line"
                d="M 1046 112 C 1046 232, 1020 238, 632 238 L 244 238 C 218 238, 218 228, 218 112"
              />
              <text x="632" y="260" className="pk-flow-loop-label" textAnchor="middle">
                Skills gained feed back into the next search cycle
              </text>

              {/* Reject sink (cleanly above the feedback loop) */}
              <g transform="translate(356, 178)">
                <rect
                  x="-74"
                  y="-16"
                  width="148"
                  height="32"
                  rx="6"
                  className="pk-reject-pill"
                />
                <text x="0" y="4" textAnchor="middle" className="pk-reject-text">
                  Blocked (reject)
                </text>
              </g>

              {/* Traveling animated data packets */}
              <circle id="pk-packet-clean" r="5.5" cx="0" cy="0" className="pk-packet-clean" />
              <circle id="pk-packet-trap" r="5.5" cx="0" cy="0" className="pk-packet-trap" />

              {/* Interactive stage nodes: outer <g> owns translate, inner <g> owns animation */}
              {STAGES.map((node) => {
                const active = node.id === activeId;
                return (
                  <g
                    key={node.id}
                    transform={`translate(${node.x}, 86)`}
                  >
                    <g
                      className={`pk-flow-node pk-flow-node-inner${node.guard ? ' is-guard' : ''}${active ? ' is-active' : ''}`}
                      role="button"
                      tabIndex={0}
                      aria-label={`${node.label}: ${node.title}`}
                      aria-pressed={active}
                      onClick={() => setActiveId(node.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setActiveId(node.id);
                        }
                      }}
                    >
                      <rect x="-54" y="-26" width="108" height="52" rx="10" className="pk-node-rect" />
                      <text x="0" y="5" textAnchor="middle" className="pk-node-label">
                        {node.label}
                      </text>
                    </g>
                  </g>
                );
              })}
            </svg>
          </div>

          <div ref={cardRef} className="pk-stage-detail">
            <div className="pk-stage-story">
              <h3>{stage.title}</h3>
              <p>{stage.feeling}</p>
              <div className="pk-stage-cmd">
                <code>{stage.cmd}</code>
                <CopyButton text={stage.cmd} label="Copy" compact />
              </div>
              <Link href={stage.docHref} className="pk-text-link">
                Read {stage.label.toLowerCase()} guide
              </Link>
            </div>

            <ul className="pk-stage-points">
              {stage.detail.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        </div>
        </div>
      </div>
    </section>
  );
}
