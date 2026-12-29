# 版本维护与发布流程

本项目由维护者统一维护版本号、更新日志和 GitHub Release。当前已发布 **v1.1.0**（2026-12-29）。记录位置：

| 用途 | 位置 | 维护时机 |
| --- | --- | --- |
| 当前不足与下一版本计划 | [ROADMAP.md](ROADMAP.md) + GitHub Milestone / Issues | 发现问题、开始迭代、完成问题时 |
| 已完成的用户可见变化 | [CHANGELOG.md](CHANGELOG.md) | 每次提交功能或修复时写入 `[未发布]`；发布时改为正式版本 |
| 版本号 | [package.json](package.json) 的 `version` | 正式发布时递增 |
| 可下载的版本快照与说明 | Git 标签 `vX.Y.Z` + GitHub Releases | 正式发布时创建 |

> 编号说明：仓库版本号沿用 `v1.x` 发布线；产品内核版本（例如本次整合的「落日骰馆 4.0」）可能领先于仓库发布号。发布标签以仓库版本号为准，并在 Release 说明中写明对应内核版本。

## 版本号规则

采用语义化版本 `主版本.次版本.修订号`：

- 修订号（`1.1.0 → 1.1.1`）：修复 bug、小改动、不改变玩法。
- 次版本（`1.1.0 → 1.2.0`）：向后兼容的新功能或体验升级。
- 主版本（`1.x → 2.0.0`）：玩法规则、数据格式或架构的大改。

## 日常工作流

1. 问题先记录：新发现的问题写入 GitHub Issues，并放入对应 Milestone；如果是未发布的已知不足，同时写入 [ROADMAP.md](ROADMAP.md)。不要直接把还没完成的事项写进已发布版本的更新日志。
2. 从 `main` 创建分支，例如 `feat/v1.2.0-...` 或 `fix/...`。
3. 提交使用约定式提交前缀：`feat:`、`fix:`、`docs:`、`style:`、`refactor:`、`test:`、`chore:`。涉及 Issue 时在提交信息中写 `Fixes #N`、`Closes #N`。
4. 每完成一项用户可见变化，就在 [CHANGELOG.md](CHANGELOG.md) 的 `[未发布]` 中按「新增 / 变更 / 修复 / 移除」记录（涉及 Issue 时标注编号）。
5. 完成问题后同步勾选 [ROADMAP.md](ROADMAP.md)、更新 GitHub Issue/Milestone 状态。
6. 涉及渲染、物理或 `tools/standalone.mjs` / `tools/lan.py` 的改动：先执行 `node tools/standalone.mjs` 再执行 `node --test test/*.test.js`。涉及物理时再抽样运行 `node stress.mjs 1400`。

## 发布检查清单（以 `v1.1.0` 为范例，下一次替换为实际版本号）

1. 确认 `main` 工作区干净，所有目标 Issue 已完成或明确延期，完整测试全部通过。
2. 把 [CHANGELOG.md](CHANGELOG.md) 的 `[未发布]` 条目移到 `## [X.Y.Z] - YYYY-MM-DD` 下，并在顶部保留空的 `## [未发布]`。
3. 更新 [package.json](package.json) 的 `version` 为 `X.Y.Z`。
4. 更新 [ROADMAP.md](ROADMAP.md) 的状态、已发布版本和 [README.md](README.md) 的当前版本说明。
5. 提交发布改动，例如 `chore: release vX.Y.Z`。
6. 创建并推送附注标签（将 `vX.Y.Z` 换成实际版本）：
   ```powershell
   git tag -a vX.Y.Z -m "release: vX.Y.Z"
   git push origin main --follow-tags
   ```
7. 在 GitHub 仓库的 **Releases → Draft a new release** 选择 `vX.Y.Z` 标签，标题填版本名，正文整理自 `CHANGELOG.md` 对应版本条目；如果是当前最新稳定版，勾选 **Set as the latest release**，然后发布。需要时可在本地 `node tools/standalone.mjs` 后将生成的 `play.html` 等作为 Release 附件，但不要提交这些生成物。
8. 在 GitHub 关闭对应 Milestone 和 Issues（如果提交里的 `Fixes #N` 还没有自动关闭），并验证 Release 页面能访问、标签与提交对应。

## 本仓库发布记录

- `v1.0.0`（2026-12-28）：初始版本。标签、Release 和 CHANGELOG 一致；v1.0.0 发布时工作区无需包含生成物。
- `v1.1.0`（2026-12-29）：整合「落日骰馆 4.0」内核，完成 #1–#5。发布提交包含文档更新、CSPRNG 默认随机源与 Python LAN 测试兼容修复。

## 发布后验证

- GitHub Releases 显示最新版本，标签存在且指向发布提交。
- `package.json`、`CHANGELOG.md`、Git 标签和 GitHub Release 的版本号一致；Release 说明注明对应内核版本（如 4.0 内核 / 仓库 v1.1.0）。
- 对应 Milestone 中的 Issues 全部关闭，`ROADMAP.md` 不再列出已完成事项为待办。
- 新的 `[未发布]` 为空，等待下一次迭代继续记录。
