import * as vscode from 'vscode';

export class SshActionsProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
  getChildren(): vscode.TreeItem[] {
    const actions = [
      { label: '在 SSH 服务器创建项目', command: 'projectWorkbench.createRemoteProjectFromPanel', icon: 'new-folder', description: '选择服务器并直接创建' },
      { label: '添加 SSH 服务器', command: 'projectWorkbench.addSshServer', icon: 'add', description: '设置地址、用户和端口' },
      { label: '连接 SSH 服务器', command: 'projectWorkbench.connectSshServer', icon: 'remote', description: '选择已保存的服务器' },
      { label: '编辑 SSH 配置', command: 'projectWorkbench.editSshConfig', icon: 'settings-gear', description: '修改端口、密钥和跳板机' },
      { label: '管理 Remote - SSH 扩展', command: 'projectWorkbench.manageSshExtension', icon: 'extensions', description: '安装或启用微软扩展' },
    ];
    return actions.map((action) => {
      const item = new vscode.TreeItem(action.label, vscode.TreeItemCollapsibleState.None);
      item.iconPath = new vscode.ThemeIcon(action.icon);
      item.description = action.description;
      item.command = { command: action.command, title: action.label };
      return item;
    });
  }

  getTreeItem(item: vscode.TreeItem): vscode.TreeItem {
    return item;
  }
}

export async function ensureRemoteSshCommand(command: string): Promise<void> {
  if (vscode.env.remoteName) {
    throw new Error('请在本机 VS Code 窗口配置或连接 SSH 服务器。');
  }
  let available = await vscode.commands.getCommands(true);
  if (!available.includes(command)) {
    const remoteSsh = vscode.extensions.getExtension('ms-vscode-remote.remote-ssh');
    if (!remoteSsh) {
      throw new Error('请通过 SSH 服务器面板中的“管理 Remote - SSH 扩展”安装或启用微软 Remote - SSH 扩展。');
    }
    await remoteSsh.activate();
    available = await vscode.commands.getCommands(true);
    if (!available.includes(command)) {
      throw new Error('当前 Remote - SSH 扩展无法提供此操作，请更新或重新启用扩展后重试。');
    }
  }
}

export async function runRemoteSshCommand(command: string): Promise<void> {
  await ensureRemoteSshCommand(command);
  await vscode.commands.executeCommand(command);
}
