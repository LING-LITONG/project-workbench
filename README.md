# 项目工作台

在 VS Code 中创建和打开个人开发项目，支持本机和 Remote - SSH 主机。

已完成工作、测试范围和待验收事项记录在 `WORK_LOG.md`，后续实施安排记录在 `plan.md`。

## 安装

在 VS Code 的扩展视图菜单中选择「从 VSIX 安装」，选择 `project-workbench-0.1.1.vsix`。

创建项目的主机需要安装 Git。进入隔离环境还需要本机 VS Code 安装 Dev Containers 扩展，以及项目所在主机能运行 Docker。本机 Windows 可使用 Docker Desktop 的 Linux 容器。服务器通过 Remote - SSH 连接，在远程窗口安装本扩展。

## 使用

1. 点击 VS Code 左侧活动栏中的「项目工作台」图标，打开项目面板。面板顶部显示当前主机和项目根目录。
2. 点击面板顶部的文件夹按钮选择项目根目录。留空时使用当前用户目录下的 `DevProjects`。也可以在设置 `projectWorkbench.projectsRoot` 中填写绝对路径或 `~/` 开头的路径，SSH 主机可在远程设置里单独配置。
3. 点击面板顶部的加号，输入项目名称和可留空的描述。插件创建项目目录、初始化 Git、生成 Dev Container 配置，并在新窗口打开项目。描述保存在 `README.md`。原管理窗口的项目列表自动更新。
4. 在新窗口运行 `Dev Containers: Reopen in Container`，等待镜像下载和容器启动。编辑器终端、任务和调试器使用该项目的容器。
5. 回到管理窗口，在面板中点击项目即可重新打开。创建后或切换根目录时列表自动更新，外部新增或移动项目后可点击刷新按钮。

命令面板中仍可运行「项目工作台 创建项目」「项目工作台 打开项目」「项目工作台 选择项目根目录」和「项目工作台 刷新项目」。

项目名称支持中文和空格，遵守 Windows 与 Linux 通用目录命名限制，并避免 `.code-workspace` 后缀。项目根目录需使用实际目录路径，Windows 下包含盘符或 UNC 共享名。

项目采用普通 Git 目录结构。

```text
DevProjects/
  notes-app/
    .git/
    .devcontainer/
      devcontainer.json
    README.md
```

默认环境为 Ubuntu 24.04 的通用 Dev Container 镜像，以 `vscode` 用户开发。可修改项目的 `.devcontainer/devcontainer.json` 设置运行时、工具和依赖。镜像首次使用需要联网下载。

关闭容器开发窗口后，Dev Containers 停止对应的单个容器。代码、未提交的已保存修改和 Git 历史保存在主机项目目录，重建容器后继续可用。需要在重建后恢复的依赖应写入项目配置或依赖清单。

SSH 项目在服务器上创建和运行。管理项目时使用 SSH 主机窗口，进入容器后可以返回原管理窗口继续创建其他项目。

## 失败后处理

- 同名文件或目录已存在时，插件提示实际路径。选择另一个项目名，或打开已有目录检查内容。
- Git 初始化或配置写入失败时，提示失败步骤和项目路径，已经写入的文件保留。检查该目录、处理具体错误后，可手动补全 Git 和 Dev Container 配置。已有目录会阻止重复创建。
- Docker 未安装或未启动时，项目仍可创建和打开。修复 Docker 后，在项目窗口重新运行 `Dev Containers: Reopen in Container`。
- 「打开项目」列出根目录下包含普通 `.git` 目录和 `.devcontainer/devcontainer.json` 文件的直接子目录。目录链接会被忽略。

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

默认测试启动器下载 VS Code。可用 `VSCODE_EXECUTABLE_PATH` 指定已有的 VS Code 主程序，例如 PowerShell 中执行以下命令。

```powershell
$env:VSCODE_EXECUTABLE_PATH = 'D:/Apps/Microsoft VS Code/Code.exe'
npm run test:vscode
```

打包输出 `project-workbench-0.1.1.vsix`，可在本机或远程 VS Code 中安装。发布者标识 `personal-workbench` 用于本地安装包。

其他扩展可调用 `projectWorkbench.createProject`，参数为 `{ name, description?, open? }`。`open` 默认为 `true`，设置 `false` 时仅创建并返回 `{ name, path }`，便于脚本调用。交互式命令会询问名称和描述。扩展激活后还提供 `getProjects()` 读取当前配置根目录中的项目。

## 验证状态

Windows 的 14 个项目逻辑测试、TypeScript 检查和真实 VS Code 1.144.0 扩展宿主测试已通过。面板测试覆盖命令路由、项目名称与路径、点击条目的打开动作、切换根目录后的列表和读取错误提示。面板加号使用独立的交互式命令，避免将当前选中的项目误当作创建参数。

0.1.0 版本已通过界面自动化完成名称与描述输入、创建后打开新窗口、从快速选择器再次打开项目的检查。0.1.1 版本面板按钮的完整界面点击验收尚未完成。

容器内终端、任务、调试、重建后的数据保留以及 Remote - SSH 实机验收仍待执行，需要 Docker 和可用的 SSH 测试主机。
