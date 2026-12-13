import type { Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const viewport: Viewport = { viewportFit: 'cover' };

// Das Dokument (html, body, Sprache, Theme) baut `[locale]/layout.tsx`.
export default function RootLayout({ children }: { children: ReactNode }) {
  return children;
}
