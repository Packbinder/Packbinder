import { sourceModuleSchema, type ImageSource, type SourceModule } from '../../src/core/modules/source-module';
// Bilder der Testquelle kommen nur vom lokalen Testserver (`tests/helpers/image-server.ts`, Spec Bilder: kein echter Abruf).
const demoImages: ImageSource = {
  attribution: { de: 'Bilder: Testquelle', en: 'Images: test source' }, hosts: ['127.0.0.1'],
  get minIntervalMs() { return Number(process.env.PACKBINDER_TEST_IMAGE_INTERVAL ?? 0); },
  url(ref, size, language) {
    if (!/^[a-z0-9-]+$/.test(ref)) return null;
    return `${process.env.PACKBINDER_TEST_IMAGE_URL ?? 'http://127.0.0.1:9/'}${language ? `${language}/` : ''}${ref}/${size}`;
  },
};
export const demoSources: SourceModule[] = ['demo-source', 'demo-alt'].map(id => ({ ...sourceModuleSchema.parse({
  id, attribution: { de: 'Synthetische Quelle', en: 'Synthetic source' }, ...(id === 'demo-alt' ? { notice: { de: 'Synthetischer Quellhinweis', en: 'Synthetic source notice' } } : {}), url: 'https://example.test', license: 'CC0', models: ['a', 'ci', 'b'],
  packageFields: ['code', 'nameEn', 'nameDe', 'number', 'variants', 'keys'], keys: id === 'demo-source' ? 'many' : 'one', minIntervalMs: 50, hosts: ['example.test'], currency: 'EUR',
  capabilities: { catalog: true, productList: true, prices: { fields: { trend: { currency: 'EUR' }, avg30: { currency: 'EUR' } } } },
}), ...(id === 'demo-source' ? { images: demoImages } : {}) }));
