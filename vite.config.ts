import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const MIME_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

const ASSET_EXTENSIONS = new Set(Object.keys(MIME_TYPES));

function createAssetsMiddleware(assetsDir: string) {
  const resolvedAssetsDir = path.resolve(assetsDir);

  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      next();
      return;
    }

    const rawPath = (req.url ?? '').split('?')[0].split('#')[0];
    if (!rawPath.startsWith('/assets/')) {
      next();
      return;
    }

    let relativeName: string;
    try {
      relativeName = decodeURIComponent(rawPath.slice('/assets/'.length));
    } catch {
      next();
      return;
    }

    if (!relativeName || relativeName.includes('\0')) {
      next();
      return;
    }

    const ext = path.extname(relativeName).toLowerCase();
    if (!ASSET_EXTENSIONS.has(ext)) {
      next();
      return;
    }

    const candidatePath = path.resolve(resolvedAssetsDir, relativeName);
    if (
      !candidatePath.startsWith(`${resolvedAssetsDir}${path.sep}`) ||
      !fs.existsSync(candidatePath) ||
      !fs.statSync(candidatePath).isFile()
    ) {
      next();
      return;
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', MIME_TYPES[ext]);
    res.setHeader('Cache-Control', 'no-cache');
    if (method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(candidatePath).pipe(res);
  };
}

function serveRepoAssetsPlugin(): Plugin {
  const repoRoot = path.dirname(fileURLToPath(import.meta.url));
  const assetsDir = path.join(repoRoot, 'assets');
  let outDir = path.join(repoRoot, 'dist');
  let shouldCopyOnBuild = false;

  return {
    name: 'serve-repo-assets',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
      shouldCopyOnBuild = config.command === 'build' && !process.env.VITEST;
    },
    configureServer(server) {
      server.middlewares.use(createAssetsMiddleware(assetsDir));
    },
    configurePreviewServer(server) {
      server.middlewares.use(createAssetsMiddleware(assetsDir));
    },
    closeBundle() {
      if (!shouldCopyOnBuild) {
        return;
      }
      if (!fs.existsSync(assetsDir) || !fs.statSync(assetsDir).isDirectory()) {
        return;
      }

      const targetDir = path.join(outDir, 'assets');
      for (const entry of fs.readdirSync(assetsDir, { withFileTypes: true })) {
        if (!entry.isFile()) {
          continue;
        }
        const ext = path.extname(entry.name).toLowerCase();
        if (!ASSET_EXTENSIONS.has(ext)) {
          continue;
        }
        fs.mkdirSync(targetDir, { recursive: true });
        fs.copyFileSync(path.join(assetsDir, entry.name), path.join(targetDir, entry.name));
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [serveRepoAssetsPlugin()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
