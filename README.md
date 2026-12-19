简体中文 | [English](./README_EN.md)

[![Hikoo](https://img.shields.io/badge/Project-Hikoo-blue)](https://github.com/hikoohq/hikoo)
[![Releases](https://img.shields.io/badge/Desktop-Releases-blue)](https://github.com/hikoohq/echoes-of-ai/releases/latest)
[![Website](https://img.shields.io/badge/Hikoo-Website-555)](https://hikoohq.com)
[![License](https://img.shields.io/badge/License-AGPL--3.0--only-green)](./LICENSE)

# AI的回响 · Echoes of AI — 会话归档与跨引擎交接

AI的回响集中管理 Hikoo 和受支持引擎的本机会话历史。它可以在 Hikoo 主应用中使用，也提供独立桌面窗口。

## 核心能力

- 读取受支持引擎的本地会话历史，来源设置与备注以开放格式保存。
- 按工作区、引擎、来源或标签筛选会话，并搜索已索引内容。
- 在支持续接的引擎中恢复原会话。
- 把选定会话的上下文交给另一引擎，或交给接力线程继续。
- 为获授权的项目组成员提供按工作区隔离的历史上下文读取。

## 下载安装

AI的回响独立窗口安装包在本仓发布。请从 [Echoes of AI Releases](https://github.com/hikoohq/echoes-of-ai/releases/latest) 选择适合系统与架构的 `Echoes-of-AI-` 安装包。

在 Hikoo 内使用时，请从 [Hikoo Releases](https://github.com/hikoohq/hikoo/releases/latest) 选择对应的 `Hikoo-` 主应用安装包。

## 从源码构建

使用 Git、Node.js 22.12 或更新版本与 pnpm 10.31.0。从本仓根目录开始。

1. 在相邻目录检出底座，以 `vortex.ref` 指定的提交为准。已有相邻副本时跳过克隆。

   ```sh
   git clone https://github.com/hikoohq/vortex-of-ai.git ../vortex-of-ai
   git -C ../vortex-of-ai checkout --detach "$(cat vortex.ref)"
   ```

2. 在相邻的 `vortex-of-ai` 目录安装依赖并构建底座。

   ```sh
   (cd ../vortex-of-ai && pnpm install --frozen-lockfile && pnpm run build)
   ```

3. 在本仓安装依赖并构建插件与界面产物。

   ```sh
   pnpm install --frozen-lockfile && pnpm run build
   ```

运行 `pnpm run verify` 检查仓库健康、类型与依赖边界，并执行测试。

单独运行时可用 `pnpm run build` 构建插件、`pnpm run typecheck` 检查类型、`pnpm run test` 运行测试，或用 `pnpm run check:boundaries` 检查依赖边界。

## 相关仓库与许可

- [Hikoo 主仓](https://github.com/hikoohq/hikoo) 提供产品总览与主应用安装包。
- [Vortex of AI](https://github.com/hikoohq/vortex-of-ai) 提供桌面基座与插件运行时。
- 本仓采用 [AGPL-3.0-only](./LICENSE) 许可。
