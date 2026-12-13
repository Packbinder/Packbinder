import { parseArgs } from 'node:util';
import { checkCatalogData } from '../src/core/catalog/catalog-data';
async function main() {
try {
  const { values } = parseArgs({ options: { data: { type: 'string' }, base: { type: 'string' } } });
  if (!values.data || !values.base) throw new Error('--data und --base sind Pflicht');
  await checkCatalogData(values.data, values.base); console.log('{"valid":true}');
} catch (error) { console.error(JSON.stringify({ valid: false, message: (error as Error).message })); process.exitCode = 1; }

}
void main();
