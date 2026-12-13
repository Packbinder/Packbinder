import localFont from 'next/font/local';

// Schriften liegen im Image (Fontsource-Pakete, OFL), keine Abrufe zur Laufzeit. Schlüssel: Theme-Feld `font`.
export const inter = localFont({
  src: '../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
  variable: '--font-inter', weight: '100 900', display: 'swap',
});
export const atkinson = localFont({
  src: [
    { path: '../../node_modules/@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-400-normal.woff2', weight: '400' },
    { path: '../../node_modules/@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-700-normal.woff2', weight: '700' },
  ],
  variable: '--font-atkinson', display: 'swap',
});
