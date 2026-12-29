'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { PLACEMENTKIT_DATA } from '@/lib/data';
import { CommandPalette, type PaletteFilter } from './CommandPalette';

export function Navbar() {
  const pathname = usePathname();
  const isDocs = pathname?.startsWith('/docs');
  const [scrolled, setScrolled] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteFilter, setPaletteFilter] = useState<PaletteFilter>('all');
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const sync = () => setScrolled(window.scrollY > 28);
    sync();
    window.addEventListener('scroll', sync, { passive: true });
    return () => window.removeEventListener('scroll', sync);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteFilter('all');
        setPaletteOpen((prev) => !prev);
      }
    };
    const onOpenPalette = (e: Event) => {
      const detail = (e as CustomEvent<{ filter?: PaletteFilter }>).detail;
      setPaletteFilter(detail?.filter ?? 'all');
      setPaletteOpen(true);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pk-open-palette', onOpenPalette);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pk-open-palette', onOpenPalette);
    };
  }, []);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  const navLinks = [
    { label: 'Story', href: '/#story' },
    { label: 'Agents', href: '/#agents' },
    { label: 'Workflow', href: '/#workflow' },
    { label: 'Docs', href: '/docs', active: isDocs },
    { label: 'MCP', href: '/#mcp' },
  ];

  return (
    <>
      <header className={`pk-nav-wrap${scrolled || isDocs ? ' is-scrolled' : ''}`}>
        <div className="pk-nav-shell">
          <div className="pk-nav-left">
            <Link href="/" className="pk-brand" aria-label="placementkit home">
              <svg
                className="pk-brand-mark"
                width="26"
                height="26"
                viewBox="0 0 128 128"
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
              >
                <defs>
                  <clipPath id="pk-nav-r">
                    <rect width="128" height="128" rx="26" />
                  </clipPath>
                  <clipPath id="pk-nav-t">
                    <rect x="0" y="0" width="128" height="74" />
                  </clipPath>
                  <clipPath id="pk-nav-b">
                    <rect x="0" y="74" width="128" height="54" />
                  </clipPath>
                </defs>
                <g clipPath="url(#pk-nav-r)">
                  <rect x="0" y="0" width="128" height="74" fill="#18191b" />
                  <rect x="0" y="74" width="128" height="54" fill="#ff4a1f" />
                  <g clipPath="url(#pk-nav-t)">
                    <path
                      d="M36 28 H72 C88 28 96 36 96 51 C96 66 88 74 72 74 H54 V102 H36 Z M54 44 V58 H70 C76 58 78 55 78 51 C78 47 76 44 70 44 Z"
                      fill="#f2f2ef"
                      fillRule="evenodd"
                    />
                  </g>
                  <g clipPath="url(#pk-nav-b)">
                    <path
                      d="M36 28 H72 C88 28 96 36 96 51 C96 66 88 74 72 74 H54 V102 H36 Z M54 44 V58 H70 C76 58 78 55 78 51 C78 47 76 44 70 44 Z"
                      fill="#18191b"
                      fillRule="evenodd"
                    />
                  </g>
                </g>
              </svg>
              <span className="pk-brand-word">placementkit</span>
            </Link>
            <a
              className="pk-version-link"
              href="https://github.com/soumyachk101/placementkit/releases"
              target="_blank"
              rel="noreferrer"
            >
              v{PLACEMENTKIT_DATA.version}
            </a>
          </div>

          <nav className="pk-nav-links" aria-label="Primary navigation">
            {navLinks.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`pk-nav-link${item.active ? ' is-active' : ''}`}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="pk-nav-actions">
            <button
              type="button"
              className="pk-search-trigger"
              onClick={() => {
                setPaletteFilter('all');
                setPaletteOpen(true);
              }}
              aria-label="Search documentation and agents"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
                <path d="M16.5 16.5L21 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <span className="pk-search-text">Search</span>
              <kbd className="pk-kbd">Cmd+K</kbd>
            </button>

            <a
              className="pk-nav-github"
              href="https://github.com/soumyachk101/placementkit"
              target="_blank"
              rel="noreferrer"
              aria-label="View placementkit on GitHub"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 2C6.48 2 2 6.58 2 12.26c0 4.53 2.87 8.37 6.84 9.73.5.1.68-.22.68-.49 0-.24-.01-1.05-.01-1.91-2.78.62-3.37-1.21-3.37-1.21-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.62.07-.62 1 .07 1.53 1.05 1.53 1.05.9 1.56 2.35 1.11 2.92.85.09-.66.35-1.11.63-1.37-2.22-.26-4.56-1.14-4.56-5.08 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.31.1-2.72 0 0 .84-.27 2.75 1.05A9.34 9.34 0 0 1 12 6.9c.85 0 1.7.12 2.5.35 1.91-1.32 2.75-1.05 2.75-1.05.55 1.41.2 2.46.1 2.72.64.72 1.03 1.64 1.03 2.76 0 3.95-2.34 4.82-4.57 5.07.36.32.68.94.68 1.9 0 1.37-.01 2.47-.01 2.81 0 .27.18.6.69.49A10.22 10.22 0 0 0 22 12.26C22 6.58 17.52 2 12 2z" />
              </svg>
              <span>GitHub</span>
            </a>

            <button
              type="button"
              className="pk-mobile-toggle"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-expanded={menuOpen}
              aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            >
              {menuOpen ? (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              ) : (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              )}
            </button>
          </div>
        </div>

        {menuOpen && (
          <div className="pk-mobile-drawer">
            <nav aria-label="Mobile navigation">
              {navLinks.map((item) => (
                <Link key={item.href} href={item.href} onClick={() => setMenuOpen(false)}>
                  {item.label}
                </Link>
              ))}
              <a
                href="https://github.com/soumyachk101/placementkit"
                target="_blank"
                rel="noreferrer"
              >
                GitHub repository
              </a>
              <a
                href="https://www.npmjs.com/package/placementkit"
                target="_blank"
                rel="noreferrer"
              >
                npm package (v{PLACEMENTKIT_DATA.version})
              </a>
            </nav>
          </div>
        )}
      </header>

      <CommandPalette
        open={paletteOpen}
        initialFilter={paletteFilter}
        onClose={() => setPaletteOpen(false)}
      />
    </>
  );
}
