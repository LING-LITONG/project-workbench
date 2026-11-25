# 开发与测试说明

项目使用 TypeScript 开发 VS Code 桌面扩展，生产入口由 esbuild 打包为 `dist/extension.cjs`。

## 开发与测试

开发工具需要 Node.js 22.18 或更新版本。

```sh
npm ci
npm test
npm run check
npm run test:vscode
npm run package
```

`npm test` 使用真实临时目录和 Git 验证创建、重名保护、并发、路径处理、故障报告和磁盘发现。`npm run check` 执行 TypeScript 检查。`npm run test:vscode` 启动独立的 VS Code Extension Development Host，验证命令、配置和项目列表，其用户设置与扩展目录均为临时目录。

远程脚本测试在 Linux 使用 `/bin/sh`，Windows 默认使用 Git for Windows 的 `C:/Program Files/Git/bin/sh.exe`，可通过 `PROJECT_WORKBENCH_TEST_SHELL` 指定其他测试 shell。宿主检查会启动仅监听 `127.0.0.1` 的受控 SSH 服务，允许执行精确匹配的测试创建命令，通过真实 OpenSSH 和 VS Code 任务验证服务器端文件。该夹具使用临时主机密钥与固定测试认证，供自动化测试使用。

默认测试启动器下载 VS Code。可用 `VSCODE_EXECUTABLE_PATH` 指定已有的 VS Code 主程序，例如 PowerShell 中执行以下命令。

```powershell
$env:VSCODE_EXECUTABLE_PATH = 'D:/Apps/Microsoft VS Code/Code.exe'
npm run test:vscode
```

打包输出 `project-workbench-0.2.0.vsix`，可在本机或远程 VS Code 中安装。发布者标识 `personal-workbench` 用于本地安装包。

VSIX 使用 `--readme-path doc/usage.md` 将使用说明作为扩展详情页，仓库根 README 保留文档导航。这样在尚未配置远程仓库地址时也可打包，不会把内部文档链接放入安装包。检查清单可运行 `vsce ls --readme-path doc/usage.md`。

项目管理核心测试包括 `test/remoteProjectCatalog.test.ts`、`test/projectTargets.test.ts` 和 `test/sshErrors.test.ts`。宿主检查新增分组、缓存和竞态测试，并通过受控 SSH 服务验证实际读取、固定测试密码认证、取消、超时及打开命令路由。打开新窗口的调用被测试替身接管，真实 Remote - SSH 窗口切换仍需实机验收。

SSH 读取由 `dist/sshTaskRunner.cjs` 包装本机 OpenSSH，使用 VS Code 自带运行时，无需额外安装 Node.js。Windows 使用控制台 shell 并由 VS Code 转义包装脚本路径，以保留 OpenSSH 的终端认证。标准输出采用带首尾标识的 NUL 分隔帧，兼容帧外欢迎文字；标准错误同时显示在终端，并临时保留最多 64 KiB 用于错误分类。临时文件在结束后删除；单次读取上限 60 秒、4 MiB，可取消。

新增脚本接口：`projectWorkbench.listRemoteProjects({ host, root })` 返回远程 `Project[]`；`projectWorkbench.setSshProjectRoot({ host, root })` 配置服务器目录；`projectWorkbench.openRemoteProject({ name, path, target: { kind: 'ssh', host, root } })` 校验目录后打开。命令失败沿用现有错误通知并返回 `undefined`。本机扩展 API 新增 `getProjectTargets()` 和 `getCachedProjects(host)`，后者只返回已保存的列表或 `undefined`，不隐式连接服务器。

其他扩展可调用 `projectWorkbench.createProject`，参数为 `{ name, description?, open? }`。`open` 默认为 `true`，设置 `false` 时仅创建并返回 `{ name, path }`，便于脚本调用。交互式命令会询问名称和描述。扩展激活后还提供 `getProjects()` 读取当前配置根目录中的项目。

脚本调用可使用 `projectWorkbench.createRemoteProject`，参数为 `{ host, root, name, description?, open? }`。`open: false` 时创建后返回 `{ host, name, path }`，便于后续操作。默认打开远程窗口的流程会先检查本机 Remote - SSH 是否可用。创建成功后打开窗口失败时，提示中会保留已创建的服务器路径。

## 文档修改检查

仅修改文档时，检查本地链接、移动路径、状态表述和 `git diff --check`。需要修改打包忽略规则时，检查 VSIX 文件清单。功能代码没有变化时无需重复启动完整宿主测试。

## 历史验证记录

以下保留整理前 README 中截至 0.1.4 的验证记录，属于历史证据。后续测试结果统一追加到 [工作日志](WORK_LOG.md)，当前排期与待验收事项见 [总计划](plan.md)。

0.1.4 的核心测试 29 项通过，1 项 POSIX 执行权限检查在 Windows 跳过，TypeScript 检查通过。最终 VSIX 已隔离安装并通过 11 组宿主检查，覆盖失效 SSH 路径在任务启动前被拒绝、取消修复时无设置变更和服务端写入、确认修复后设置持久化及真实 OpenSSH 创建。新增 Windows 系统客户端发现和省略 `.exe` 后缀的兼容检查。真实服务器 `bero` 的登录与远程窗口打开仍待实机验收。

0.1.3 的 22 项核心测试和 9 组宿主检查已通过。新增检查覆盖配置别名与 Include、远程脚本的参数与文本、同名保护、链接路径和末尾斜线、Git 环境变量、SSH 目标编码，以及任务变量语法的字面量保留。受控 SSH 服务的成功用例经过公开远程创建命令，实际运行本机 OpenSSH，检查服务器端 Git、README、配置读取和返回路径；重复创建返回失败且原文件保留。

受控服务使用本机 POSIX shell 和固定测试认证。真实 Linux 主机的密码或密钥口令交互，以及 Remote - SSH 打开新窗口后的编辑、重连和容器开发仍待实机验收。

Windows 的 14 个项目逻辑测试、TypeScript 检查和真实 VS Code 1.144.0 扩展宿主测试已通过。面板测试覆盖命令路由、项目名称与路径、点击条目的打开动作、切换根目录后的列表和读取错误提示。面板加号使用独立的交互式命令，避免将当前选中的项目误当作创建参数。

0.1.2 新增 3 组 SSH 宿主检查，覆盖面板入口、依赖缺失和官方命令转发。转发检查使用受控的依赖命令替身，检查目标命令和零参数调用。另已在隔离宿主中验证官方 Remote - SSH 0.128.0 的真实激活和三个集成命令的注册，真实服务器登录与连接后的远程项目操作仍待实机验收。

0.1.0 版本已通过界面自动化完成名称与描述输入、创建后打开新窗口、从快速选择器再次打开项目的检查。0.1.1 版本面板按钮的完整界面点击验收尚未完成。

容器内终端、任务、调试、重建后的数据保留以及 Remote - SSH 实机验收仍待执行，需要 Docker 和可用的 SSH 测试主机。
