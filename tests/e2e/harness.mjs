// Shared helpers: serve dist/ with vite preview and drive the game in headless Chromium.
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { existsSync } from 'node:fs';

export async function serve(port = 4789) {
  // A longer profiling run may already occupy the preferred port. Use the
  // actual URL assigned by Vite and keep each test's server independent.
  const server = await preview({
    configFile: false, logLevel: 'error',
    preview: { host: '127.0.0.1', port, strictPort: false },
  });
  return { url: server.resolvedUrls.local[0], close: () => server.close() };
}

export async function launch() {
  const candidates = [process.env.CHROMIUM_PATH, '/opt/pw-browsers/chromium', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/usr/bin/chromium'].filter(Boolean);
  const executablePath = candidates.find((p) => existsSync(p));
  return chromium.launch({
    executablePath,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  });
}

export async function openGame(browser, url, query, { width = 800, height = 500 } = {}) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.stack || e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  // Cold WebGL compilation shares software renderer cores on CI. Keep
  // the shorter in-flight interaction deadlines independent of navigation.
  await page.goto(`${url}?${query}`, { timeout: 90000 });
  await page.waitForFunction(() => window.__rift && window.__rift.game);
  return { page, errors };
}
