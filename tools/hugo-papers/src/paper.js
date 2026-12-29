import { parse, stringify } from 'yaml';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { math } from 'micromark-extension-math';
import { mathFromMarkdown } from 'mdast-util-math';
import { createHash } from 'node:crypto';
import path from 'node:path';

export const hash = (data) => createHash('sha256').update(data).digest('hex');
export const key = (s) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
export function split(text) {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)^---[ \t]*\r?$(?:\n)?/m.exec(text);
  if (!m || m.index) return { meta: {}, body: text };
  return { meta: parse(m[1]) || {}, body: text.slice(m[0].length) };
}
export function paper(text, file) {
  const { meta, body } = split(text);
  const first = body.match(/^\s*#[ \t]+([^\n]+)/);
  const title = String(meta.title || first?.[1] || file.basename).trim();
  const skip = first && key(title) === key(first[1]);
  return { meta, title, file, body: skip ? body.slice(first[0].length) : body };
}
export function folderName(name) {
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    /^[. _]/.test(name) ||
    /[\\/:*?"<>|#%\x00-\x1f]/.test(name) ||
    name !== name.trim() ||
    !key(name)
  )
    throw Error('目录名不合法，请填写 blog_folder（单个目录名）');
  return name;
}

// Edit source ranges rather than re-serializing Markdown, especially math and code.
export async function convert(body, readImage, resolveNote) {
  const images = new Map(),
    edits = [],
    protectedRanges = [];
  const tree = fromMarkdown(body, { extensions: [math()], mdastExtensions: [mathFromMarkdown()] });
  const nodes = [];
  function visit(n) {
    const a = n.position.start.offset,
      b = n.position.end.offset;
    if (['code', 'inlineCode', 'math', 'inlineMath'].includes(n.type)) {
      protectedRanges.push([a, b]);
      const source = body.slice(a, b);
      if (n.type === 'math') {
        // A lone '=' becomes a Setext heading before Goldmark processes math.
        const safe = source.replace(/^[ \t]*=[ \t]*$/gm, '\\mathrel{=}');
        if (safe !== source) edits.push([a, b, safe]);
      } else if (n.type === 'inlineMath' && !source.startsWith('$$')) {
        // Blowfish's KaTeX auto-render and Hugo passthrough both use \\( ... \\).
        edits.push([a, b, `\\(${source.slice(1, -1)}\\)`]);
      }
    } else {
      nodes.push([n, a, b]);
      n.children?.forEach(visit);
    }
  }
  visit(tree);
  const overlaps = (a, b) => protectedRanges.some(([x, y]) => a < y && b > x);
  const local = (url) => !/^(?:https?:|mailto:|#|\/\/)/i.test(url);
  // Wiki embeds and Markdown images are collected in separate passes.
  let firstImage, firstOffset = Infinity;
  async function image(offset, url, alt = '') {
    const { data, ext } = await readImage(url);
    if (!/^(?:png|jpe?g|webp|gif|avif)$/i.test(ext)) throw Error(`不支持的图片类型：${url}`);
    const dest = `images/${hash(data).slice(0, 24)}.${ext.toLowerCase()}`;
    images.set(dest, data);
    if (offset < firstOffset) {
      firstImage = dest;
      firstOffset = offset;
    }
    return `![${(alt || '').replace(/[\[\]\n]/g, '')}](${dest})`;
  }
  function note(url, label) {
    const target = resolveNote(url.split('#')[0]);
    const text = label.replace(/[\[\]\n]/g, '');
    return target
      ? `[${text}]({{< relref ${JSON.stringify('/posts/' + target + '/index.md')} >}})`
      : text;
  }
  for (const m of body.matchAll(/%%[\s\S]*?%%|!?\[\[([^\]\n]+)\]\]/g)) {
    const a = m.index,
      b = a + m[0].length;
    if (overlaps(a, b)) continue;
    let value = '';
    if (m[1]) {
      const [url, label] = m[1].split('|');
      value = m[0][0] === '!' ? await image(a, url, label) : note(url, label || path.basename(url, '.md'));
    }
    protectedRanges.push([a, b]);
    edits.push([a, b, value]);
  }
  for (const [n, a, b] of nodes) {
    if (n.type === 'heading' && n.depth < 6 && body[a] === '#' && !overlaps(a, a + 1))
      edits.push([a, a, '#']);
    if (overlaps(a, b)) continue;
    if (n.type === 'image' && local(n.url)) edits.push([a, b, await image(a, n.url, n.alt)]);
    if (n.type === 'link' && local(n.url)) {
      if (!/\.md(?:#|$)/i.test(n.url)) throw Error(`请检查本地链接：${n.url}`);
      edits.push([a, b, note(n.url, n.children.map((c) => c.value || '').join(''))]);
    }
    if (n.type === 'definition' && local(n.url)) throw Error(`请改用行内链接：${n.url}`);
  }
  for (const [a, b, value] of edits.sort((x, y) => y[0] - x[0]))
    body = body.slice(0, a) + value + body.slice(b);
  if (
    body.replace(/```[\s\S]*?```|`[^`\n]+`/g, '').match(/%%|!\[\[|(?:\.\.\/)+7_Assets\/|\battachments\//)
  )
    throw Error('有未转换的附件路径或未闭合的 %% 注释，请检查正文');
  return { body: body.trim(), images, firstImage };
}
export function render(p, old, body, preview, firstImage) {
  const previous = old && split(old).meta;
  if (old && !previous.title) throw Error('已有文章不是支持的 YAML 格式');
  const meta = previous || {
    title: p.title,
    date: p.meta.blog_date || new Date().toISOString(),
    categories: ['论文笔记'],
    tags: Array.isArray(p.meta.tags) ? p.meta.tags : [],
  };
  if (!previous && firstImage) meta.featureimage = firstImage;
  if (preview) Object.assign(meta, { url: '/paper-preview/', aliases: [], draft: false });
  return `---\n${stringify(meta, { lineWidth: 0 })}---\n\n{{< katex >}}\n\n${body}\n`;
}
