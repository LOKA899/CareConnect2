import { createRequire } from 'module';
import fs from 'fs';

const require = createRequire(import.meta.url);

if (fs.existsSync('./.env')) {
  try {
    const dotenv = await import('dotenv');
    dotenv.default.config();
  } catch {
    // dotenv not installed — rely on environment variables set in the host panel
  }
}

process.env.NODE_ENV = 'production';

if (!fs.existsSync('./dist/index.cjs')) {
  console.error(
    'Missing ./dist/index.cjs. Confirm GitHub Actions "Build for HidenCloud" succeeded and HidenCloud is on the "deploy" branch.'
  );
  process.exit(1);
}

require('./dist/index.cjs');
