import { copyFileSync, mkdirSync } from 'node:fs';

const source = new URL(
  '../../project/src/geography/data/areas.geojson',
  import.meta.url,
);
const output = new URL('../../.tmp/smoke/project/src/geography/data/', import.meta.url);

mkdirSync(output, { recursive: true });
copyFileSync(source, new URL('areas.geojson', output));
