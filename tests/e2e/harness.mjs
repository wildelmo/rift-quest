// Shared helpers: serve dist/ with vite preview and drive the game in headless Chromium.
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { readFile } from 'node:fs/promises';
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

// IWER's default mono mode still returns two cameras, with a zero-width
// right viewport. Every Quest test should exercise two real drawing regions.
export async function installQuest(page, setup) {
  const iwer = await readFile(new URL('../../node_modules/iwer/build/iwer.min.js', import.meta.url), 'utf8');
  await page.addInitScript({ content: iwer + `
    window.quest = new IWER.XRDevice(IWER.metaQuest3, { stereoEnabled: true });
    window.quest.installRuntime({ forceInstall: true });
    ${setup ? '(' + setup.toString() + ')();' : ''}
  ` });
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
