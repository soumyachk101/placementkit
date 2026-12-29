import type { Metadata, Viewport } from 'next';
import { Geist_Mono, Schibsted_Grotesk } from 'next/font/google'; // taste-skill-ignore: literal code/pre only
import './globals.css';

const schibsted = Schibsted_Grotesk({
  subsets: ['latin'],
  variable: '--font-schibsted',
  display: 'swap',
});

const geistMono = Geist_Mono({ // taste-skill-ignore: literal code/pre only
  subsets: ['latin'],
  variable: '--font-geist-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'placementkit: calm local job and internship toolkit for coding agents',
  description:
    'Zero-dependency CLI, 11 modular skills, 19 local scripts, and a 23-tool stdio MCP server across 33 coding agents.',
  icons: {
    icon: '/assets/logo.svg',
  },
  openGraph: {
    title: 'placementkit',
    description:
      'Local-first job and internship search toolkit for 33 coding agents. Read the full docs, explore animated workflows, and copy exact install commands.',
    type: 'website',
  },
};

export const viewport: Viewport = {
  themeColor: '#090a0c',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${schibsted.variable} ${geistMono.variable}`}> {/* taste-skill-ignore: literal code/pre only */}
      <body>{children}</body>
    </html>
  );
}
