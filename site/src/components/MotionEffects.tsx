'use client';

import { useEffect } from 'react';
import { animate, createTimeline } from 'animejs';

export function MotionEffects() {
  useEffect(() => {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const progressBar = document.querySelector<HTMLElement>('.pk-scroll-progress');
    const heroImg = document.querySelector<HTMLImageElement>('.pk-hero-media img');

    const tl = createTimeline({
      defaults: { ease: 'out(3)' },
    });

    const heroTitle = document.querySelector('.pk-hero-copy h1');
    const heroSub = document.querySelector('.pk-hero-sub');
    const heroStage = document.querySelector('.pk-hero-stage');

    if (heroTitle) {
      tl.add(heroTitle, { translateY: [16, 0], opacity: [0.92, 1], duration: 520 });
    }
    if (heroSub) {
      tl.add(heroSub, { translateY: [12, 0], opacity: [0.88, 1], duration: 420 }, '-=340');
    }
    if (heroStage) {
      tl.add(heroStage, { translateY: [18, 0], opacity: [0.9, 1], duration: 480 }, '-=280');
    }

    let rafId = 0;
    const syncScroll = () => {
      rafId = 0;
      const doc = document.documentElement;
      const scrollable = Math.max(1, doc.scrollHeight - window.innerHeight);
      const pct = Math.max(0, Math.min(1, window.scrollY / scrollable));
      if (progressBar) {
        progressBar.style.transform = `scaleX(${pct.toFixed(4)})`;
      }
      if (heroImg) {
        const y = Math.min(window.scrollY, 960);
        heroImg.style.transform = `translate3d(0, ${(y * 0.14).toFixed(1)}px, 0) scale(${(
          1.02 +
          y * 0.00008
        ).toFixed(4)})`;
      }
    };

    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(syncScroll);
    };

    syncScroll();
    window.addEventListener('scroll', onScroll, { passive: true });

    const targets = Array.from(
      document.querySelectorAll<HTMLElement>(
        '.pk-split-head, .pk-story-copy, .pk-story-photo, .pk-agent-studio, .pk-eco-strip, .pk-pipeline-frame, .pk-graph-card, .pk-mcp-split, .pk-dossier-photo, .pk-workspace-copy, .pk-close-inner, .pk-footer-top'
      )
    );

    const vh = window.innerHeight || 900;
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const el = entry.target as HTMLElement;
          animate(el, {
            translateY: [20, 0],
            opacity: [0.18, 1],
            duration: 560,
            ease: 'out(3)',
          });
          observer.unobserve(el);
        });
      },
      { threshold: 0.08, rootMargin: '0px 0px -28px 0px' }
    );

    targets.forEach((el) => {
      if (el.getBoundingClientRect().top > vh * 0.92) observer.observe(el);
    });

    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
      tl.pause();
      observer.disconnect();
    };
  }, []);

  return <div className="pk-scroll-progress" aria-hidden="true" />;
}
