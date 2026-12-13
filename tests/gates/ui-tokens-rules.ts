// Gate „nur Tokens“ (Plan M5, Global Constraints): keine Farbwerte und keine Tailwind-Palettenklassen in der Oberfläche.
const COLOR_VALUE = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(/g;
const PALETTE = 'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|mauve|olive|mist|taupe';
const UTILITY = 'drop-shadow|text-shadow|bg|text|border(?:-[trblxyse])?|ring(?:-offset)?|outline|fill|stroke|from|via|to|divide|placeholder|decoration|shadow|accent|caret|inset-shadow|inset-ring';
const PALETTE_CLASS = new RegExp(`(?<![\\w-])(?:${UTILITY})-(?:white|black|(?:${PALETTE})-\\d{2,3})(?:\\/\\d+)?(?![\\w-])`, 'g');

export function checkTokensOnly(code: string): string[] {
  return [...code.matchAll(COLOR_VALUE), ...code.matchAll(PALETTE_CLASS)].map(m => m[0]);
}
