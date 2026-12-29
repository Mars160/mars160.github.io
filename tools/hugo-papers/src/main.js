import { Plugin, PluginSettingTab, Setting, Modal, Notice, TFile } from 'obsidian';
import { shell } from 'electron';
import path from 'node:path';
import os from 'node:os';
import { createPatch } from 'diff';
import { paper, convert, hash, render, split } from './paper.js';
import { apply, catalog, target, stat } from './blog.js';
import { preview } from './preview.js';

function difference(el, plan) {
  const details = el.createEl('details');
  details.createEl('summary', {
    text: `posts/${plan.folder} · ${plan.images.size} 张本地图片 · 查看差异`,
  });
  details.ontoggle = () => {
    if (!details.open || details.querySelector('pre')) return;
    const pre = details.createEl('pre', { text: createPatch('index.md', plan.old || '', plan.text) });
    pre.style.whiteSpace = 'pre-wrap';
    pre.style.maxHeight = '40vh';
    pre.style.overflow = 'auto';
  };
}

class PaperPanel extends Modal {
  constructor(app, plan, done) {
    super(app);
    this.plan = plan;
    this.done = done;
  }
  onOpen() {
    const p = this.plan;
    const el = this.contentEl;
    this.setTitle('Hugo · 当前论文');
    el.createEl('h3', { text: p.title });
    el.createEl('p', { text: p.source, cls: 'setting-item-description' });
    const status = p.same
      ? '已同步，无变化'
      : p.conflict
        ? '已有博客文章，请核对差异'
        : p.old
          ? '有更新'
          : '新文章';
    new Setting(el).setName(status).setDesc('仅同步这一篇到本地，不修改笔记，不推送 GitHub。');
    if (!p.same) difference(el, p);
    else el.createEl('p', { text: `posts/${p.folder}` });
    const mark = new Setting(el)
      .setName('发布标记 · 可选')
      .setDesc(
        p.marked ? '已设置 publish: true。' : '预览和单篇同步无需标记。仅点击右侧按钮才会修改笔记属性。',
      );
    if (!p.marked)
      mark.addButton((b) => b.setButtonText('添加 publish: true').onClick(() => this.choose('mark')));
    const actions = new Setting(el);
    actions.addButton((b) => b.setButtonText('本地预览').onClick(() => this.choose('preview')));
    if (!p.same) {
      let sync;
      actions.addButton((b) => {
        sync = b
          .setButtonText('仅同步这一篇')
          .setCta()
          .setDisabled(p.conflict)
          .onClick(() => this.choose('sync'));
      });
      if (p.conflict) {
        const label = el.createEl('label');
        const box = label.createEl('input', { type: 'checkbox' });
        label.appendText(' 我已检查差异，允许覆盖博客现有正文');
        box.onchange = () => sync.setDisabled(!box.checked);
      }
    }
  }
  choose(action) {
    this.action = action;
    this.close();
  }
  onClose() {
    this.done(this.action);
  }
}

class Review extends Modal {
  constructor(app, plans, issues, done) {
    super(app);
    Object.assign(this, { plans, issues, done });
  }
  onOpen() {
    this.setTitle('同步到 Hugo · 仅写入本地');
    const el = this.contentEl;
    el.createEl('p', {
      text: '请核对目录和差异。首次关联或博客被单独编辑过的文章默认不勾选。同步会替换所选正文，不会提交 Git。',
    });
    for (const text of this.issues) el.createEl('p', { text, cls: 'mod-warning' });
    const checked = new Set();
    const button = el.createEl('button', { cls: 'mod-cta' });
    function update() {
      button.disabled = !checked.size;
      button.setText(`同步 ${checked.size} 篇`);
    }
    for (const plan of this.plans) {
      const { file, old, conflict } = plan;
      const row = el.createDiv();
      const label = row.createEl('label');
      const box = label.createEl('input', { type: 'checkbox' });
      box.checked = !conflict;
      box.onchange = () => {
        if (box.checked) checked.add(plan);
        else checked.delete(plan);
        update();
      };
      if (box.checked) checked.add(plan);
      label.appendText(` ${conflict ? '⚠ 覆盖已有内容' : old ? '更新' : '新增'} · ${file.basename}`);
      difference(row, plan);
      row.createEl('hr');
    }
    update();
    button.onclick = () => {
      this.result = [...checked];
      this.close();
    };
    el.createEl('button', { text: '取消' }).onclick = () => this.close();
  }
  onClose() {
    this.done(this.result || []);
  }
}
class Settings extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    this.containerEl.empty();
    for (const [name, field] of [
      ['Hugo 博客绝对路径', 'root'],
      ['批量同步目录（相对知识库）', 'papers'],
      ['Hugo 可执行文件', 'hugo'],
    ]) {
      new Setting(this.containerEl).setName(name).addText((t) =>
        t.setValue(this.plugin.cfg[field]).onChange(async (value) => {
          this.plugin.cfg[field] = value.trim().replace(/\/+$/, '');
          await this.plugin.saveData(this.plugin.cfg);
        }),
      );
    }
  }
}

export default class HugoPapers extends Plugin {
  async onload() {
    this.cfg = {
      root: path.join(os.homedir(), 'Play/blog'),
      papers: '1_Areas/论文阅读',
      hugo: '/opt/homebrew/bin/hugo',
      records: [],
      ...(await this.loadData()),
    };
    this.addSettingTab(new Settings(this.app, this));
    for (const [id, name] of [
      ['preview', '本地预览当前论文'],
      ['sync', '当前论文面板：预览、标记或单篇同步'],
      ['batch', '批量同步已标记论文'],
    ])
      this.addCommand({ id, name, callback: () => this.run(id) });
    this.addCommand({ id: 'stop', name: '停止本地预览', callback: () => this.stop() });
    this.addRibbonIcon('book-open', 'Hugo：当前论文面板', () => this.run('sync'));
  }
  stop() {
    this.server?.stop();
    this.server = null;
  }
  onunload() {
    this.closed = true;
    this.stop();
    this.review?.close();
  }
  async run(mode) {
    if (this.busy) return new Notice('正在处理论文，请稍候');
    this.busy = true;
    try {
      await this.process(mode);
    } catch (e) {
      new Notice(`Hugo：${e.message}`, 10000);
    } finally {
      this.busy = false;
    }
  }
  async process(mode, selected) {
    const { vault, workspace, metadataCache } = this.app;
    const { root, papers, hugo } = this.cfg;
    const batch = mode === 'batch',
      local = mode === 'preview';
    const belongs = (f) => f?.extension === 'md' && f.path.startsWith(papers + '/');
    const active = selected || workspace.getActiveFile();
    if (!batch && active?.extension !== 'md') throw Error('请先打开一篇 Markdown 笔记');
    const files = batch ? vault.getMarkdownFiles().filter(belongs) : [active];
    const { posts, entries } = await catalog(root);
    const records = this.cfg.records.filter((r) => r.root === root);
    const plans = [],
      issues = [];
    let same = 0;
    for (const file of files) {
      try {
        const raw = await vault.read(file);
        const p = paper(raw, file);
        if (batch && (p.meta.type !== 'paper' || p.meta.publish !== true)) continue;
        const dest = local ? {} : target(p, entries, records);
        const resolve = (url) => {
          const name = decodeURIComponent(url);
          const direct = name.startsWith('.')
            ? path.posix.join(path.posix.dirname(file.path), name)
            : name;
          return (
            vault.getAbstractFileByPath(direct) || metadataCache.getFirstLinkpathDest(name, file.path)
          );
        };
        const readImage = async (url) => {
          const img = resolve(url);
          if (!(img instanceof TFile)) throw Error(`找不到图片：${url}`);
          return { data: Buffer.from(await vault.readBinary(img)), ext: img.extension };
        };
        const resolveNote = (url) => {
          const source = resolve(url)?.path;
          const folder = records.find((r) => r.source === source)?.folder;
          return entries.find((e) => e.folder === folder)?.folder;
        };
        const { body, images, firstImage } = await convert(p.body, readImage, resolveNote);
        let cover = firstImage;
        if (local) {
          // Reuse an explicit cover if it is among the preview's local assets.
          // An ambiguous blog match must not block a standalone preview.
          let existing;
          try { existing = target(p, entries, records).old; } catch { /* preview only */ }
          const meta = existing && split(existing).meta;
          const custom = meta?.featureimage || meta?.featureImage;
          if (images.has(custom)) cover = custom;
        }
        const text = render(p, dest.old, body, local, cover);
        if (local) {
          this.stop();
          this.server = await preview(root, hugo, { text, images });
          if (this.closed) return this.stop();
          await shell.openExternal(this.server.url);
          return;
        }
        const unchanged =
          dest.old === text &&
          (
            await Promise.all(
              [...images.keys()].map(async (name) =>
                (await stat(path.join(posts, dest.folder, name)))?.isFile(),
              ),
            )
          ).every(Boolean);
        if (batch && unchanged) {
          same++;
          continue;
        }
        plans.push({
          ...dest,
          file,
          source: file.path,
          raw,
          text,
          images,
          same: unchanged,
          title: p.title,
          marked: p.meta.publish === true,
        });
      } catch (e) {
        if (!batch) throw e;
        issues.push(`${file.basename}：${e.message}`);
      }
    }
    const unique = plans.filter((p) => {
      if (
        plans.some(
          (q) => q !== p && q.folder.normalize().toLowerCase() === p.folder.normalize().toLowerCase(),
        )
      ) {
        issues.push(`${p.file.basename}：多个笔记指向同一目录，已跳过`);
        return false;
      }
      return true;
    });
    if (!unique.length && !issues.length)
      return new Notice(`没有待同步的论文（${same} 篇无变化）。需设置 type: paper 和 publish: true。`);
    if (this.closed) return;
    const result = await new Promise((done) => {
      this.review = batch
        ? new Review(this.app, unique, issues, done)
        : new PaperPanel(this.app, unique[0], done);
      this.review.open();
    });
    this.review = null;
    if (!result || this.closed) return;
    if (result === 'preview') return this.process('preview', active);
    if (result === 'mark') {
      const plan = unique[0];
      if (active.path !== plan.source || (await vault.read(active)) !== plan.raw)
        throw Error('笔记已变化，请重新打开面板');
      await this.app.fileManager.processFrontMatter(active, (meta) => {
        meta.publish = true;
      });
      new Notice('已添加 publish: true，尚未同步。');
      if (!this.closed) return this.process('sync', active);
      return;
    }
    const chosen = batch ? result : result === 'sync' ? unique : [];
    if (!chosen.length) return;
    let count = 0;
    const errors = [];
    for (const plan of chosen) {
      try {
        if (plan.file.path !== plan.source || (await vault.read(plan.file)) !== plan.raw)
          throw Error('笔记已变化，请重新同步');
        await apply(posts, plan);
        this.cfg.records = this.cfg.records.filter((r) => r.root !== root || r.source !== plan.source);
        this.cfg.records.push({
          root,
          source: plan.source,
          folder: plan.folder,
          digest: hash(plan.text),
        });
        await this.saveData(this.cfg);
        count++;
      } catch (e) {
        errors.push(`${plan.source}：${e.message}`);
      }
    }
    new Notice([`已同步 ${count} 篇到本地，未推送。`, ...errors].join('\n'), 10000);
  }
}
