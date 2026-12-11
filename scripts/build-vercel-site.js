import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// Vercel serves a real index.html before applying rewrites, so the landing page
// can't be routed over the app's dist/index.html. Instead this script lays out a
// dedicated site: the landing (download) page at the root, the app under /app/.
// Electron and GitHub Pages keep using dist/ unchanged.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.join(__dirname, '..');
const appBuildDir = path.join(rootDir, 'dist');
const landingSourceDir = path.join(rootDir, 'Preview Page');
const siteDir = path.join(rootDir, 'vercel-site');

const APP_SUBDIRECTORY = 'app';
// validate.php is served by the /api/validate function via a rewrite, which only
// applies when no static file matches. sw.js is left out so stale root service
// workers from older versions fail their update check and unregister.
const LANDING_EXCLUDES = new Set([
  '.vercel', '.git', 'node_modules', 'api', 'vercel.json', '.DS_Store', '.gitignore',
  'validate.php', 'sw.js',
]);
const APP_EXCLUDES = new Set(['preview', '.DS_Store']);

function copyDirectoryContents(sourceDir, targetDir, excludes) {
  fs.mkdirSync(targetDir, { recursive: true });
  for (const entry of fs.readdirSync(sourceDir)) {
    if (excludes.has(entry)) continue;
    fs.cpSync(path.join(sourceDir, entry), path.join(targetDir, entry), { recursive: true });
  }
}

if (!fs.existsSync(path.join(appBuildDir, 'index.html'))) {
  console.error('dist/index.html not found. Run the app build first.');
  process.exit(1);
}

fs.rmSync(siteDir, { recursive: true, force: true });
copyDirectoryContents(landingSourceDir, siteDir, LANDING_EXCLUDES);
copyDirectoryContents(appBuildDir, path.join(siteDir, APP_SUBDIRECTORY), APP_EXCLUDES);

console.log(`Vercel site ready in vercel-site/ (landing page at /, app at /${APP_SUBDIRECTORY}/)`);
