import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { folderName, hash, key, split } from './paper.js';

export async function stat(file) {
  try {
    return await fs.lstat(file);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
}
async function directory(dir, create = false) {
  if (create)
    await fs.mkdir(dir).catch((e) => {
      if (e.code !== 'EEXIST') throw e;
    });
  if (!(await stat(dir))?.isDirectory()) throw Error(`不是普通目录：${dir}`);
}
export async function catalog(root) {
  if (!path.isAbsolute(root)) throw Error('请在插件设置中填写博客绝对路径');
  await fs.access(path.join(root, 'hugo.toml'));
  await directory(path.join(root, 'content'));
  const posts = path.join(root, 'content', 'posts');
  await directory(posts);
  const entries = [];
  for (const dir of await fs.readdir(posts, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const file = path.join(posts, dir.name, 'index.md');
    if (!(await stat(file))?.isFile()) continue;
    const old = await fs.readFile(file, 'utf8');
    const { meta } = split(old);
    entries.push({ folder: dir.name, old, title: meta.title || dir.name });
  }
  return { posts, entries };
}
export function target(p, entries, records) {
  const record = records.find((r) => r.source === p.file.path);
  const explicit = p.meta.blog_folder || p.meta.blog_slug;
  if (record && explicit && record.folder !== explicit)
    throw Error('目录与同步记录不一致，不自动移动文章');
  const fixed = record?.folder || explicit;
  const keys = [key(p.title), key(p.file.basename)];
  const matches = entries.filter((e) =>
    fixed
      ? e.folder.normalize() === folderName(fixed).normalize()
      : keys.includes(key(e.folder)) || keys.includes(key(e.title)),
  );
  if (matches.length > 1) throw Error('匹配到多个目录，请指定 blog_folder');
  const folder = folderName(matches[0]?.folder || fixed || p.file.basename.replace(/:/g, '：'));
  if (records.some((r) => key(r.folder) === key(folder) && r.source !== p.file.path))
    throw Error('目录已绑定其他笔记');
  const old = matches[0]?.old;
  return { folder, old, conflict: !!old && record?.digest !== hash(old) };
}

// Never overwrite attachments. Replace only the reviewed version of index.md.
export async function apply(posts, plan) {
  const dir = path.join(posts, folderName(plan.folder));
  const file = path.join(dir, 'index.md');
  await directory(path.dirname(posts));
  await directory(posts);
  if (plan.old === undefined) await fs.mkdir(dir);
  await directory(dir);
  if (plan.images.size) await directory(path.join(dir, 'images'), true);
  for (const [name, data] of plan.images) {
    const dest = path.join(dir, name);
    if (await stat(dest)) {
      if (!(await stat(dest)).isFile() || !(await fs.readFile(dest)).equals(data))
        throw Error(`图片冲突：${name}`);
    } else await fs.writeFile(dest, data, { flag: 'wx' });
  }
  if (plan.old === undefined) return fs.writeFile(file, plan.text, { flag: 'wx' });
  const tmp = path.join(dir, '.' + randomUUID() + '.tmp');
  try {
    await fs.writeFile(tmp, plan.text, { flag: 'wx' });
    if (!(await stat(file))?.isFile() || (await fs.readFile(file, 'utf8')) !== plan.old)
      throw Error('确认期间博客已变化，请重新检查');
    await fs.rename(tmp, file);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}
