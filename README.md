# AI的回响 · Echoes of AI

Hikoo 会话记录与上下文管理插件（`hikoo.echoes-of-ai`）。

它在本机归档会话，支持全文检索、跨会话续接和交接，并按工作区隔离成员上下文的读取。

## 下载安装

AI的回响（Echoes of AI）既内置于 **Hikoo** 主应用，也提供独立桌面应用安装包（`Echoes-of-AI-*`），请前往 [Hikoo Releases](https://github.com/hikoohq/hikoo/releases) 或 [Hikoo 官网下载页](https://hikoohq.com/download) 下载（macOS / Windows / Linux）。

> 所有 6 款 Hikoo 桌面应用均统一由 [`hikoohq/hikoo`](https://github.com/hikoohq/hikoo/releases) 发版，本仓不单独重复上传安装包。

## 从源码构建

1. 在本仓根目录操作。如果相邻目录还没有底座源码，先执行 `git clone https://github.com/hikoohq/vortex-of-ai.git ../vortex-of-ai`。再执行 `git -C ../vortex-of-ai checkout --detach "$(cat vortex.ref)"`，检出本仓锁定的提交。
2. 在 `../vortex-of-ai` 目录执行 `pnpm install && pnpm build`。
3. 回到本仓根目录执行 `pnpm install && pnpm run verify`。
