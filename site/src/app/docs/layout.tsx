import { Navbar } from '@/components/Navbar';

export default function DocsLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <>
      <Navbar />
      <main className="pk-docs-main">{children}</main>
    </>
  );
}
