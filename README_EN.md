[简体中文](./README.md) | English

[![Hikoo](https://img.shields.io/badge/Project-Hikoo-blue)](https://github.com/hikoohq/hikoo)
[![Releases](https://img.shields.io/badge/Desktop-Releases-blue)](https://github.com/hikoohq/echoes-of-ai/releases/latest)
[![Website](https://img.shields.io/badge/Hikoo-Website-555)](https://hikoohq.com)
[![License](https://img.shields.io/badge/License-AGPL--3.0--only-green)](./LICENSE)

# Echoes of AI — Session Archives and Cross-Engine Handoffs

Echoes of AI brings together local session history from Hikoo and supported engines. It runs inside Hikoo or in a standalone desktop window.

## Key Capabilities

- Read local session history from supported engines. Source settings and notes are stored in open formats.
- Filter sessions by workspace, engine, source, or tags, and search indexed content.
- Resume the original session when the engine supports continuation.
- Hand off context from a selected session to another engine or continue in a handoff thread.
- Give authorized project members access to historical context scoped to their workspace.

## Download & Install

This repository publishes the standalone Echoes of AI installers. Choose the `Echoes-of-AI-` installer for your operating system and architecture from [Echoes of AI Releases](https://github.com/hikoohq/echoes-of-ai/releases/latest).

To use it inside Hikoo, choose the corresponding `Hikoo-` installer from [Hikoo Releases](https://github.com/hikoohq/hikoo/releases/latest).

## Build from Source

Use Git, Node.js 22.12 or later, and pnpm 10.31.0. Start from this repository's root.

1. Check out the foundation next to this repository at the commit specified by `vortex.ref`. Skip cloning if the sibling checkout already exists.

   ```sh
   git clone https://github.com/hikoohq/vortex-of-ai.git ../vortex-of-ai
   git -C ../vortex-of-ai checkout --detach "$(cat vortex.ref)"
   ```

2. Install dependencies and build the foundation in the sibling `vortex-of-ai` directory.

   ```sh
   (cd ../vortex-of-ai && pnpm install --frozen-lockfile && pnpm run build)
   ```

3. Install dependencies and build the plugin and its UI assets in this repository.

   ```sh
   pnpm install --frozen-lockfile && pnpm run build
   ```

Run `pnpm run verify` for repository health, type and dependency boundary checks, and tests.

To run a step separately, use `pnpm run build` to build the plugin, `pnpm run typecheck` for type checking, `pnpm run test` for tests, or `pnpm run check:boundaries` for dependency boundary checks.

## Related Repositories & License

- [Hikoo](https://github.com/hikoohq/hikoo) hosts the product overview and main app installers.
- [Vortex of AI](https://github.com/hikoohq/vortex-of-ai) supplies the desktop foundation and plugin runtime.
- This repository is licensed under [AGPL-3.0-only](./LICENSE).
