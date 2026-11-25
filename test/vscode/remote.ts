import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, posix } from 'node:path';
import { Server, utils, type Connection } from 'ssh2';
import * as vscode from 'vscode';
import { buildRemoteCreateCommand, remoteAuthorityForHost } from '../../src/remoteProjects.ts';
import { executeRemoteCreation } from '../../src/remoteCreation.ts';
import { buildRemoteListCommand, parseRemoteProjectList } from '../../src/remoteProjectCatalog.ts';
import { executeSshCommand } from '../../src/sshExecution.ts';

export async function testRemoteCreation(runRoot: string): Promise<void> {
  const shell = process.env.PROJECT_WORKBENCH_TEST_SHELL ?? (process.platform === 'win32' ? 'C:/Program Files/Git/bin/sh.exe' : '/bin/sh');
  const fixtureRoot = join(runRoot, "ssh target's");
  await mkdir(fixtureRoot);
  const remoteRoot = process.platform === 'win32'
    ? execFileSync(shell, ['-c', 'cygpath -u "$1"', 'sh', fixtureRoot], { encoding: 'utf8' }).trim()
    : fixtureRoot;
  const request = { host: 'workbench-test', root: remoteRoot, name: '远程 notes & tools', description: 'A quote \' and " with $(touch injected)\nLiteral ${workspaceFolder} and ${env:PATH}' };
  const expectedCommand = buildRemoteCreateCommand(request);
  const listCommand = buildRemoteListCommand(remoteRoot);
  const missingListCommand = buildRemoteListCommand(remoteRoot + '/missing');
  const fileListCommand = buildRemoteListCommand(posix.join(remoteRoot, request.name, 'README.md'));
  const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' });
  const parsed = utils.parseKey(privateKey);
  assert.ok(!(parsed instanceof Error));
  const clients = new Set<Connection>();
  let executionCount = 0;
  let passwordRequired = false;
  let passwordAccepted = false;
  let providePassword = true;
  let catalogTerminal: vscode.Terminal | undefined;
  let beforeListCommand: (() => Promise<void>) | undefined;
  let authenticationAbort: AbortController | undefined;
  let nextListExit: number | undefined;
  let syntheticList: Buffer | undefined;
  const terminalListener = vscode.window.onDidOpenTerminal((terminal) => { catalogTerminal = terminal; });
  const server = new Server({ hostKeys: [privateKey] }, (client) => {
    clients.add(client);
    client.on('error', () => {});
    client.on('close', () => clients.delete(client));
    client.on('authentication', (context) => {
      if (passwordRequired && context.method === 'none' && authenticationAbort) { setTimeout(() => authenticationAbort?.abort(), 200); }
      if (context.username === 'workbench-fixture' && context.method === 'none' && !passwordRequired) { context.accept(); }
      else if (context.username === 'workbench-fixture' && context.method === 'password' && context.password === 'controlled-fixture-input') {
        passwordAccepted = true; context.accept();
      } else {
        context.reject(['password']);
        if (passwordRequired && providePassword && context.method === 'none') {
          setTimeout(() => {
            catalogTerminal?.sendText('controlled-fixture-input');
          }, 500);
        }
      }
    });
    client.on('ready', () => client.on('session', (accept) => {
      const session = accept();
      session.on('exec', async (acceptCommand, rejectCommand, info) => {
        if (!new Set([expectedCommand, listCommand, missingListCommand, fileListCommand, 'fixture-stall', 'fixture-overflow']).has(info.command)) { rejectCommand(); return; }
        executionCount += 1;
        const channel = acceptCommand();
        if (info.command === listCommand && nextListExit !== undefined) { const code = nextListExit; nextListExit = undefined; channel.stderr.write('fixture permission failure\n'); channel.exit(code); channel.end(); return; }
        if (info.command === listCommand && syntheticList) { channel.write(syntheticList); channel.exit(0); channel.end(); return; }
        if (info.command === listCommand) { channel.write('Welcome to the controlled SSH fixture\n'); }
        if (info.command === 'fixture-stall') { return; }
        if (info.command === 'fixture-overflow') { channel.write(Buffer.alloc(4 * 1024 * 1024 + 1, 120)); channel.exit(0); channel.end(); return; }
        if (info.command === listCommand && beforeListCommand) { const callback = beforeListCommand; beforeListCommand = undefined; await callback(); }
        const child = spawn(shell, ['-c', info.command], {
          cwd: fixtureRoot,
          env: { ...process.env, GIT_CONFIG_COUNT: '0', GIT_CONFIG_GLOBAL: join(runRoot, 'empty-gitconfig') },
          windowsHide: true,
        });
        child.stdout.on('data', (data) => channel.write(data));
        child.stderr.on('data', (data) => channel.stderr.write(data));
        child.on('error', (error) => { channel.stderr.write(error.message); channel.exit(127); channel.end(); });
        child.on('close', (code) => { channel.exit(code ?? 1); channel.end(); });
      });
    }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const knownHosts = join(runRoot, 'known_hosts');
    const configFile = join(runRoot, 'ssh-config');
    await writeFile(knownHosts, `[127.0.0.1]:${address.port} ssh-rsa ${parsed.getPublicSSH().toString('base64')}\n`);
    await writeFile(configFile, [
      'Host workbench-test', ' HostName 127.0.0.1', ` Port ${address.port}`, ' User workbench-fixture',
      ` UserKnownHostsFile "${knownHosts.replaceAll('\\', '/')}"`, ' StrictHostKeyChecking yes', ' BatchMode yes',
    ].join('\n') + '\n');
    const transport = { executable: 'ssh', configFile };
    const configuration = vscode.workspace.getConfiguration('remote.SSH');
    await configuration.update('configFile', configFile, vscode.ConfigurationTarget.Global);
    const missingClient = join(runRoot, 'old Git installation', 'ssh.exe');
    await configuration.update('path', missingClient, vscode.ConfigurationTarget.Global);
    let taskCount = 0;
    const taskListener = vscode.tasks.onDidStartTask(() => { taskCount += 1; });
    try {
      await assert.rejects(executeRemoteCreation(request, { executable: missingClient, configFile }), /remote\.SSH\.path/);
      assert.equal(taskCount, 0, 'An invalid executable must be rejected before starting a task');
    } finally { taskListener.dispose(); }
    // VS Code supplies a separate API object to each installed extension. Patch the
    // product's notification boundary so this also works when testing its VSIX.
    const extension = vscode.extensions.getExtension('personal-workbench.project-workbench');
    assert.ok(extension);
    const productVscode = createRequire(join(extension.extensionPath, 'dist', 'extension.cjs'))('vscode') as typeof vscode;
    const originalWarning = productVscode.window.showWarningMessage;
    let repairAccepted = false;
    let repairPrompts = 0;
    productVscode.window.showWarningMessage = (async (message: string, ...actions: string[]) => {
      assert.ok(message.includes(missingClient));
      assert.ok(message.includes('remote.SSH.path'));
      assert.ok(actions.includes('使用检测到的 SSH 并更新设置'));
      repairPrompts += 1;
      return repairAccepted ? '使用检测到的 SSH 并更新设置' : undefined;
    }) as unknown as typeof vscode.window.showWarningMessage;
    let created: unknown;
    try {
      assert.equal(await vscode.commands.executeCommand('projectWorkbench.createRemoteProject', { ...request, open: false }), undefined);
      assert.equal(vscode.workspace.getConfiguration('remote.SSH').get('path'), missingClient, 'Dismissal must preserve the configured path');
      assert.equal(executionCount, 0, 'Dismissal must not create anything on the server');
      repairAccepted = true;
      created = await vscode.commands.executeCommand('projectWorkbench.createRemoteProject', { ...request, open: false });
      assert.equal(repairPrompts, 2);
      const repaired = vscode.workspace.getConfiguration('remote.SSH').get<string>('path');
      assert.ok(repaired && repaired !== missingClient, 'Repair must persist a usable client for Remote - SSH too');
    } finally { productVscode.window.showWarningMessage = originalWarning; }
    assert.deepEqual(created, { host: request.host, name: request.name, path: posix.join(remoteRoot, request.name) });
    assert.equal((await lstat(join(fixtureRoot, request.name, '.git'))).isDirectory(), true);
    const api = extension.exports as {
      getProjects(): Promise<{ name: string; path: string }[]>;
      getProjectTargets(): Promise<{ kind: string; host?: string; root: string }[]>;
      getCachedProjects(host: string): { name: string; path: string }[] | undefined;
    };
    assert.deepEqual(api.getCachedProjects(request.host), [{ name: request.name, path: posix.join(remoteRoot, request.name) }]);
    assert.ok((await api.getProjectTargets()).some((target) => target.host === request.host && target.root === remoteRoot));
    console.log('PASS public remote creation updates the managed host root and recoverable project cache');
    assert.equal(await readFile(join(fixtureRoot, request.name, 'README.md'), 'utf8'), `# ${request.name}\n\n${request.description}\n`);
    await assert.rejects(executeRemoteCreation(request, transport), /失败/);
    assert.equal(await readFile(join(fixtureRoot, request.name, 'README.md'), 'utf8'), `# ${request.name}\n\n${request.description}\n`);
    assert.equal(executionCount, 2);
    console.log('PASS SSH client preflight and repair cancellation prevent task launch and server writes');
    console.log('PASS confirmed SSH path repair persists settings and real OpenSSH tasks create server-side Git projects');
    console.log('PASS real OpenSSH tasks reject duplicate creation and preserve server files');
    const output = await executeSshCommand(request.host, listCommand, { ...transport, timeoutMs: 15000 });
    assert.deepEqual(parseRemoteProjectList(output, remoteRoot), [{ name: request.name, path: posix.join(remoteRoot, request.name) }]);
    console.log('PASS real SSH read-only catalog captures structured project output');
    await assert.rejects(executeSshCommand(request.host, missingListCommand, transport), /目录不存在/);
    await assert.rejects(executeSshCommand(request.host, fileListCommand, transport), /不是文件夹/);
    nextListExit = 42;
    await assert.rejects(executeSshCommand(request.host, listCommand, transport), /权限/);
    console.log('PASS actual SSH statuses distinguish missing roots non-directory roots and server permission failures');
    passwordRequired = true;
    await writeFile(configFile, (await readFile(configFile, 'utf8')).replace('BatchMode yes', 'BatchMode no'));
    const authenticatedOutput = await executeSshCommand(request.host, listCommand, { ...transport, timeoutMs: 12_000 });
    assert.equal(passwordAccepted, true, 'The task must support password input through its native terminal');
    assert.deepEqual(parseRemoteProjectList(authenticatedOutput, remoteRoot), [{ name: request.name, path: posix.join(remoteRoot, request.name) }]);
    console.log('PASS SSH catalog preserves interactive terminal authentication while capturing stdout');
    passwordRequired = false;
    providePassword = false;
    await assert.rejects(executeSshCommand(request.host, 'fixture-stall', { ...transport, timeoutMs: 500 }), /超时/);
    const controller = new AbortController();
    const pending = executeSshCommand(request.host, 'fixture-stall', transport, controller.signal);
    setTimeout(() => controller.abort(), 500);
    await assert.rejects(pending, /取消/);
    await assert.rejects(executeSshCommand(request.host, 'fixture-overflow', transport), /失败/);
    console.log('PASS SSH catalog tasks enforce timeout cancellation and output limits');
    const beforeCancelled = executionCount;
    await assert.rejects(executeSshCommand(request.host, listCommand, transport, AbortSignal.abort()), /取消/);
    assert.equal(executionCount, beforeCancelled);
    passwordRequired = true;
    authenticationAbort = new AbortController();
    await assert.rejects(executeSshCommand(request.host, listCommand, transport, authenticationAbort.signal), /取消/);
    authenticationAbort = undefined;
    await writeFile(configFile, (await readFile(configFile, 'utf8')).replace('BatchMode no', 'BatchMode yes'));
    await assert.rejects(executeSshCommand(request.host, listCommand, { ...transport, timeoutMs: 5000 }), /认证失败/);
    passwordRequired = false;
    console.log('PASS SSH authentication failures and already-cancelled reads return without server execution');

    const listed = await vscode.commands.executeCommand('projectWorkbench.listRemoteProjects', { host: request.host, root: remoteRoot });
    assert.deepEqual(listed, [{ name: request.name, path: posix.join(remoteRoot, request.name) }]);
    const opened: { uri: vscode.Uri; options: unknown }[] = [];
    const originalExecute = productVscode.commands.executeCommand;
    productVscode.commands.executeCommand = (async (command: string, ...args: unknown[]) => {
      if (command === 'vscode.openFolder') { opened.push({ uri: args[0] as vscode.Uri, options: args[1] }); return undefined; }
      return originalExecute(command, ...args);
    }) as typeof originalExecute;
    const remoteDependency = vscode.commands.registerCommand('opensshremotes.openEmptyWindow', () => {});
    try {
      const project = { name: request.name, path: posix.join(remoteRoot, request.name), target: { kind: 'ssh', host: request.host, root: remoteRoot } };
      const result = await vscode.commands.executeCommand('projectWorkbench.openRemoteProject', { kind: 'project', project });
      assert.deepEqual(result, { host: request.host, name: request.name, path: project.path });
      assert.equal(opened.length, 1);
      assert.equal(opened[0].uri.scheme, 'vscode-remote');
      assert.equal(opened[0].uri.authority, remoteAuthorityForHost(request.host));
      assert.equal(opened[0].uri.path, project.path);
      assert.deepEqual(opened[0].options, { forceNewWindow: true });
      const local = (await api.getProjects())[0];
      await vscode.commands.executeCommand('projectWorkbench.openProject', { kind: 'project', project: { ...local, target: { kind: 'local', root: 'ignored' } } });
      assert.equal(opened[1].uri.scheme, 'file');
      assert.equal(opened[1].uri.fsPath, vscode.Uri.file(local.path).fsPath);
      const missing = await vscode.commands.executeCommand('projectWorkbench.openRemoteProject', { ...project, name: 'missing', path: posix.join(remoteRoot, 'missing') });
      assert.equal(missing, undefined);
      assert.equal(opened.length, 2, 'Missing remote folders must not be opened or created');
      const beforeInvalid = executionCount;
      assert.equal(await vscode.commands.executeCommand('projectWorkbench.openRemoteProject', { ...project, path: '/outside' }), undefined);
      assert.equal(executionCount, beforeInvalid);
      beforeListCommand = async () => { await vscode.commands.executeCommand('projectWorkbench.setSshProjectRoot', { host: request.host, root: '/changed-during-open' }); };
      assert.equal(await vscode.commands.executeCommand('projectWorkbench.openRemoteProject', project), undefined, 'An open request must not use a root changed while SSH was reading');
      assert.equal(opened.length, 2);
      await vscode.commands.executeCommand('projectWorkbench.setSshProjectRoot', { host: request.host, root: remoteRoot });
      syntheticList = Buffer.from(`PWB1\0aux\0${posix.join(remoteRoot, 'aux')}\0PWB_END\0\0`);
      const posixResult = await vscode.commands.executeCommand('projectWorkbench.openRemoteProject', { name: 'aux', path: posix.join(remoteRoot, 'aux'), target: project.target });
      assert.deepEqual(posixResult, { host: request.host, name: 'aux', path: posix.join(remoteRoot, 'aux') });
      assert.equal(opened[2].uri.authority, remoteAuthorityForHost(request.host));
      syntheticList = undefined;
      console.log('PASS public catalog commands open local and SSH project nodes on the right host and reject stale paths');
    } finally {
      productVscode.commands.executeCommand = originalExecute;
      remoteDependency.dispose();
    }
  } finally {
    terminalListener.dispose();
    for (const client of clients) { client.end(); }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
