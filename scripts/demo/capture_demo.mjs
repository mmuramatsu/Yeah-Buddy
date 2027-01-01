import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const DEMO_DIR = path.dirname(__filename);
const REPO_ROOT = path.resolve(DEMO_DIR, '..', '..');
const MEDIA_DIR = path.join(REPO_ROOT, 'docs', 'media');
const TMP_DIR = path.join(DEMO_DIR, '.tmp');
const DEMO_DB_PATH = path.join(TMP_DIR, 'demo.db');
const SEED_SCRIPT = path.join(DEMO_DIR, 'seed_demo_db.py');
const FRONTEND_DIR = path.join(REPO_ROOT, 'frontend');
const FRONTEND_INDEX = path.join(FRONTEND_DIR, 'dist', 'index.html');
const EXPORT_MP4 = process.argv.includes('--mp4');

function resolvePython() {
  const candidates = [
    path.join(REPO_ROOT, 'backend', '.venv', 'Scripts', 'python.exe'),
    path.join(REPO_ROOT, 'backend', '.venv', 'bin', 'python'),
    'python3',
    'python',
  ];
  for (const candidate of candidates) {
    if (path.isAbsolute(candidate) && !fs.existsSync(candidate)) continue;
    const probe = spawnSync(candidate, ['--version'], { stdio: 'ignore' });
    if (probe.status === 0) return candidate;
  }
  throw new Error('Could not find a working Python interpreter.');
}

function assertCommand(cmd, args = ['-version']) {
  const res = spawnSync(cmd, args, { stdio: 'ignore' });
  if (res.status !== 0) {
    throw new Error(`Required command "${cmd}" is not available on PATH.`);
  }
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : null;
      server.close((err) => {
        if (err) reject(err);
        else if (port === null) reject(new Error('Failed to allocate a free port.'));
        else resolve(port);
      });
    });
    server.on('error', reject);
  });
}

async function waitForHealth(baseUrl, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/health`);
}

function runChecked(cmd, args, options = {}) {
  const res = spawnSync(cmd, args, { stdio: 'inherit', ...options });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(' ')}`);
  }
}

function convertToGif(
  inputWebm,
  outputGif,
  { fps, width, maxColors = 96, dither = 'none', startOffsetSec = 0.5, speedFactor = 1.0 },
) {
  const palettePath = path.join(TMP_DIR, `${path.basename(outputGif, '.gif')}-palette.png`);
  const ptsPrefix = speedFactor !== 1.0 ? `setpts=${(1 / speedFactor).toFixed(3)}*PTS,` : '';
  const filter = `${ptsPrefix}fps=${fps},scale=${width}:-1:flags=lanczos`;
  const paletteUse =
    dither === 'none'
      ? 'paletteuse=dither=none:diff_mode=rectangle'
      : `paletteuse=dither=${dither}:diff_mode=rectangle`;

  runChecked('ffmpeg', [
    '-y',
    '-ss',
    String(startOffsetSec),
    '-i',
    inputWebm,
    '-vf',
    `${filter},palettegen=max_colors=${maxColors}:stats_mode=diff`,
    '-update',
    '1',
    palettePath,
  ]);

  runChecked('ffmpeg', [
    '-y',
    '-ss',
    String(startOffsetSec),
    '-i',
    inputWebm,
    '-i',
    palettePath,
    '-lavfi',
    `${filter} [x]; [x][1:v] ${paletteUse}`,
    '-loop',
    '0',
    outputGif,
  ]);
}

function convertToMp4(inputWebm, outputMp4, { fps = 30, startOffsetSec = 0.5 } = {}) {
  runChecked('ffmpeg', [
    '-y',
    '-ss',
    String(startOffsetSec),
    '-i',
    inputWebm,
    '-vf',
    `fps=${fps},scale=trunc(iw/2)*2:trunc(ih/2)*2`,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-crf',
    '23',
    '-preset',
    'medium',
    '-movflags',
    '+faststart',
    outputMp4,
  ]);
}

function tapRippleInitScript() {
  const styleId = '__demo_ripple_style__';
  const ensureStyle = () => {
    if (document.getElementById(styleId)) return;
    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = `
      .__demo-ripple__ {
        position: fixed;
        width: 28px;
        height: 28px;
        border-radius: 9999px;
        background: rgba(245, 158, 11, 0.35);
        border: 2px solid rgba(251, 191, 36, 0.95);
        pointer-events: none;
        transform: translate(-50%, -50%) scale(0.4);
        opacity: 0.95;
        z-index: 2147483647;
        animation: __demo_ripple_anim__ 520ms ease-out forwards;
      }
      @keyframes __demo_ripple_anim__ {
        to {
          transform: translate(-50%, -50%) scale(2.1);
          opacity: 0;
        }
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  };

  window.addEventListener(
    'pointerdown',
    (ev) => {
      ensureStyle();
      const dot = document.createElement('div');
      dot.className = '__demo-ripple__';
      dot.style.left = `${ev.clientX}px`;
      dot.style.top = `${ev.clientY}px`;
      document.documentElement.appendChild(dot);
      window.setTimeout(() => dot.remove(), 550);
    },
    { capture: true, passive: true },
  );
}

function desktopCursorInitScript() {
  const cursorId = '__demo_desktop_cursor__';
  const styleId = '__demo_desktop_cursor_style__';

  const ensureCursor = () => {
    if (!document.getElementById(styleId)) {
      const style = document.createElement('style');
      style.id = styleId;
      style.textContent = `
        #${cursorId} {
          position: fixed;
          top: 0;
          left: 0;
          width: 24px;
          height: 24px;
          pointer-events: none;
          z-index: 2147483647;
          transform: translate(-2px, -2px) scale(1);
          transform-origin: 2px 2px;
          transition: transform 90ms ease-out;
          filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.45));
        }
        #${cursorId}.__pressed__ {
          transform: translate(-2px, -2px) scale(0.84);
        }
      `;
      (document.head || document.documentElement).appendChild(style);
    }

    let cursor = document.getElementById(cursorId);
    if (!cursor) {
      cursor = document.createElement('div');
      cursor.id = cursorId;
      cursor.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
          <path d="M4 2.5 L4 20.5 L8.8 15.8 L12.2 22 L15 20.6 L11.6 14.4 L18.5 14.4 Z"
                fill="#ffffff" stroke="#0f172a" stroke-width="1.6" stroke-linejoin="round" />
        </svg>
      `;
      cursor.style.left = '640px';
      cursor.style.top = '260px';
      (document.body || document.documentElement).appendChild(cursor);
    }
    return cursor;
  };

  const updatePos = (ev) => {
    const cursor = ensureCursor();
    cursor.style.left = `${ev.clientX}px`;
    cursor.style.top = `${ev.clientY}px`;
  };

  window.addEventListener('pointermove', updatePos, { capture: true, passive: true });
  window.addEventListener('mousemove', updatePos, { capture: true, passive: true });
  window.addEventListener(
    'pointerdown',
    (ev) => {
      const cursor = ensureCursor();
      cursor.style.left = `${ev.clientX}px`;
      cursor.style.top = `${ev.clientY}px`;
      cursor.classList.add('__pressed__');
      window.setTimeout(() => cursor.classList.remove('__pressed__'), 140);
    },
    { capture: true, passive: true },
  );
  window.addEventListener('DOMContentLoaded', ensureCursor, { once: true });
}

async function moveAndClick(page, locator, { steps = 16, pauseBefore = 250, pauseAfter = 1200 } = {}) {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error(`Could not resolve bounding box for locator: ${locator}`);
  }
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy, { steps });
  await pause(page, pauseBefore);
  await page.mouse.click(cx, cy);
  await pause(page, pauseAfter);
}

async function tapWithFocus(page, locator, { pauseBefore = 450, pauseAfter = 900, scroll = false } = {}) {
  await locator.waitFor({ state: 'visible', timeout: 10000 });
  if (scroll) {
    await locator.scrollIntoViewIfNeeded();
    await pause(page, 350);
  }
  await locator.evaluate((el) => {
    el.dataset.__demoPrevOutline = el.style.outline || '';
    el.dataset.__demoPrevOutlineOffset = el.style.outlineOffset || '';
    el.setAttribute('data-demo-focused', '1');
    el.style.outline = '2.5px solid rgba(251, 191, 36, 0.95)';
    el.style.outlineOffset = '3px';
  });
  await pause(page, pauseBefore);
  await locator.click();
  await pause(page, 180);
  await page.evaluate(() => {
    document.querySelectorAll('[data-demo-focused]').forEach((el) => {
      el.style.outline = el.dataset.__demoPrevOutline ?? '';
      el.style.outlineOffset = el.dataset.__demoPrevOutlineOffset ?? '';
      delete el.dataset.__demoPrevOutline;
      delete el.dataset.__demoPrevOutlineOffset;
      el.removeAttribute('data-demo-focused');
    });
  });
  await pause(page, Math.max(0, pauseAfter - 180));
}

async function pause(page, ms) {
  await page.waitForTimeout(ms);
}

async function smoothScrollTo(page, topY) {
  await page.evaluate((y) => {
    window.scrollTo({ top: y, behavior: 'smooth' });
  }, topY);
  await pause(page, 650);
}

async function recordMobileScene(browser, baseUrl) {
  const videoDir = path.join(TMP_DIR, 'video-mobile');
  fs.mkdirSync(videoDir, { recursive: true });

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
    recordVideo: { dir: videoDir, size: { width: 390, height: 844 } },
  });
  await context.addInitScript(tapRippleInitScript);
  await context.addInitScript(() => {
    try {
      localStorage.setItem('theme', 'dark');
      localStorage.setItem('yeah-buddy-theme', 'dark');
    } catch {
      // ignore
    }
  });

  const page = await context.newPage();
  const video = page.video();

  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  const startBtn = page.locator('button:has-text("Start Workout")');
  await startBtn.waitFor({ state: 'visible', timeout: 15000 });
  await pause(page, 1000);

  await tapWithFocus(page, startBtn, { pauseBefore: 400, pauseAfter: 900 });
  const finishBtn = page.locator('button:has-text("Finish Workout")');
  await finishBtn.waitFor({ state: 'visible', timeout: 10000 });

  // Adjust Bench Press set 1 weight and reps
  const incWeightBtn = page.locator('button[aria-label="Increase weight for set 1"]').first();
  await tapWithFocus(page, incWeightBtn, { pauseBefore: 350, pauseAfter: 550 });

  const incRepsBtn = page.locator('button[aria-label="Increase reps for set 1"]').first();
  await tapWithFocus(page, incRepsBtn, { pauseBefore: 350, pauseAfter: 550 });

  // Complete Bench Press set 1 -> Rest Timer auto-starts
  await tapWithFocus(page, page.locator('button[aria-label="Mark Bench Press set 1 done"]'), {
    pauseBefore: 400,
    pauseAfter: 900,
  });
  const add15Btn = page.locator('button[aria-label="Add 15 seconds"]');
  await add15Btn.waitFor({ state: 'visible', timeout: 5000 });

  // Capture crisp mobile active workout + rest timer screenshot (hide any fading ripple first)
  await page.evaluate(() => {
    document.querySelectorAll('.__demo-ripple__').forEach((el) => el.remove());
  });
  await page.screenshot({
    path: path.join(MEDIA_DIR, 'workout-mobile-dark.png'),
    fullPage: false,
  });

  // Increase timer (+15s) and skip timer
  await tapWithFocus(page, add15Btn, { pauseBefore: 400, pauseAfter: 900 });
  await tapWithFocus(page, page.locator('button[aria-label="Skip rest timer"]'), {
    pauseBefore: 350,
    pauseAfter: 600,
  });

  // Disable Auto-Rest timer
  const autoRestBtn = page.locator(
    'button[title="Automatically start rest timer when checking off a set"]',
  );
  await tapWithFocus(page, autoRestBtn, { pauseBefore: 500, pauseAfter: 900 });

  // Complete Bench Press sets 2 and 3 (timer stays off) -> auto-collapses & advances
  await tapWithFocus(page, page.locator('button[aria-label="Mark Bench Press set 2 done"]'), {
    pauseBefore: 350,
    pauseAfter: 800,
  });

  await tapWithFocus(page, page.locator('button[aria-label="Mark Bench Press set 3 done"]'), {
    pauseBefore: 400,
    pauseAfter: 1100,
  });

  // Complete all sets on Incline Dumbbell Press and Overhead Press
  const allInclineBtn = page.locator(
    'button[aria-label="Mark all sets done for Incline Dumbbell Press"]',
  );
  await tapWithFocus(page, allInclineBtn, { pauseBefore: 600, pauseAfter: 1200 });

  const allOhpBtn = page.locator(
    'button[aria-label="Mark all sets done for Overhead Press"]',
  );
  await tapWithFocus(page, allOhpBtn, { pauseBefore: 600, pauseAfter: 1200 });

  // Scroll down to Finish Workout and complete the session
  await tapWithFocus(page, finishBtn, { pauseBefore: 450, pauseAfter: 1100, scroll: true });

  const summaryDialog = page.locator('[role="dialog"]');
  await summaryDialog.waitFor({ state: 'visible', timeout: 10000 });

  await page.evaluate(() => {
    document.querySelectorAll('.__demo-ripple__').forEach((el) => el.remove());
  });
  await page.screenshot({
    path: path.join(MEDIA_DIR, 'summary-mobile-dark.png'),
    fullPage: false,
  });

  // Jump to Stats & History and scroll through heatmap & chart
  await page.locator('button:has-text("View Stats")').click();
  await page.locator('.recharts-responsive-container').first().waitFor({ state: 'visible', timeout: 10000 });
  await pause(page, 1000);
  await smoothScrollTo(page, 420);
  await pause(page, 1100);

  const recordedPath = await video.path();
  await context.close();

  const targetWebm = path.join(TMP_DIR, 'raw-mobile.webm');
  fs.copyFileSync(recordedPath, targetWebm);
  return targetWebm;
}

async function captureDesktopScreenshots(browser, baseUrl) {
  // Capture dark & light stats views with full KPI cards, heatmap, and progression chart in one clean frame
  const statsContext = await browser.newContext({
    viewport: { width: 1280, height: 1010 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  });
  const statsPage = await statsContext.newPage();

  await statsPage.goto(baseUrl, { waitUntil: 'networkidle' });
  await statsPage.locator('button:has-text("Stats & History")').click();
  await statsPage.locator('.recharts-responsive-container').first().waitFor({ state: 'visible', timeout: 15000 });
  // Wait for Recharts area animation to finish completely
  await pause(statsPage, 2200);

  await statsPage.screenshot({
    path: path.join(MEDIA_DIR, 'stats-desktop-dark.png'),
    fullPage: false,
  });

  // Load light theme fresh so Recharts gradients & path render completely cleanly
  const lightStatsContext = await browser.newContext({
    viewport: { width: 1280, height: 1010 },
    deviceScaleFactor: 2,
    colorScheme: 'light',
    reducedMotion: 'reduce',
  });
  await lightStatsContext.addInitScript(() => {
    try {
      localStorage.setItem('theme', 'light');
      localStorage.setItem('yeah-buddy-theme', 'light');
    } catch {
      // ignore
    }
  });
  const lightPage = await lightStatsContext.newPage();
  await lightPage.goto(baseUrl, { waitUntil: 'networkidle' });
  // Ensure light mode is active even if the app uses a different localStorage key
  const switchToLightBtn = lightPage.locator('button[aria-label="Switch to light theme"]');
  if (await switchToLightBtn.count()) {
    await switchToLightBtn.click();
  }
  await lightPage.locator('button:has-text("Stats & History")').click();
  await lightPage.locator('.recharts-responsive-container').first().waitFor({ state: 'visible', timeout: 15000 });
  await pause(lightPage, 2200);
  await lightPage.screenshot({
    path: path.join(MEDIA_DIR, 'stats-desktop-light.png'),
    fullPage: false,
  });
  await lightStatsContext.close();

  // Capture Admin view at standard 1280x800 landscape aspect
  await statsPage.setViewportSize({ width: 1280, height: 800 });
  await statsPage.locator('nav[aria-label="Main navigation"] button:has-text("Admin")').click();
  await statsPage.locator('h2:has-text("Routine & Exercise Admin")').waitFor({ state: 'visible', timeout: 10000 });
  await pause(statsPage, 700);
  await statsPage.screenshot({
    path: path.join(MEDIA_DIR, 'admin-desktop-dark.png'),
    fullPage: false,
  });

  await statsContext.close();
}

async function recordDesktopScene(browser, baseUrl) {
  const videoDir = path.join(TMP_DIR, 'video-desktop');
  fs.mkdirSync(videoDir, { recursive: true });

  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
    recordVideo: { dir: videoDir, size: { width: 1280, height: 800 } },
  });
  await context.addInitScript(tapRippleInitScript);
  await context.addInitScript(desktopCursorInitScript);
  const page = await context.newPage();
  const video = page.video();

  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.mouse.move(640, 260);
  await pause(page, 900);

  // Navigate to Stats & History and let KPIs + 12-week adherence heatmap breathe
  const statsTabBtn = page.locator('button:has-text("Stats & History")');
  await moveAndClick(page, statsTabBtn, { steps: 16, pauseBefore: 250, pauseAfter: 1600 });
  await page.locator('.recharts-responsive-container').first().waitFor({ state: 'visible', timeout: 15000 });

  // Smoothly scroll down so the full Exercise Progression section (chart + table) is framed cleanly
  const progSection = page.locator('section:has-text("Exercise Progression")').first();
  if (await progSection.count()) {
    const targetY = await progSection.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return Math.max(0, window.scrollY + rect.top - 72);
    });
    await smoothScrollTo(page, targetY);
    await pause(page, 1300);
  } else {
    await smoothScrollTo(page, 520);
    await pause(page, 1300);
  }

  for (const metricLabel of ['Total Volume', 'Total Reps', 'Max Weight']) {
    const btn = page.locator(`button:has-text("${metricLabel}")`).first();
    if (await btn.count()) {
      await moveAndClick(page, btn, { steps: 16, pauseBefore: 250, pauseAfter: 1350 });
    }
  }

  // Switch to Admin tab and inspect another training day + backup controls
  await smoothScrollTo(page, 0);
  const adminNavBtn = page.locator('nav[aria-label="Main navigation"] button:has-text("Admin")');
  await moveAndClick(page, adminNavBtn, { steps: 18, pauseBefore: 250, pauseAfter: 1500 });
  await page.locator('h2:has-text("Routine & Exercise Admin")').waitFor({ state: 'visible', timeout: 10000 });

  const pullDayBtn = page.locator('button:has-text("Pull — Back & Biceps")').first();
  if (await pullDayBtn.count()) {
    await moveAndClick(page, pullDayBtn, { steps: 16, pauseBefore: 250, pauseAfter: 1300 });
  }

  await smoothScrollTo(page, 600);
  await pause(page, 1400);

  // Brief light-theme preview and back to dark
  await smoothScrollTo(page, 0);
  const toLightBtn = page.locator('button[aria-label="Switch to light theme"]');
  await moveAndClick(page, toLightBtn, { steps: 18, pauseBefore: 250, pauseAfter: 1400 });
  const toDarkBtn = page.locator('button[aria-label="Switch to dark theme"]');
  await moveAndClick(page, toDarkBtn, { steps: 10, pauseBefore: 200, pauseAfter: 1000 });

  const recordedPath = await video.path();
  await context.close();

  const targetWebm = path.join(TMP_DIR, 'raw-desktop.webm');
  fs.copyFileSync(recordedPath, targetWebm);
  return targetWebm;
}

async function main() {
  assertCommand('ffmpeg');
  const pythonExe = resolvePython();

  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });

  if (!fs.existsSync(FRONTEND_INDEX)) {
    console.log('Building frontend/dist...');
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    runChecked(npmCmd, ['run', 'build'], { cwd: FRONTEND_DIR });
  }

  console.log('Seeding temporary demo database...');
  runChecked(pythonExe, [SEED_SCRIPT, DEMO_DB_PATH], { cwd: REPO_ROOT });

  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`Starting FastAPI server on ${baseUrl}...`);

  const server = spawn(
    pythonExe,
    ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(port)],
    {
      cwd: path.join(REPO_ROOT, 'backend'),
      env: {
        ...process.env,
        DB_PATH: DEMO_DB_PATH,
        PYTHONPATH: path.join(REPO_ROOT, 'backend'),
        TZ: 'UTC',
      },
      stdio: 'pipe',
    },
  );

  server.stderr.on('data', (chunk) => {
    const text = chunk.toString();
    if (text.toLowerCase().includes('error') || text.toLowerCase().includes('traceback')) {
      process.stderr.write(text);
    }
  });

  try {
    await waitForHealth(baseUrl);
    const browser = await chromium.launch({ headless: true });
    try {
      console.log('Capturing desktop screenshots...');
      await captureDesktopScreenshots(browser, baseUrl);

      console.log('Recording desktop stats & admin tour...');
      const desktopWebm = await recordDesktopScene(browser, baseUrl);

      // Re-seed clean DB right before mobile workout scene so Push is always Recommended Next
      runChecked(pythonExe, [SEED_SCRIPT, DEMO_DB_PATH], { cwd: REPO_ROOT });

      console.log('Recording mobile workout flow...');
      const mobileWebm = await recordMobileScene(browser, baseUrl);

      console.log('Converting recordings to optimized GIFs with ffmpeg...');
      convertToGif(mobileWebm, path.join(MEDIA_DIR, 'demo-workout-mobile.gif'), {
        fps: 14,
        width: 300,
        maxColors: 80,
        dither: 'none',
        startOffsetSec: 0.5,
        speedFactor: 1.0,
      });
      convertToGif(desktopWebm, path.join(MEDIA_DIR, 'demo-stats-admin-desktop.gif'), {
        fps: 15,
        width: 760,
        maxColors: 128,
        dither: 'none',
        startOffsetSec: 0.5,
        speedFactor: 1.0,
      });

      if (EXPORT_MP4) {
        console.log('Exporting 30 fps MP4 clips with ffmpeg...');
        convertToMp4(mobileWebm, path.join(MEDIA_DIR, 'demo-workout-mobile.mp4'), {
          fps: 30,
          startOffsetSec: 0.5,
        });
        convertToMp4(desktopWebm, path.join(MEDIA_DIR, 'demo-stats-admin-desktop.mp4'), {
          fps: 30,
          startOffsetSec: 0.5,
        });
      }
    } finally {
      await browser.close();
    }
  } finally {
    if (!server.killed) {
      server.kill('SIGTERM');
    }
  }

  console.log('\nGenerated demo media:');
  for (const name of fs.readdirSync(MEDIA_DIR).sort()) {
    const stats = fs.statSync(path.join(MEDIA_DIR, name));
    const sizeKb = (stats.size / 1024).toFixed(1);
    const sizeMb = (stats.size / (1024 * 1024)).toFixed(2);
    console.log(`  - docs/media/${name} (${stats.size > 1024 * 1024 ? `${sizeMb} MB` : `${sizeKb} KB`})`);
  }

  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  console.log('\nCleaned up scripts/demo/.tmp/.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
