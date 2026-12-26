import fs from 'node:fs/promises';
import path from 'node:path';
import {performance} from 'node:perf_hooks';

export async function startFrameCapture(browserWindow, directory, {fps = 15, onError = error => console.error('录制帧捕获失败', error)} = {}) {
  const framesPerSecond = Number(fps);
  if (!Number.isFinite(framesPerSecond) || framesPerSecond <= 0 || framesPerSecond > 60) throw Error('帧率必须在 0 到 60 之间');
  const interval = 1000 / framesPerSecond;
  await fs.mkdir(directory, {recursive: true});
  const existing = await fs.readdir(directory);
  let frameNumber = existing.reduce((maximum, name) => {
    const match = /^frame-(\d{6,})\.png$/i.exec(name);
    return match ? Math.max(maximum, Number(match[1])) : maximum;
  }, 0) + 1;
  let stopped = false;
  let timer;
  let running;
  let hasWarned = false;

  const capture = async () => {
    const startedAt = performance.now();
    try {
      if (browserWindow.isDestroyed() || browserWindow.webContents.isDestroyed()) {stopped = true;return;}
      const image = await browserWindow.webContents.capturePage();
      if (stopped) return;
      const filename = `frame-${String(frameNumber).padStart(6, '0')}.png`;
      await fs.writeFile(path.join(directory, filename), image.toPNG(), {flag: 'wx'});
      frameNumber++;
      hasWarned = false;
    } catch (error) {
      if (!hasWarned) {
        hasWarned = true;
        try {onError(error);} catch {}
      }
    } finally {
      let canContinue = false;
      try {canContinue = !stopped && !browserWindow.isDestroyed() && !browserWindow.webContents.isDestroyed();} catch {}
      if (canContinue) {
        const delay = Math.max(0, interval - (performance.now() - startedAt));
        timer = setTimeout(() => {running = capture();}, delay);
      }
    }
  };

  running = capture();
  return async function stopFrameCapture() {
    stopped = true;
    clearTimeout(timer);
    await running?.catch(() => {});
  };
}
