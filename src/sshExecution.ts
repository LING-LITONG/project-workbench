import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as vscode from 'vscode';
import { resolveSshExecutable } from './sshExecutable.ts';
import { validateSshHost } from './remoteProjects.ts';
import { sshReadError } from './sshErrors.ts';

export interface SshTransport { executable: string; configFile?: string; timeoutMs?: number; }

export async function executeSshCommand(host: string, command: string, transport: SshTransport, signal?: AbortSignal): Promise<Buffer> {
  const invalid = validateSshHost(host);
  if (invalid) { throw new Error(invalid); }
  if (signal?.aborted) { throw new Error('SSH 项目读取已取消。'); }
  const executable = await resolveSshExecutable(transport.executable);
  const root = await mkdtemp(join(tmpdir(), 'workbench-ssh-'));
  try {
    const output = join(root, 'output');
    const request = join(root, 'request.json');
    const errors = join(root, 'errors');
    const timeoutMs = transport.timeoutMs ?? 60_000;
    const args = transport.configFile ? ['-F', transport.configFile] : [];
    args.push('-T', '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3', '--', host, command);
    await writeFile(request, JSON.stringify({ executable, args, output, errors, timeoutMs }), { mode: 0o600, flag: 'wx' });
    const extension = vscode.extensions.getExtension('personal-workbench.project-workbench');
    if (!extension) { throw new Error('无法定位项目工作台扩展。'); }
    const runner = join(extension.extensionPath, 'dist', 'sshTaskRunner.cjs');
    const operation = randomUUID();
    const taskExecutable = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe') : '/bin/sh';
    const quoted = (value: string): vscode.ShellQuotedString => ({ value, quoting: vscode.ShellQuoting.Strong });
    const task = new vscode.Task({ type: 'projectWorkbenchSsh', operation }, vscode.TaskScope.Global,
      `项目列表 · ${host}`, '项目工作台', new vscode.ShellExecution(quoted(process.execPath), [quoted(runner), quoted(request)], {
        executable: taskExecutable, shellArgs: process.platform === 'win32' ? ['/d', '/s', '/c'] : ['-c'],
        env: { ELECTRON_RUN_AS_NODE: '1' }, cwd: dirname(request),
      }), []);
    task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, focus: false, echo: false, panel: vscode.TaskPanelKind.Dedicated, showReuseMessage: false };
    await new Promise<void>((resolve, reject) => {
      let execution: vscode.TaskExecution | undefined;
      let completed = false;
      let processEnded = false;
      const subscriptions: vscode.Disposable[] = [];
      const finish = (error?: Error, terminate = false) => {
        if (completed) { return; }
        completed = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        subscriptions.forEach((value) => value.dispose());
        if (terminate) { execution?.terminate(); }
        if (error) { reject(error); } else { resolve(); }
      };
      const cancel = () => finish(new Error('SSH 项目读取已取消。'), true);
      const timer = setTimeout(() => finish(new Error('SSH 项目读取超时，请检查连接并重试。'), true), timeoutMs + 2000);
      subscriptions.push(vscode.tasks.onDidEndTaskProcess((event) => {
        if (event.execution.task.definition.operation !== operation) { return; }
        processEnded = true;
        if (event.exitCode === 0) { finish(); }
        else { void readFile(errors, 'utf8').then((text) => finish(sshReadError(event.exitCode, text)), () => finish(sshReadError(event.exitCode, ''))); }
      }));
      subscriptions.push(vscode.tasks.onDidEndTask((event) => {
        if (event.execution.task.definition.operation === operation && !processEnded) { finish(new Error('SSH 项目读取已取消或任务未能启动，请查看任务终端。')); }
      }));
      signal?.addEventListener('abort', cancel, { once: true });
      if (signal?.aborted) { cancel(); return; }
      void vscode.tasks.executeTask(task).then((value) => {
        execution = value;
        if (completed) { value.terminate(); }
      }, (error) => finish(error instanceof Error ? error : new Error(String(error))));
    });
    return await readFile(output);
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  }
}
