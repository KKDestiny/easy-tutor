import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { paths } from '../db.js';

/**
 * Public license / notice endpoints.
 *
 * Apache-2.0 requires a copy of the license and the retained notices to travel
 * with the distributed work. The Docker image copies these files to /app, so
 * they are readable next to the server directory in both dev and production.
 */

const r = Router();
const PROJECT_ROOT = path.resolve(paths.ROOT, '..');

const FILES = {
  'third-party': { file: 'THIRD_PARTY_NOTICES.md', type: 'text/markdown; charset=utf-8' },
  'apache-2.0': { file: 'licenses/DeepTutor-APACHE-2.0.txt', type: 'text/plain; charset=utf-8' },
  notice: { file: 'licenses/DeepTutor-NOTICE.txt', type: 'text/plain; charset=utf-8' },
  'agpl-3.0': { file: 'LICENSE', type: 'text/plain; charset=utf-8' },
};

r.get('/', (req, res) => {
  res.json({
    items: Object.entries(FILES).map(([id, item]) => ({ id, file: item.file })),
  });
});

r.get('/:id', (req, res) => {
  const item = FILES[String(req.params.id || '')];
  if (!item) return res.status(404).json({ error: 'license_not_found' });
  const filePath = path.join(PROJECT_ROOT, item.file);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'license_file_missing', message: `${item.file} 未随部署产物分发` });
  }
  res.type(item.type).send(fs.readFileSync(filePath, 'utf8'));
});

export default r;
