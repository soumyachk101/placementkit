import Link from 'next/link';
import { Navbar } from '@/components/Navbar';
import { HeroInstallStage } from '@/components/HeroInstallStage';
import { AgentsShowcase } from '@/components/AgentsShowcase';
import { WorkflowShowcase } from '@/components/WorkflowShowcase';
import { DataGraphsSection } from '@/components/DataGraphsSection';
import { McpPreview } from '@/components/McpPreview';
import { MotionEffects } from '@/components/MotionEffects';
import { CopyButton } from '@/components/CopyButton';
import { PLACEMENTKIT_DATA } from '@/lib/data';

export default function HomePage() {
  return (
    <>
      <MotionEffects />
      <Navbar />

      <main id="top" className="pk-main">
        {/* Emotional Atmospheric Hero */}
        <section className="pk-hero" aria-labelledby="hero-title">
          <div className="pk-hero-media" aria-hidden="true">
            <img
              src="/assets/hero-night-desk.jpg"
              alt=""
              width={1600}
              height={900}
              fetchPriority="high"
            />
            <div className="pk-hero-scrim" />
          </div>

          <div className="pk-container pk-hero-inner">
            <div className="pk-hero-copy">
              <h1 id="hero-title">Stop losing good roles to busywork.</h1>
              <p className="pk-hero-sub">
                Job hunting shouldn&rsquo;t eat your final semester or leak your resume to another
                cloud. placementkit keeps search, scam checks, tailoring, and tracking calmly
                inside the coding agent you already open every day.
              </p>
            </div>

            <HeroInstallStage />
          </div>
        </section>

        {/* Human Story & Empathy Band */}
        <section className="pk-band pk-band-story" id="story" aria-labelledby="story-title">
          <div className="pk-container pk-story-split">
            <div className="pk-story-copy">
              <h2 id="story-title">Built for the 1 AM tab spiral.</h2>
              <p>
                Forty-seven open tabs. A half-broken LaTeX resume. A Telegram internship asking for
                a &ldquo;registration fee.&rdquo; Silence after hitting submit. Early-career hiring
                already asks enough of you without turning your folder of PDFs into a full-time
                spreadsheet job.
              </p>
              <p>
                placementkit flips the setup around. Your profile, applications, and salary notes
                stay on your laptop. Deterministic local guards inspect every listing before your
                agent reads it. And nothing ever leaves your machine without your hand on the Send
                button.
              </p>

              <dl className="pk-promises">
                <div>
                  <dt>No account, no cloud</dt>
                  <dd>Zero runtime dependencies and no hosted resume database to trust.</dd>
                </div>
                <div>
                  <dt>Guards run first</dt>
                  <dd>Fee traps, hidden prompt injection, and SSRF links are stopped locally.</dd>
                </div>
                <div>
                  <dt>You press Send</dt>
                  <dd>Drafts, follow-ups, and email sync proposals always wait for your approval.</dd>
                </div>
              </dl>
            </div>

            <figure className="pk-story-photo">
              <img
                src="/assets/morning-clarity.jpg"
                alt="Early morning sunlight falling across a dark slate desk beside a matte graphite folio tied with a safety-orange ribbon, a black pen, and a glass of water"
                width={1400}
                height={1050}
              />
            </figure>
          </div>
        </section>

        {/* Reimagined Flagship 6 Studio + Ecosystem Ribbon (Zero 33-Box Wall) */}
        <AgentsShowcase />

        {/* Interactive Anime.js 8-Stage Pipeline Graph */}
        <WorkflowShowcase />

        {/* Real Animated Data Graphs (30/25/15/30 Rubric, Toolkit Anatomy, State Machine) */}
        <DataGraphsSection />

        {/* Sleek stdio MCP Server Preview */}
        <McpPreview />

        {/* Local Workspace Sanctuary / Docs Callout */}
        <section className="pk-band pk-band-workspace" id="workspace" aria-labelledby="workspace-title">
          <div className="pk-container pk-workspace-split">
            <figure className="pk-dossier-photo">
              <img
                src="/assets/dossier-artifact.jpg"
                alt="Three matte graphite archival document folders standing upright with a single safety-orange index tab"
                width={1200}
                height={900}
              />
            </figure>

            <div className="pk-workspace-copy">
              <h2 id="workspace-title">Your folders stay yours.</h2>
              <p>
                The repository ships clean guides and <code>*.example.*</code> starter templates
                under <code>cv/</code>, <code>cover-letters/</code>, <code>documents/</code>,{' '}
                <code>company-research/</code>, <code>internships/</code>,{' '}
                <code>email-sync/</code>, and <code>upskill/</code>. There is no committed{' '}
                <code>job-search/</code> folder in git.
              </p>
              <p>
                Run <code>npx placementkit install</code> or <code>add</code> inside your project
                and the CLI scaffolds your private local <code>job-search/</code> workspace
                without overwriting files you already wrote.
              </p>
              <div className="pk-workspace-actions">
                <Link href="/docs" className="pk-btn-light">
                  Explore documentation
                </Link>
                <Link href="/docs/workspace-folders" className="pk-text-link">
                  Folder reference &rarr;
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* Grounded Human Closing Band */}
        <section className="pk-band-close" aria-labelledby="close-title">
          <div className="pk-container pk-close-inner">
            <div className="pk-close-copy">
              <h2 id="close-title">Keep the work. Leave the busywork.</h2>
              <p>
                Node.js 18+ is all you need to start. Optional LaTeX, Poppler, and Bun are checked
                locally by <code>npx placementkit doctor</code>.
              </p>
            </div>
            <div className="pk-close-bar" data-ui="true">
              <code>npx placementkit</code>
              <CopyButton text="npx placementkit" label="Copy" className="pk-close-copy-btn" />
            </div>
          </div>
        </section>
      </main>

      <footer className="pk-footer">
        <div className="pk-container pk-footer-inner">
          <div className="pk-footer-top">
            <div className="pk-footer-brand-col">
              <Link href="/" className="pk-footer-brand" aria-label="Back to top">
                <img src="/assets/logo.svg" alt="" width={34} height={34} />
                <span>placementkit</span>
              </Link>
              <p>
                Local-first job and internship search toolkit for coding agents. Built with care by
                Soumya Chakraborty.
              </p>
            </div>

            <div className="pk-footer-cols">
              <div>
                <strong>Docs</strong>
                <Link href="/docs/quickstart">Quick Start</Link>
                <Link href="/docs/internship-finder">Internship Finder</Link>
                <Link href="/docs/web-research-and-safety">Safety &amp; Guarding</Link>
                <Link href="/docs/fit-ranking">Fit Ranking</Link>
              </div>
              <div>
                <strong>Reference</strong>
                <Link href="/docs/agents">33 Coding Agents</Link>
                <Link href="/docs/skills">11 Modular Skills</Link>
                <Link href="/docs/cli-tools">19 CLI Helpers</Link>
                <Link href="/docs/mcp-server">MCP Server</Link>
              </div>
              <div>
                <strong>Project</strong>
                <a
                  href="https://www.npmjs.com/package/placementkit"
                  target="_blank"
                  rel="noreferrer"
                >
                  npm v{PLACEMENTKIT_DATA.version}
                </a>
                <a
                  href="https://github.com/soumyachk101/placementkit"
                  target="_blank"
                  rel="noreferrer"
                >
                  GitHub
                </a>
                <a
                  href="https://github.com/soumyachk101/placementkit/releases"
                  target="_blank"
                  rel="noreferrer"
                >
                  Releases
                </a>
                <a href="mailto:contact@soumyachakraborty.dev">Email</a>
              </div>
            </div>
          </div>

          <div className="pk-footer-bottom">
            <span>MIT License. Soumya Chakraborty.</span>
            <span>contact@soumyachakraborty.dev</span>
          </div>
        </div>
      </footer>
    </>
  );
}
