# Symposium

[简体中文](README.md) | **English**

Symposium is a multi-role discussion plugin for DeepSeek Harness. In Symposium mode, the chair invites roles to review independently or speak in sequence, depending on the scenario. The conversation keeps each role's original replies, the round markers, and the chair's comparison table. You decide which recommendations to adopt.

The current release is **v0.2.0**, verified on **DSH Desktop 0.3.0-rc.1**. The package declares compatibility with `>=0.3.0-rc.1 <0.4.0`. See the [changelog](CHANGELOG.md) for release and verification notes.

## Install

1. Download the [v0.2.0 installer](https://raw.githubusercontent.com/WilisonKing/Symposium/d21d7bddbe7fc256d6ce11806dcc23a08cd793d7/local-dsh-symposium-0.2.0.tgz), or clone this repository and check out `v0.2.0`.
2. In DSH, open **Plugins → Add plugin**. For a source install, select the `bundle` directory. For a package install, enter the local `.tgz` path or its download URL.
3. Start a new session, select **Symposium (会饮)**, and open **会饮配置** beside the message composer.

A directory install links to the source directory. To upgrade, check out the new tag in that directory, then reload the plugin or restart DSH. For a package install, remove the old version from the Plugins page and add the new package.

## Try a round

Open **会饮配置** to create a scenario and add roles. Each role can follow the main conversation's model or use a model you have configured in DSH. Make sure the main conversation has a working model before starting a round.

To try the [three-reviewer code quality example](bundle/examples/code-quality-review/), copy the entire example directory into `.symposium/scenarios/` in your workspace, or into `symposium/scenarios/` in the DSH home directory. Set the example as the active scenario in **会饮配置**. All three reviewers follow the main conversation's model by default. Try this prompt.

> Run one blind review round. Based only on `const sum = xs => xs.reduce((a, b) => a + b)`, determine what happens with an empty array when the expected result is 0. Make no file changes.

## Maintain and release

The plugin manager reads the version from `bundle/package.json`. For each release, update the package version, both README editions, the [changelog](CHANGELOG.md), and the version in the plugin details. Tag the release as `v<version>`. Use Semantic Versioning with patch increments for fixes, minor increments for compatible additions, and major increments for breaking changes.

Run these commands from the repository root to check and package the plugin. The package includes the example scenario, localization files, icon, and loader patch.

```sh
node --check bundle/index.js
node --check bundle/client.js
node --test scripts/review-round-check.mjs scripts/role-config-check.mjs
node scripts/render-panel-check.cjs
npm pack ./bundle
```

The `docs/` directory contains historical designs and verification notes. Use this README and the plugin details for current instructions. Workspace-specific Symposium settings live in `.symposium/`. To share a scenario, review its contents and copy it into `bundle/examples/` before committing.
