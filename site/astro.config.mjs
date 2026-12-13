import { defineConfig } from 'astro/config';
export default defineConfig({
 // Preserve Astro 6 whitespace handling between inline elements.
 compressHTML: true,
 build: { inlineStylesheets: 'never' },
 site: 'https://packbinder.com', output: 'static', trailingSlash: 'always',
 i18n: { locales: ['de', 'en'], defaultLocale: 'en', routing: { prefixDefaultLocale: true, redirectToDefaultLocale: false } },
});
