import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { uz } from '@/i18n/uz';
import { themeInitScript } from '@/lib/theme-script';
import { Providers } from './providers';
import './globals.css';

export const metadata: Metadata = {
  title: uz['app.name'] + ' — ' + uz['app.subtitle'],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="uz" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-screen antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
