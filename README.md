# 项目工作台

在 VS Code 中创建和打开个人开发项目，支持本机和 Remote - SSH 主机。

已完成工作、测试范围和待验收事项记录在 `doc/WORK_LOG.md`，后续实施安排记录在 `doc/plan.md`，原始需求记录在 `doc/design.md`。

## 安装

在 VS Code 的扩展视图菜单中选择「从 VSIX 安装」，选择 `project-workbench-0.1.4.vsix`。

创建项目的主机需要安装 Git。进入隔离环境还需要本机 VS Code 安装 Dev Containers 扩展，以及项目所在主机能运行 Docker。本机 Windows 可使用 Docker Desktop 的 Linux 容器。服务器通过 Remote - SSH 连接，在远程窗口安装本扩展。

## 使用

1. 点击 VS Code 左侧活动栏中的「项目工作台」图标，打开项目面板。面板顶部显示当前主机和项目根目录。
2. 点击面板顶部的文件夹按钮选择项目根目录。留空时使用当前用户目录下的 `DevProjects`。也可以在设置 `projectWorkbench.projectsRoot` 中填写绝对路径或 `~/` 开头的路径，SSH 主机可在远程设置里单独配置。
3. 点击面板顶部的加号。在本机窗口选择「在本机创建项目」或「在 SSH 服务器创建项目」。填写名称和可留空的描述后，插件创建目录、初始化 Git、生成 Dev Container 配置，并在新窗口打开项目。描述保存在 `README.md`。本机创建完成后项目列表自动更新。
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

## 配置和连接 SSH 服务器

在本机 VS Code 的「项目工作台」侧栏打开「SSH 服务器」区域。

1. 点击「管理 Remote - SSH 扩展」，安装或启用微软 Remote - SSH 扩展。
2. 点击「添加 SSH 服务器」，在官方向导中输入连接命令，按提示选择保存配置的文件。例如以下命令指定用户名、地址和端口。

   ```sh
   ssh -p 2222 developer@server.example
   ```

3. 点击「编辑 SSH 配置」，可以调整别名、主机地址、用户名、端口、密钥路径和跳板机等设置。例如一个使用密钥的配置如下。

   ```sshconfig
   Host dev-server
       HostName server.example
       User developer
       Port 2222
       IdentityFile ~/.ssh/id_ed25519
   ```

4. 点击「连接 SSH 服务器」，在 Remote - SSH 的主机列表中选择服务器。认证、主机确认和连接进度沿用官方流程，连接后进入远程 VS Code 窗口。
5. 在远程窗口安装本扩展，设置该服务器的项目根目录，即可创建和打开服务器上的项目。切换其他服务器时回到本机窗口的 SSH 区域。

SSH 操作入口复用官方 Remote - SSH 命令，连接信息保存为标准 SSH 配置。此区域显示在本机窗口，OpenSSH 客户端由 Remote - SSH 使用。

## 从本机直接创建服务器项目

1. 在本机侧栏的「SSH 服务器」区域点击「在 SSH 服务器创建项目」，或通过加号选择远程创建。
2. 从 SSH 配置中选择服务器。列表读取 `Host` 别名和 `Include` 文件，也可输入其他别名或 `user@hostname`。
3. 填写服务器项目根目录，例如 `/home/dev/DevProjects`。使用 Linux 绝对路径，该账号需有目录写入权限。每台服务器成功使用过的根目录会被记住。
4. 填写项目名称和可留空的描述。插件在任务终端启动本机 OpenSSH，用户名、端口、密钥、跳板机和主机校验沿用 SSH 配置。密码、密钥口令和首次主机确认在任务终端中交互完成。
5. 创建成功后，通过 Remote - SSH 在新窗口打开对应服务器项目目录。

远程创建面向具备 POSIX `sh` 和 Git 的 Linux 服务器，使用本机 OpenSSH。可通过 `remote.SSH.path` 和 `remote.SSH.configFile` 指定客户端与配置文件。目录、Git、README 和开发容器配置在服务器上创建。同名目录会阻止创建，失败后保留现场并在任务终端显示原因。

创建前会检查 SSH 客户端是否存在。未设置路径时从 PATH 查找，Windows 也会检查系统 OpenSSH 目录。配置指向已删除的客户端时，提示原路径及检测到的替代客户端。选择「使用检测到的 SSH 并更新设置」后，保存 `remote.SSH.path` 并继续创建，后续 Remote - SSH 窗口也使用修复后的设置。取消提示不会启动 SSH 任务或创建远程目录，也可选择打开路径设置自行修改。

脚本调用可使用 `projectWorkbench.createRemoteProject`，参数为 `{ host, root, name, description?, open? }`。`open: false` 时创建后返回 `{ host, name, path }`，便于后续操作。默认打开远程窗口的流程会先检查本机 Remote - SSH 是否可用。创建成功后打开窗口失败时，提示中会保留已创建的服务器路径。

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

远程脚本测试在 Linux 使用 `/bin/sh`，Windows 默认使用 Git for Windows 的 `C:/Program Files/Git/bin/sh.exe`，可通过 `PROJECT_WORKBENCH_TEST_SHELL` 指定其他测试 shell。宿主检查会启动仅监听 `127.0.0.1` 的受控 SSH 服务，允许执行精确匹配的测试创建命令，通过真实 OpenSSH 和 VS Code 任务验证服务器端文件。该夹具使用临时主机密钥与固定测试认证，供自动化测试使用。

默认测试启动器下载 VS Code。可用 `VSCODE_EXECUTABLE_PATH` 指定已有的 VS Code 主程序，例如 PowerShell 中执行以下命令。

```powershell
$env:VSCODE_EXECUTABLE_PATH = 'D:/Apps/Microsoft VS Code/Code.exe'
npm run test:vscode
```

打包输出 `project-workbench-0.1.4.vsix`，可在本机或远程 VS Code 中安装。发布者标识 `personal-workbench` 用于本地安装包。

其他扩展可调用 `projectWorkbench.createProject`，参数为 `{ name, description?, open? }`。`open` 默认为 `true`，设置 `false` 时仅创建并返回 `{ name, path }`，便于脚本调用。交互式命令会询问名称和描述。扩展激活后还提供 `getProjects()` 读取当前配置根目录中的项目。

## 验证状态

0.1.4 的核心测试 29 项通过，1 项 POSIX 执行权限检查在 Windows 跳过，TypeScript 检查通过。最终 VSIX 已隔离安装并通过 11 组宿主检查，覆盖失效 SSH 路径在任务启动前被拒绝、取消修复时无设置变更和服务端写入、确认修复后设置持久化及真实 OpenSSH 创建。新增 Windows 系统客户端发现和省略 `.exe` 后缀的兼容检查。真实服务器 `bero` 的登录与远程窗口打开仍待实机验收。

0.1.3 的 22 项核心测试和 9 组宿主检查已通过。新增检查覆盖配置别名与 Include、远程脚本的参数与文本、同名保护、链接路径和末尾斜线、Git 环境变量、SSH 目标编码，以及任务变量语法的字面量保留。受控 SSH 服务的成功用例经过公开远程创建命令，实际运行本机 OpenSSH，检查服务器端 Git、README、配置读取和返回路径；重复创建返回失败且原文件保留。

受控服务使用本机 POSIX shell 和固定测试认证。真实 Linux 主机的密码或密钥口令交互，以及 Remote - SSH 打开新窗口后的编辑、重连和容器开发仍待实机验收。

Windows 的 14 个项目逻辑测试、TypeScript 检查和真实 VS Code 1.144.0 扩展宿主测试已通过。面板测试覆盖命令路由、项目名称与路径、点击条目的打开动作、切换根目录后的列表和读取错误提示。面板加号使用独立的交互式命令，避免将当前选中的项目误当作创建参数。

0.1.2 新增 3 组 SSH 宿主检查，覆盖面板入口、依赖缺失和官方命令转发。转发检查使用受控的依赖命令替身，检查目标命令和零参数调用。另已在隔离宿主中验证官方 Remote - SSH 0.128.0 的真实激活和三个集成命令的注册，真实服务器登录与连接后的远程项目操作仍待实机验收。

0.1.0 版本已通过界面自动化完成名称与描述输入、创建后打开新窗口、从快速选择器再次打开项目的检查。0.1.1 版本面板按钮的完整界面点击验收尚未完成。

容器内终端、任务、调试、重建后的数据保留以及 Remote - SSH 实机验收仍待执行，需要 Docker 和可用的 SSH 测试主机。
