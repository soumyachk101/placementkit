'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ALL_DOCS_NAV, DOC_GROUPS, getPrevNextDoc } from '@/lib/docs-nav';
import type { TocHeading } from './MarkdownRenderer';

interface DocsShellProps {
  title: string;
  description: string;
  slug: string;
  headings?: TocHeading[];
  children: React.ReactNode;
}

export function DocsShell({
  title,
  description,
  slug,
  headings = [],
  children,
}: DocsShellProps) {
  const pathname = usePathname();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [paperMode, setPaperMode] = useState(false);

  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  useEffect(() => {
    const saved = window.localStorage.getItem('pk-docs-theme');
    if (saved === 'paper') setPaperMode(true);
  }, []);

  function toggleTheme() {
    setPaperMode((prev) => {
      const next = !prev;
      window.localStorage.setItem('pk-docs-theme', next ? 'paper' : 'dark');
      return next;
    });
  }

  function openSearch() {
    window.dispatchEvent(new CustomEvent('pk-open-palette', { detail: { filter: 'docs' } }));
  }

  const { prev, next } = getPrevNextDoc(slug);

  return (
    <div className={`pk-docs-root${paperMode ? ' is-paper' : ' is-dark'}`}>
      <div className="pk-docs-mobile-bar">
        <button
          type="button"
          className="pk-docs-mobile-btn"
          onClick={() => setSidebarOpen((p) => !p)}
          aria-expanded={sidebarOpen}
        >
          {sidebarOpen ? 'Close docs menu' : 'Browse docs'}
        </button>
        <button type="button" className="pk-docs-theme-btn" onClick={toggleTheme}>
          {paperMode ? 'Dark mode' : 'Paper mode'}
        </button>
      </div>

      <div className="pk-docs-grid">
        <aside className={`pk-docs-sidebar${sidebarOpen ? ' is-open' : ''}`} aria-label="Documentation sidebar">
          <div className="pk-docs-sidebar-top">
            <button type="button" className="pk-docs-search-btn" onClick={openSearch}>
              <span>Search docs...</span>
              <kbd>Cmd+K</kbd>
            </button>
            <button
              type="button"
              className="pk-docs-theme-toggle"
              onClick={toggleTheme}
              aria-label={paperMode ? 'Switch docs to dark mode' : 'Switch docs to paper light mode'}
            >
              {paperMode ? 'Dark' : 'Light'}
            </button>
          </div>

          <nav className="pk-docs-nav">
            <Link
              href="/docs"
              className={`pk-docs-nav-item${pathname === '/docs' ? ' is-active' : ''}`}
            >
              Overview
            </Link>
            {DOC_GROUPS.map((group) => (
              <div key={group} className="pk-docs-nav-group">
                <div className="pk-docs-nav-heading">{group}</div>
                {ALL_DOCS_NAV.filter((item) => item.group === group).map((item) => (
                  <Link
                    key={item.slug}
                    href={item.href}
                    className={`pk-docs-nav-item${slug === item.slug ? ' is-active' : ''}`}
                  >
                    {item.title}
                  </Link>
                ))}
              </div>
            ))}
          </nav>
        </aside>

        <article className="pk-docs-article">
          <header className="pk-docs-header">
            <div className="pk-docs-crumb">
              <Link href="/docs">Docs</Link>
              {slug !== 'overview' && (
                <>
                  <span aria-hidden="true">/</span>
                  <span>{title}</span>
                </>
              )}
            </div>
            <h1>{title}</h1>
            <p className="pk-docs-desc">{description}</p>
          </header>

          {children}

          {(prev || next) && (
            <nav className="pk-docs-pager" aria-label="Adjacent documentation pages">
              {prev ? (
                <Link href={prev.href} className="pk-docs-pager-card">
                  <span className="pk-docs-pager-dir">&larr; Previous</span>
                  <strong>{prev.title}</strong>
                </Link>
              ) : (
                <div />
              )}
              {next && (
                <Link href={next.href} className="pk-docs-pager-card is-next">
                  <span className="pk-docs-pager-dir">Next &rarr;</span>
                  <strong>{next.title}</strong>
                </Link>
              )}
            </nav>
          )}
        </article>

        <aside className="pk-docs-toc" aria-label="On this page">
          {headings.length > 0 && (
            <div className="pk-docs-toc-inner">
              <div className="pk-docs-toc-heading">On this page</div>
              <ul>
                {headings.slice(0, 14).map((h) => (
                  <li key={h.id} className={h.level === 3 ? 'is-sub' : undefined}>
                    <a href={`#${h.id}`}>{h.text}</a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
