# Mars160 的博客

本站使用 [Hugo](https://gohugo.io/) 和 [Blowfish](https://blowfish.page/) 主题生成，发布在 <https://mars160.github.io/>。

## 准备环境

安装 Git 和 [Hugo Extended](https://gohugo.io/installation/)。本地和 GitHub Actions 使用 Hugo `0.171.0`，可用 `hugo version` 检查版本。Blowfish `v3.11.0` 声明支持的最高 Hugo 版本是 `0.170.1`；用 `0.171.0` 构建会提示版本超出支持范围，但本项目已验证可以生成。

首次克隆时一起拉取主题子模块：

```bash
git clone --recurse-submodules https://github.com/Mars160/mars160.github.io.git
cd mars160.github.io
```

如果已经克隆过仓库，在仓库根目录补拉主题：

```bash
git submodule update --init --recursive
```

## 本地预览和写文章

在仓库根目录运行：

```bash
hugo server -D
```

打开 <http://localhost:1313/>。`-D` 会让草稿也出现在预览中。

用以下命令新建文章：

```bash
hugo new content posts/my-new-post/index.md
```

编辑 `content/posts/my-new-post/index.md`，配图可以放在同一目录。新文章默认是 `draft = true`，准备发布时改为 `draft = false`。

## 生成静态网站

```bash
hugo --gc --minify
```

生成的文件位于 `public/`，正式构建默认不包含草稿。如果要部署到其他地址，可用 `--baseURL` 指定站点根 URL，或修改根目录 `hugo.toml` 中的 `baseURL`。

## 发布到 GitHub Pages

推送到 `main` 后，[构建工作流](.github/workflows/hugo.yaml)会重新生成网站并部署 `public/`，不用手动提交生成文件。也可以在仓库的 **Actions → Build and deploy** 中手动运行。首次启用时，在 **Settings → Pages → Build and deployment** 中将 **Source** 设为 **GitHub Actions**。
