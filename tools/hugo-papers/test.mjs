import test from 'node:test';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { convert, folderName, hash, paper, render, split } from './src/paper.js';
import { apply, catalog, target } from './src/blog.js';
import { preview } from './src/preview.js';

const file = { basename: '论文', path: '论文.md' };
const p = paper('---\ntype: paper\npublish: true\nstatus: reference\n---\n# 论文\n# 方法', file);
const read = async () => ({ data: Buffer.from('image'), ext: 'png' });
test('Markdown and wiki images share one asset; preserve math, code and external URLs', async () => {
  const { body, images } = await convert(
    p.body +
      '\n![](../../../7_Assets/a.png)\n![[7_Assets/a.png|200]]\n`![[not.png]]` $a_b$ %%private%% [[other|链接]] ![](https://example.org/i.png)',
    read,
    () => null,
  );
  assert.equal(images.size, 1);
  assert.equal(body.match(/images\//g).length, 2);
  assert.match(body, /## 方法/);
  assert.ok(body.includes('`![[not.png]]` \\(a_b\\)  链接')); 
  assert.ok(!body.includes('private'));
  assert.ok(body.includes('https://example.org'));
  assert.ok(!render(p, null, body, false).includes('reference'));
});
test('new posts use the first local image in document order; existing covers are preserved', async () => {
  const { firstImage, body } = await convert('![](https://example.org/a.png)\n![](first.png)\n![[later.png]]',
    async url => ({data: Buffer.from(url), ext: 'png'}), () => null);
  assert.equal(firstImage, `images/${hash('first.png').slice(0, 24)}.png`);
  assert.equal(split(render(p, null, body, false, firstImage)).meta.featureimage, firstImage);
  const old = '---\ntitle: Paper\nfeatureimage: custom.jpg\n---\nPrevious';
  assert.equal(split(render(p, old, body, false, firstImage)).meta.featureimage, 'custom.jpg');
  assert.equal(split(render(p, null, 'text', false)).meta.featureimage, undefined);
});
test('broken attachments and unsafe folders are rejected', async () => {
  await assert.rejects(convert('text attachments/a.png)', read, () => null));
  for (const folder of ['..', '../bad', '/tmp', 'a/b', 'a\\b', '.git'])
    assert.throws(() => folderName(folder));
});
test('existing post requires approval unless digest matches, preserving metadata', () => {
  const old = '---\ntitle: 论文\ndate: 2020-01-02\ntags: [old]\n---\nold';
  const entries = [{ old, title: '论文', folder: 'legacy' }];
  assert.equal(target(p, entries, []).conflict, true);
  assert.equal(
    target(p, entries, [{ source: file.path, folder: 'legacy', digest: hash(old) }]).conflict,
    false,
  );
  const text = render(p, old, 'new', false);
  assert.deepEqual(split(text).meta, split(old).meta);
  assert.equal(render(p, text, 'new', false), text);
});
test('write a bundle; concurrent edit and symlink do not overwrite the post', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'papers-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const posts = path.join(root, 'content/posts');
  await fs.mkdir(posts, { recursive: true });
  await fs.writeFile(path.join(root, 'hugo.toml'), '');
  const plan = { folder: 'test', text: render(p, null, 'text', false), images: new Map() };
  await apply(posts, plan);
  assert.equal((await catalog(root)).entries[0].old, plan.text);
  await assert.rejects(apply(posts, { ...plan, old: 'stale', text: 'replacement' }));
  await fs.symlink(path.join(posts, 'test'), path.join(posts, 'alias'));
  await assert.rejects(apply(posts, { ...plan, folder: 'alias', old: plan.text, text: 'bad' }));
  assert.equal(await fs.readFile(path.join(posts, 'test/index.md'), 'utf8'), plan.text);
});
test('bundled plugin: batch only writes explicitly opted-in papers after review', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'papers-plugin-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const posts = path.join(root, 'content/posts');
  await fs.mkdir(posts, { recursive: true });
  await fs.writeFile(path.join(root, 'hugo.toml'), '');
  const { outputFiles } = await build({
    entryPoints: ['src/main.js'],
    bundle: true,
    platform: 'node',
    external: ['obsidian', 'electron'],
    write: false,
  });
  const mod = { exports: {} },
    commands = [],
    messages = [];
  class Plugin {
    async loadData() {
      return { root };
    }
    async saveData() {}
    addSettingTab() {}
    addRibbonIcon(_icon, _name, callback) {
      this.ribbon = callback;
    }
    addCommand(c) {
      commands.push(c);
    }
  }
  const clicks = [],
    buttons = new Map();
  class Setting {
    setName() {
      return this;
    }
    setDesc() {
      return this;
    }
    addButton(fn) {
      fn({
        setButtonText(text) {
          buttons.set(text, this);
          return this;
        },
        setCta() {
          return this;
        },
        setDisabled(value) {
          this.disabled = value;
          return this;
        },
        onClick(click) {
          this.click = click;
          return this;
        },
      });
      return this;
    }
  }
  class Modal {
    setTitle() {}
    close() {
      this.onClose();
    }
    open() {
      if (this.plans) return this.done(this.plans);
      buttons.clear();
      this.contentEl = {
        createEl() {
          return this;
        },
        appendText() {},
      };
      this.onOpen();
      const click = clicks.shift();
      if (!click) return this.close();
      const button = buttons.get(click);
      if (!button || button.disabled) throw Error('按钮不可用：' + click);
      button.click();
    }
  }
  class Notice {
    constructor(text) {
      messages.push(text);
    }
  }
  const require = createRequire(import.meta.url);
  const mocks = {
    obsidian: { Plugin, Modal, Notice, Setting, PluginSettingTab: class {} },
    electron: {},
  };
  new Function('module', 'require', outputFiles[0].text)(mod, (id) => mocks[id] || require(id));
  const plugin = new mod.exports.default();
  const files = ['yes', 'no', 'string', 'other'].map((basename) => ({
    basename,
    extension: 'md',
    path: `1_Areas/论文阅读/${basename}.md`,
  }));
  plugin.app = {
    workspace: { getActiveFile: () => files[1] },
    vault: {
      getMarkdownFiles: () => files,
      read: async (f) =>
        `---\ntype: ${f.basename === 'other' ? 'note' : 'paper'}\npublish: ${f.basename === 'string' ? '"true"' : f.basename !== 'no'}\n---\n# ${f.basename}\nhello`,
    },
  };
  await plugin.onload();
  await commands.find((c) => c.id === 'sync').callback();
  assert.deepEqual(await fs.readdir(posts), []);
  await commands.find((c) => c.id === 'batch').callback();
  assert.deepEqual(await fs.readdir(posts), ['yes'], messages.join('\n'));
  await commands.find((c) => c.id === 'batch').callback();
  assert.match(messages.at(-1), /1 篇无变化/);
  const original = await plugin.app.vault.read(files[1]);
  clicks.push('仅同步这一篇');
  await plugin.ribbon();
  assert.deepEqual((await fs.readdir(posts)).sort(), ['no', 'yes'], messages.join('\n'));
  assert.equal(await plugin.app.vault.read(files[1]), original);
  const untyped = { basename: 'plain', extension: 'md', path: 'Inbox/plain.md' };
  const readNote = plugin.app.vault.read;
  plugin.app.vault.read = async (file) => file === untyped ? '# Plain\nNo front matter.' : readNote(file);
  for (const file of [untyped, files[3]]) {
    plugin.app.workspace.getActiveFile = () => file;
    clicks.push('仅同步这一篇');
    await plugin.ribbon();
    const output = await fs.readFile(path.join(posts, file.basename, 'index.md'), 'utf8');
    assert.match(output, file === untyped ? /No front matter/ : /hello/);
  }
  plugin.app.workspace.getActiveFile = () => files[1];
  let marked = false;
  plugin.app.fileManager = {
    async processFrontMatter(file, cb) {
      assert.equal(file, files[1]);
      const meta = { type: 'paper', publish: false };
      cb(meta);
      marked = meta.publish;
      plugin.app.vault.read = async () => original.replace('publish: false', 'publish: true');
    },
  };
  clicks.push('添加 publish: true');
  await plugin.ribbon();
  assert.equal(marked, true);
  assert.equal(buttons.has('添加 publish: true'), false);
  assert.ok(buttons.has('本地预览'));
  await fs.appendFile(path.join(posts, 'no/index.md'), 'Edited');
  await plugin.ribbon();
  assert.equal(buttons.get('仅同步这一篇').disabled, true);
});
test('Hugo serves a temporary preview with a local image', { skip: !process.env.HUGO }, async (t) => {
  const { images, body } = await convert(
    'Hello preview $s_k$\n![[demo.png]]\n\n$$\n\\mathcal{L}_{div}\n=\n\\frac{1}{2}\n$$\n\n`$literal$`',
    async () => ({
      ext: 'png',
      data: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
    }),
    () => null,
  );
  const server = await preview(path.resolve('../..'), process.env.HUGO, {
    images,
    text: render(p, null, body, true),
  });
  t.after(() => server.stop());
  const response = await fetch(server.url);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(html.includes('Hello preview \\(s_k\\)'));
  assert.ok(html.includes('$$\n\\mathcal{L}_{div}\n\\mathrel{=}\n\\frac{1}{2}\n$$'));
  assert.ok(html.includes('$literal$'));
  assert.ok(!html.includes('mathcall_div'));
  assert.ok(html.includes([...images.keys()][0]));
  assert.equal((await fetch(new URL([...images.keys()][0], server.url))).status, 200);
});
