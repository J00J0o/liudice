# 版本维护与发布流程

本项目由维护者统一维护版本号、更新日志和 GitHub Release。记录位置：

| 用途 | 位置 | 维护时机 |
| --- | --- | --- |
| 当前不足与下一版本计划 | [ROADMAP.md](ROADMAP.md) + GitHub Milestone / Issues | 发现问题、开始迭代、完成问题时 |
| 已完成的用户可见变化 | [CHANGELOG.md](CHANGELOG.md) | 每次提交功能或修复时写入 `[未发布]`；发布时改为正式版本 |
| 版本号 | [package.json](package.json) 的 `version` | 正式发布时递增 |
| 可下载的版本快照与说明 | Git 标签 `vX.Y.Z` + GitHub Releases | 正式发布时创建 |

## 版本号规则

采用语义化版本 `主版本.次版本.修订号`：

- 修订号（`1.0.0 → 1.0.1`）：修复 bug、小改动、不改变玩法。
- 次版本（`1.0.0 → 1.1.0`）：向后兼容的新功能或体验升级。
- 主版本（`1.0.0 → 2.0.0`）：玩法规则、数据格式或架构的大改。

当前 `v1.1.0` 是一个次版本：处理 [ROADMAP.md](ROADMAP.md) 中记录的 5 项体验问题，在全部完成并验证后发布。

## 日常工作流

1. 问题先记录：新发现的问题写入 GitHub Issues，并放入对应 Milestone；如果是未发布的已知不足，同时写入 [ROADMAP.md](ROADMAP.md)。不要直接把还没完成的事项写进已发布版本的更新日志。
2. 从 `main` 创建分支，例如 `feat/v1.1.0-ui-upgrade` 或 `fix/flicker`。
3. 提交使用约定式提交前缀：`feat:`（功能）、`fix:`（修复）、`docs:`（文档）、`style:`（样式）、`refactor:`（重构）、`test:`（测试）、`chore:`（维护）。涉及 Issue 时在提交信息中写 `Fixes #1`、`Closes #4`。
4. 每完成一项用户可见变化，就在 [CHANGELOG.md](CHANGELOG.md) 的 `[未发布]` 中按「新增 / 变更 / 修复 / 移除」记录，并标注 Issue 编号。
5. 完成问题后同步勾选 [ROADMAP.md](ROADMAP.md)、更新 GitHub Issue/Milestone 状态。

## 发布检查清单

以 `v1.1.0` 为例：

1. 确认 `main` 工作区干净，所有目标 Issue 已完成，`npm test` 全部通过。
2. 把 [CHANGELOG.md](CHANGELOG.md) 的 `[未发布]` 条目移到 `## [1.1.0] - YYYY-MM-DD` 下，并在顶部新增空的 `## [未发布]`。
3. 更新 [package.json](package.json) 的 `version` 为 `1.1.0`。
4. 更新 [ROADMAP.md](ROADMAP.md) 的状态和已完成版本，提交：
   ```text
   chore: release v1.1.0
   ```
5. 创建并推送附注标签：
   ```powershell
   git tag -a v1.1.0 -m "release: v1.1.0"
   git push origin main --follow-tags
   ```
6. 在 GitHub 仓库的 **Releases → Draft a new release** 选择 `v1.1.0` 标签，标题填版本名，正文复制 `CHANGELOG.md` 中 `1.1.0` 的条目；如果是当前最新稳定版，勾选 **Set as the latest release**，然后发布。
7. 在 GitHub 关闭对应 Milestone 和 Issues（如果提交里的 `Fixes #N` 还没有自动关闭），并验证 Release 页面能访问、标签与提交对应。

## 发布后验证

- GitHub Releases 显示 `v1.1.0`，标签存在且指向发布提交。
- `package.json`、`CHANGELOG.md`、Git 标签和 GitHub Release 的版本号一致。
- 对应 Milestone 中的 Issues 全部关闭，`ROADMAP.md` 不再列出已完成事项。
- 新的 `[未发布]` 为空，等待下一次迭代继续记录。
