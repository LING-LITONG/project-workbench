import * as vscode from 'vscode';
import type { Project } from './projects.ts';

export class ProjectTreeProvider implements vscode.TreeDataProvider<Project | vscode.TreeItem>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly loadProjects: () => Promise<Project[]>) {}

  refresh(): void {
    this.changed.fire();
  }

  async getChildren(): Promise<(Project | vscode.TreeItem)[]> {
    try {
      const projects = await this.loadProjects();
      if (projects.length > 0) {
        return projects;
      }
      const empty = new vscode.TreeItem('暂无项目');
      empty.description = '点击上方 + 创建项目';
      empty.iconPath = new vscode.ThemeIcon('folder');
      return [empty];
    } catch (error) {
      const failure = new vscode.TreeItem('无法读取项目');
      failure.tooltip = error instanceof Error ? error.message : String(error);
      failure.iconPath = new vscode.ThemeIcon('warning');
      return [failure];
    }
  }

  getTreeItem(element: Project | vscode.TreeItem): vscode.TreeItem {
    if (element instanceof vscode.TreeItem) {
      return element;
    }
    const item = new vscode.TreeItem(element.name, vscode.TreeItemCollapsibleState.None);
    item.id = element.path;
    item.description = element.path;
    item.tooltip = element.path;
    item.iconPath = new vscode.ThemeIcon('folder');
    item.contextValue = 'workbenchProject';
    item.command = { command: 'projectWorkbench.openProject', title: '打开项目', arguments: [element] };
    return item;
  }

  dispose(): void {
    this.changed.dispose();
  }
}
