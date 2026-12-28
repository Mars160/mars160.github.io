import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { apply, stat } from './blog.js';

function freePort() {
  return new Promise((resolve, reject) => {
    const socket = net.createServer();
    socket.on('error', reject).listen(0, '127.0.0.1', () => {
      const { port } = socket.address();
      socket.close(() => resolve(port));
    });
  });
}
export async function preview(root, hugo, plan) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'hugo-papers-'));
  const cleanup = () => fs.rm(temp, { recursive: true, force: true }).catch(console.error);
  let child;
  try {
    for (const item of [
      'hugo.toml',
      'config',
      'themes',
      'assets',
      'static',
      'layouts',
      'i18n',
      'data',
      'content_en',
    ]) {
      const src = path.join(root, item);
      if (await stat(src)) await fs.symlink(src, path.join(temp, item));
    }
    await fs.cp(path.join(root, 'content'), path.join(temp, 'content'), { recursive: true });
    await apply(path.join(temp, 'content', 'posts'), { ...plan, folder: randomUUID(), old: undefined });
    const port = await freePort();
    const base = `http://127.0.0.1:${port}/`;
    child = spawn(
      hugo,
      [
        'server',
        '--watch=false',
        '--disableLiveReload',
        '--renderToMemory',
        '--bind',
        '127.0.0.1',
        '--baseURL',
        base,
        '--port',
        String(port),
        '-F',
        '-E',
      ],
      { cwd: temp, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    child.once('close', cleanup);
    await new Promise((resolve, reject) => {
      let log = '';
      const timer = setTimeout(() => fail('Hugo 启动超时'), 30000);
      function fail(msg) {
        clearTimeout(timer);
        reject(Error(msg + '\n' + log.slice(-800)));
      }
      child.once('error', (e) => fail(e.message));
      child.once('close', () => fail('Hugo 已退出'));
      function output(data) {
        log = (log + data).slice(-4000);
        if (log.includes('Web Server is available')) {
          clearTimeout(timer);
          resolve();
        }
      }
      child.stdout.on('data', output);
      child.stderr.on('data', output);
    });
    return { url: base + 'paper-preview/', stop: () => child.kill() };
  } catch (e) {
    if (child) child.kill();
    else await cleanup();
    throw e;
  }
}
