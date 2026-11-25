import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { createProjectManagement } from '../../src/projectManagement.ts';
import { ProjectTargetStore } from '../../src/projectTargets.ts';
import type { HostNode } from '../../src/projectCatalogTree.ts';

export async function testCatalogPublication(): Promise<void> {
  const values = new Map<string, unknown>();
  let hold = false;
  let release!: () => void;
  let blocked!: () => void;
  const writing = new Promise<void>((resolve) => { blocked = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const state = { get<T>(key: string) { return values.get(key) as T | undefined; }, keys() { return [...values.keys()]; }, async update(key: string, value: unknown) {
    if (hold && key.startsWith('projectCache.')) { blocked(); await gate; }
    values.set(key, value);
  } };
  const store = new ProjectTargetStore(state);
  const target = { kind: 'ssh' as const, host: 'publication-fixture', root: '/projects' };
  await store.setRoot(target.host, target.root);
  await store.saveCache(target, [{ name: 'old', path: '/projects/old' }]);
  const subscriptions: vscode.Disposable[] = [];
  const context = { globalState: state, subscriptions } as unknown as vscode.ExtensionContext;
  const register = vscode.commands.registerCommand;
  vscode.commands.registerCommand = () => new vscode.Disposable(() => {});
  let management: ReturnType<typeof createProjectManagement>;
  try { management = createProjectManagement(context, () => '/local'); }
  finally { vscode.commands.registerCommand = register; }
  try {
    const host = (await management.provider.getChildren() as HostNode[]).find((node) => node.host === target.host)!;
    await management.provider.getChildren(host);
    subscriptions.push(management.provider.onDidChangeTreeData(() => { void management.provider.getChildren(host); }));
    hold = true;
    const pending = management.onCreated({ host: target.host, name: 'new', path: '/projects/new' }, target.root);
    await writing;
    release();
    await pending;
    const rows = await management.provider.getChildren(host);
    assert.ok(rows.some((node) => management.provider.getTreeItem(node).label === 'new'), 'Creation must publish the newly saved cache even if a tree reload happened during persistence');
    console.log('PASS creation publishes the new project after persistence despite interleaved tree reloads');
  } finally { release(); subscriptions.forEach((value) => value.dispose()); }
}
