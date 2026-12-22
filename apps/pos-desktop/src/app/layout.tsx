import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Abbasi POS — Karyana & General Store',
  description:
    'Offline-first Point of Sale & Khata terminal for Abbasi Karyana Store and General Store.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning className="print:h-auto print:min-h-0">
      <body className="min-h-screen print:h-auto print:min-h-0 print:overflow-visible">
        {children}
        {/* Dedicated print-only portal root directly under <body> */}
        <div id="receipt-print-root" aria-hidden="true" />
      </body>
    </html>
  );
}
