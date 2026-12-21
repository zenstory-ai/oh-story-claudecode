# Agent Note: Source-bound release contract

Status: implemented

## Problem

仓库缺少把稳定版本、精确 main 提交、CI 结果、GitHub Release 字节与 ClawHub 交接绑定起来的统一发布契约。历史 Release 可以人工创建，但无法在写权限前证明来源和产物身份；由 `GITHUB_TOKEN` 创建的 Release 也不会自动触发现有 `release.published` 流程。

## Decision

仓库采用组织级、标准库实现的 source-release 控制器，并由本仓库用固定完整提交 SHA 调用。PR 只运行只读契约检查；main 手动运行只打包和验证；只有稳定 `vX.Y.Z` tag push 可进入追加式 GitHub Release 发布。源 Release 成功后，以 tag 与 40 位提交 SHA 显式派发既有 ClawHub 工作流，并只记录 `CLAWHUB_QUEUED`。

自 v0.14.0 起，源码策略与 ClawHub 清单均使用 `zenstory-ai/oh-story`。三个调用工作流固定到同一份组织配置，组织目录中 12 个发布包仍按原发布者、包名和路径登记。旧标签保留原始清单和附件。

## Alternatives considered

- 继续人工创建 GitHub Release：改动最少，也保留维护者完全控制；但无法稳定证明精确 CI、版本元数据与公开字节一致，也会继续漏掉 ClawHub 的自动交接。
- 在每个仓库复制完整发布脚本：仓库自治最强；但四个同类 skill 仓库会重复维护 CI 查询、归档、安全链接与不可覆盖语义，修复容易漂移。

## Consequences

发布流程增加一个受评审的组织控制 SHA 和仓库内策略文件。版本不因此提升，skill 正文、ClawHub 单 skill 版本、发布者与扫描门禁不改变。正式 tag 仍是单独发布操作；异步 ClawHub 派发成功不等于已经公开或扫描通过。

## Verification

发布策略由共享控制器对已提交版本、dated changelog、必需文件和可复现归档做离线检查；仓库原有守卫、测试与 workflow `actionlint` 保持为合入证据。正式发布仍须在替换完整控制 SHA 后通过受保护分支 CI，发版后核对标签提交、公开附件字节与 ClawHub 结果。
