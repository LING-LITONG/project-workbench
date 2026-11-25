# 本地与 SSH 项目查看、打开实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在本机项目面板中查看本地和指定 SSH 服务器的已有项目，刷新列表并点击进入开发。

**Architecture:** 延续原生 TreeView，在项目区域按主机组织目录。目录仍是项目的事实来源，通过本地文件系统或 OpenSSH 读取；仅缓存远程列表用于展示，缓存不代表服务器实时状态。复用现有 Remote - SSH 打开流程及客户端路径检测，不安装服务器常驻服务。

**Tech Stack:** TypeScript、VS Code TreeDataProvider / Task / Configuration API、本机 OpenSSH、服务器 POSIX sh。

**Spec:** 原始目标见 [原始需求](../design.md)；本次范围、方案和验收以本文为准。

**状态:** 待验收。2026-11-25 已完成 Task 1—4 的实现、独立代码审查与自动化回归，0.2.0 VSIX 已隔离安装验证；真实 Linux 主机、远程 IDE 窗口和完整界面流程仍待实机验收。最新数字与证据见 [工作日志](../WORK_LOG.md)。

**实施说明：** 本次保留开发前的文档修改，在功能分支开发，开发阶段未自动提交，现按用户明确要求提交代码、测试及相关文档。Windows 上两个 POSIX 权限检查跳过，不能作为 Linux 权限实机验收通过的证据。

## 做完后是什么样

打开本机 VS Code 的项目工作台，可以看到：

```text
项目工作台
├─ 本机
│  └─ notes-app
└─ bero
   └─ test
```

`bero` 的项目目录设置为 `/root/workspace` 后，插件读取里面符合项目结构的目录。点击 `test`，在新窗口打开 `bero:/root/workspace/test`。本地项目点击后打开本地目录。

项目以后仍可从这里进入，不必再次创建。已有目录也可被发现，列表不只来自创建历史。

## 开发顺序与每步交付

| 步骤 | 开发内容 | 完成时可以验证什么 |
| --- | --- | --- |
| 1. 读取服务器项目 | 先完成只读 SSH 列表，复用连接配置并验证认证和结果读取。 | 能读取指定目录中的已有项目，中文及空格路径正确，读取不创建或修改项目。 |
| 2. 记住每台主机的位置 | 整理主机、项目根目录和上次成功读取的列表，复用已保存的远程根目录。 | 本机和服务器设置互不覆盖，重启后仍能恢复入口。 |
| 3. 面板列出并打开 | 增加本机/服务器分组，项目条目和刷新操作，按主机路由打开命令。 | 从面板点击 `bero/test` 打开服务器目录，点击本地同名项目打开本地目录。 |
| 4. 接通创建与管理 | 创建成功后更新对应列表；处理删除、移动、断线及重启后的列表变化。 | 新建项目能立即找到，已有项目下次能继续进入，失效条目刷新后移除。 |
| 5. 打包验收 | 自动化回归、隔离安装 VSIX、真实 Linux 主机验收。 | 已有创建功能保持正常，列表、刷新和打开在安装包中完成闭环。 |

下面 Task 1—4 是以上步骤的工程任务；每项都先写失败测试，再实现并运行回归检查。

## 现状与缺口

| 场景 | 当前实现 | 缺口 |
| --- | --- | --- |
| 本地列表与打开 | `listProjects()` 扫描当前根目录；面板显示名称、路径并绑定打开命令，支持刷新。 | 只识别同时含普通 `.git` 目录和 `.devcontainer/devcontainer.json` 的直接子目录；普通文件夹和普通 Git 仓库不会出现。 |
| 已连接的 SSH 窗口 | 扩展在该主机执行同一套扫描和打开逻辑。 | 必须安装本扩展并配置该主机根目录；这条路径仍缺真实服务器验收。 |
| 本机查看 SSH 项目 | SSH 区域是固定操作入口，创建后能打开新窗口。 | 没有远程目录读取、项目条目或远程项目打开命令；创建成功不会把项目加入本机列表。 |
| 根目录与重启 | 本地用 `projectWorkbench.projectsRoot`；远程创建在本机记住 `sshProjectRoot.<host>`。 | 两份根目录信息尚未统一接入面板。远程窗口默认根目录也不保证等于本机创建时填写的目录。 |

原计划曾将跨主机汇总放到后续阶段。用户现在明确需要从本机查看和进入服务器项目，本次把这一项纳入下一版。

## 方案比较与推荐

| 方案 | 收益 | 代价 |
| --- | --- | --- |
| 记录创建历史，显示项目快捷入口 | 实现小，列出历史不需要连接服务器。 | 漏掉外部创建的项目，无法发现项目移动或删除，只完成部分管理需求。 |
| 按主机扫描项目根目录，并缓存最近成功结果 | 能发现已有项目，刷新可反映真实目录变化，与当前本地逻辑一致。 | 需要处理 SSH 认证、输出读取、超时及缓存状态。 |
| 在服务器安装项目管理服务 | 可持续提供目录、进程和容器状态。 | 需要部署、认证、升级和额外协议，当前范围用不到。 |

**推荐第二种。** 管理数据来自实际目录，保留缓存改善打开面板时的体验。首版每台主机管理一个根目录，沿用当前项目识别规则。普通仓库的手工加入、多根目录和标签等后续再增加。

## 这版用户能做什么

1. 本机窗口的项目区域按「本机」和 SSH 主机分组。SSH 主机来自现有 Host 配置，以及之前成功使用的手工输入目标。
2. 本机节点沿用现有项目根目录。服务器节点显示别名与根目录，首次使用先设置根目录，优先复用 `sshProjectRoot.<host>` 已记住的值。
3. 展开服务器时按需读取项目。启动面板不连接所有服务器，不后台轮询；已有缓存先显示为「上次读取结果」，有明确的刷新入口。
4. 点击项目，在对应主机的新窗口打开。相同名称在本机与服务器上互不混淆。
5. 创建成功后更新对应主机分组；关闭或重启 VS Code 后仍能找到该主机及根目录，并重新读取项目。
6. 远程 VS Code 窗口保留「当前 SSH 主机」项目列表，不把服务器自身当成本机管理电脑，也不从服务器继续连接其他主机。

第一版管理范围为查看、刷新、打开和配置根目录。删除、重命名、移动项目、Git 状态及容器启停另行设计。点击项目先进入代码目录，进入容器仍使用 Dev Containers 的现有流程。

## Global Constraints

- 保持当前 VS Code `^1.90.0` 和 Node.js 开发工具 `>=22.18.0` 的要求。
- 本机 Windows、远程 Linux POSIX sh；浏览项目无需服务器安装 Node.js、Docker 或本插件管理服务。
- 保持普通 `.git` 目录加 `.devcontainer/devcontainer.json` 的识别规则，跳过目录链接。列表只扫描根目录下一层。
- 读取不存在的目录不自动创建目录；权限或认证失败不能当作空列表。
- 保留 `projectWorkbench.createProject`、`openProject`、`createRemoteProject` 的既有参数，以及本地 `getProjects()` 返回格式。
- 复用 SSH 配置、主机密钥校验、跳板机和现有客户端路径预检。保留终端内认证能力，不把仅支持免密连接的方案当作完成。
- SSH 配置仍归官方扩展管理；新存储仅记录主机根目录和最后成功读取的列表，不保存密码和私钥。

## Review Focus

1. 本机与服务器有同名、甚至相同文本路径的项目：节点标识和打开目标必须包含主机信息。
2. 未配置根目录、目录不存在、权限不足、认证失败：分别显示状态，不能统一显示「暂无项目」。
3. 项目名含中文、空格、引号，登录输出含提示文字：协议不得按终端显示文本或 `ls` 的行拆分路径。
4. 切换根目录后旧请求才返回、重复刷新和取消：旧结果不能覆盖新列表；不能结束其他任务。
5. 离线和重启：缓存需标明不是实时结果；刷新失败不抹掉上次结果，也不能显示为已连接。

## 文件与接口

| 文件 | 职责 |
| --- | --- |
| 新增 `src/projectTargets.ts` | 主机标识、每主机根目录、旧设置读取和有版本的列表缓存。 |
| 新增 `src/remoteProjectCatalog.ts` | 只读扫描命令生成、输出解析、远程目录/项目存在性检查。 |
| 新增 `src/sshExecution.ts` | OpenSSH 执行和可捕获输出的任务包装；路径检测、取消、超时及清理。 |
| 新增 `src/sshErrors.ts`、`src/sshTaskRunner.ts` | 读取错误分类和保留认证控制台的输出包装。 |
| 新增 `src/projectCatalogTree.ts` | 主机分组、项目节点、加载/空/错误/缓存状态、节点级刷新；保留原单主机 `ProjectTreeProvider`。 |
| 新增 `src/projectManagement.ts` | 管理命令、创建完成发布、主机根目录和打开路由。 |
| 修改 `src/extension.ts`、`src/remoteCreation.ts`、`package.json` | 命令路由、按主机打开、配置根目录及创建后的列表更新。 |
| 修改 `scripts/build.mjs` | 如任务包装需要独立脚本，将其作为扩展资产打包。 |
| 新增/修改 `test/projectTargets.test.ts`、`test/remoteProjectCatalog.test.ts`、`test/sshErrors.test.ts`、`test/vscode/catalog.ts`、`test/vscode/catalogPublication.ts`、`test/vscode/integration.ts`、`test/vscode/remote.ts` | 核心逻辑、发布和并发竞态、真实 SSH 与宿主验证。 |

约定的新模型：`ProjectTarget = { kind: 'local'; root: string } | { kind: 'ssh'; host: string; root: string }`；`ManagedProject = { target: ProjectTarget; name: string; path: string }`。缓存及节点标识由完整目标与路径组成。尚未配置根目录的服务器节点不构造可扫描的 `ProjectTarget`。

## Task 1：只读 SSH 列表与认证闭环

**文件：** 创建 `src/remoteProjectCatalog.ts`、`src/sshExecution.ts`、`test/remoteProjectCatalog.test.ts`；在 `src/projectTargets.ts` 先定义上文 `ProjectTarget` 和 `ManagedProject` 类型，存储行为在 Task 2 实现。修改 `test/vscode/remote.ts` 和构建入口，注册新增测试。

**接口：** `buildRemoteListCommand(root: string): string`；`parseRemoteProjectList(output: Buffer, root: string): Project[]`；`listRemoteProjects(target: Extract<ProjectTarget, { kind: 'ssh' }>, transport: SshTransport, signal?: AbortSignal): Promise<Project[]>`。

- [x] 先写失败测试：根目录下两个有效项目被发现，无关目录和链接被跳过；含中文、空格、引号的名称精确保留；不存在/不可读根目录返回明确错误且未创建任何文件。
- [x] 先验证传输：在受控 SSH 服务与真实 VS Code 任务中完成一次带固定测试密码的认证，同时捕获机器可读输出。认证取消必须结束该次操作。此项通过后再接面板，不能依靠读取终端显示内容完成列表功能。
- [x] 运行新增用例，确认失败原因是功能尚未实现；保留现有真实创建用例作为兼容基线。
- [x] 实现只读 POSIX 扫描和带版本标识的 NUL 分隔输出，不解析 `ls`。本机解析为结构化条目，校验条目仍在指定根目录内，拒绝损坏协议和路径穿越。允许的项目结构与 `listProjects()` 对齐。
- [x] 为原生任务增加打包的执行包装，SSH 标准输出写入每次操作独占的本地临时文件，标准输入和错误保持终端交互；任务成功后读取结果，所有退出路径清理临时文件。设操作超时 60 秒、输出上限 4 MiB，支持仅取消本次任务。包装通过 VS Code 自带运行时执行，验证无需额外安装本机 Node.js。
- [x] 测试覆盖客户端失效、认证失败/取消、连接超时、非零退出、输出损坏、超限、目录链接和元字符。诊断文字不混入列表，已有创建功能及主机密钥检查不回退。
- [x] 运行 `npm test`、`npm run check`、`npm run test:vscode`，新增及原有检查通过。

## Task 2：主机、根目录及缓存

**文件：** 实现 `src/projectTargets.ts` 的设置与缓存，新增 `test/projectTargets.test.ts`。

**接口：** `getProjectTargets(context): Promise<ProjectTarget[]>`；`setSshProjectRoot(context, host: string, root: string): Promise<void>`；缓存条目 `{ version: 1, target, projects, fetchedAt }`。

- [x] 先写失败测试：读取已有 `sshProjectRoot.<host>`；本机与 SSH 同名项目不冲突；服务器之间根目录互不覆盖；未配置目录的主机不能触发扫描。
- [x] 实现目标管理，服务器别名沿用现有 SSH 配置读取器。对之前成功使用的手工目标保留入口，新的成功目标加入主机清单。
- [x] 缓存按完整目标分开保存，切换根目录后不显示旧根目录的项目。读取损坏或旧版本缓存时丢弃缓存并允许重读，不影响真实目录。
- [x] 测试重启后恢复主机/根目录、成功结果保存、失败保留旧结果及缓存版本处理。用存储替身重建服务实例验证重启逻辑。
- [x] 运行核心与类型检查，通过。

## Task 3：面板查看和直接打开

**文件：** 新增 `src/projectCatalogTree.ts`、`src/projectManagement.ts`，修改 `src/extension.ts`、`package.json`、`test/vscode/integration.ts`。

**接口：** 新命令 `projectWorkbench.refreshTarget`、`projectWorkbench.setSshProjectRoot`、`projectWorkbench.openRemoteProject`；既有本地命令继续可用。

- [x] 先写宿主失败测试：本机及两个服务器分组、项目正确归属、未配置目录的动作、缓存标识、加载中/空/失败状态，以及节点级刷新。
- [x] 新增 `ManagedProjectTreeProvider` 的主机与项目两层节点，保留 `ProjectTreeProvider` 处理当前远程窗口的单主机列表。SSH 设置/连接操作区域继续承担原有职责。
- [x] 实现按需读取与刷新；相同目标合并重复请求，用目标及请求序号阻止旧结果覆盖新根目录。一个服务器失败不影响本地或其他服务器。
- [x] 本地打开沿用既有校验；远程打开先只读确认目标目录仍存在，再复用 `remoteAuthorityForHost()` 和 `vscode.openFolder`。不存在则提示刷新，不创建目录。
- [x] 宿主测试覆盖路由参数、特殊 SSH 别名、同名不同主机、根目录切换后的延迟响应、失败重试、已移动项目；断言打开命令不会意外使用本地文件 URI。
- [x] 运行核心、类型和宿主检查，通过。

## Task 4：创建后可找回、打包与验收

- [x] 先写失败测试：公开远程创建命令成功后，主机根目录与项目缓存更新并发出对应树刷新事件；失败或取消不插入虚假项目。下一次真实扫描可纠正缓存。
- [x] 接通创建与管理的通知，不把读取列表作为远程创建成功的附加条件。读取失败时仍准确报告已创建的路径。
- [x] 更新 README、`doc/WORK_LOG.md` 和现有 `doc/plan.md` 的状态说明。明确第一版识别规则、缓存含义和每主机一个根目录。
- [x] 运行 `npm test`、`npm run check`、`npm run test:vscode`、`npm run package`；将 VSIX 安装到隔离目录并运行宿主检查。
- [ ] 用真实 Linux 测试主机验收：本机和服务器各有同名项目；本机面板发现既有服务器项目；点击进入正确目录；重启、外部新增、删除及断网后的状态正确。需要认证时验证真实交互，不把受控服务测试当作实机通过。
- [x] 记录自动化结果与未完成的实机项，代码审查和修复回归已完成。

## 用户验收结果

- 能在本机面板找到 `bero`，设置或复用 `/root/workspace`，看到符合项目结构的 `test`。
- 点击 `bero` 下的 `test`，打开 `bero:/root/workspace/test`；本地同名项目仍打开本地目录。
- 不必先新建项目，就能发现根目录下已有的有效项目；外部新增后刷新可见，外部移除后刷新消失。
- 关闭重开 VS Code 后仍可找到入口；离线时区分上次结果和当前读取失败。
- 未配置、目录不存在、读取失败和确实没有项目有不同提示。

## 后续候选

- [x] 按用户明确要求提交本次代码、测试和相关文档，提交编号见 Git 历史。

若用户希望管理普通 Git 仓库或任意代码目录，下一步增加「加入已有项目」，明确列为显式入口，再决定是否引入轻量项目清单。多根目录、最近打开、收藏、名称与描述编辑、删除和容器状态按实际使用反馈排期，不提前加入本版。
