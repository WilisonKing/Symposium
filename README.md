# 会饮 Symposium

**简体中文** | [English](README.en.md)

会饮是 DeepSeek Harness 的多角色讨论插件。选择「会饮」模式后，会长按场景邀请角色盲审或依序发言。角色原话、轮次与会长对照表都留在同一会话里，由你决定采纳哪些意见。

当前发布版本为 **v0.2.0**，已在 **DSH Desktop 0.3.0-rc.1** 上验证。包声明支持 `>=0.3.0-rc.1 <0.4.0`，其他版本的实际验证情况见 [更新记录](CHANGELOG.md)。

## 安装

1. 下载 [v0.2.0 安装包](https://raw.githubusercontent.com/WilisonKing/Symposium/d21d7bddbe7fc256d6ce11806dcc23a08cd793d7/local-dsh-symposium-0.2.0.tgz)，或者克隆这个仓库并检出 `v0.2.0`。
2. 在 DSH 打开「插件 → 添加插件」。使用源码时选仓库下的 `bundle` 目录，使用安装包时填写 `.tgz` 的绝对路径或下载地址。
3. 新建会话，在模式选择器里选「会饮 / Symposium」，再点输入框旁的「会饮配置」。

从目录安装会链接该目录。升级时可在链接目录检出新标签，再在插件页重载或重启 DSH。从安装包安装时，可在插件页移除旧版，再添加新版安装包。

## 试开一轮

在「会饮配置」中新建场景并添加角色。角色可以跟随主会话模型，也可以选你在 DSH 中已经配置的模型。开轮前确认主会话有可用模型。

也可把 [三席代码质量审核示例](bundle/examples/code-quality-review/) 整个目录复制到工作区的 `.symposium/scenarios/`，或 DSH 家目录的 `symposium/scenarios/`。然后在「会饮配置」里将示例设为当前场景。示例三席都跟随会长模型。可以发一条消息试用：

> 请开一轮盲审，仅基于这段代码判断空数组输入的行为，不修改文件。`const sum = xs => xs.reduce((a, b) => a + b)`，约定空数组返回 0。

## 维护与发布

`bundle/package.json` 是插件管理器读取的版本。每次发布时同时更新版本号、中英文 README、[CHANGELOG.md](CHANGELOG.md) 和插件详情中的版本说明，再以 `v<版本号>` 打 Git 标签。按 SemVer 用补丁号记录修复，次版本号记录兼容新增，主版本号记录不兼容变更。

在仓库根目录运行以下命令检查并制作安装包。示例、语言资源、图标和加载补丁都随安装包分发。

```sh
node --check bundle/index.js
node --check bundle/client.js
node --test scripts/review-round-check.mjs scripts/role-config-check.mjs
node scripts/render-panel-check.cjs
npm pack ./bundle
```

源码中的 `docs/` 保存历史设计与验收记录。当前使用方式以本页和插件详情为准。工作区本地会饮配置保存在 `.symposium/`，如需分发场景，可在提交前检查内容，再复制到 `bundle/examples/`。
