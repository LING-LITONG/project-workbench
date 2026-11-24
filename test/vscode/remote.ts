import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, posix } from 'node:path';
import { Server, utils, type Connection } from 'ssh2';
import * as vscode from 'vscode';
import { buildRemoteCreateCommand } from '../../src/remoteProjects.ts';
import { executeRemoteCreation } from '../../src/remoteCreation.ts';

export async function testRemoteCreation(runRoot: string): Promise<void> {
  const shell = process.env.PROJECT_WORKBENCH_TEST_SHELL ?? (process.platform === 'win32' ? 'C:/Program Files/Git/bin/sh.exe' : '/bin/sh');
  const fixtureRoot = join(runRoot, "ssh target's");
  await mkdir(fixtureRoot);
  const remoteRoot = process.platform === 'win32'
    ? execFileSync(shell, ['-c', 'cygpath -u "$1"', 'sh', fixtureRoot], { encoding: 'utf8' }).trim()
    : fixtureRoot;
  const request = { host: 'workbench-test', root: remoteRoot, name: '远程 notes & tools', description: 'A quote \' and " with $(touch injected)\nLiteral ${workspaceFolder} and ${env:PATH}' };
  const expectedCommand = buildRemoteCreateCommand(request);
  const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' });
  const parsed = utils.parseKey(privateKey);
  assert.ok(!(parsed instanceof Error));
  const clients = new Set<Connection>();
  let executionCount = 0;
  const server = new Server({ hostKeys: [privateKey] }, (client) => {
    clients.add(client);
    client.on('error', () => {});
    client.on('close', () => clients.delete(client));
    client.on('authentication', (context) => {
      if (context.username === 'workbench-fixture' && context.method === 'none') { context.accept(); }
      else { context.reject(); }
    });
    client.on('ready', () => client.on('session', (accept) => {
      const session = accept();
      session.on('exec', (acceptCommand, rejectCommand, info) => {
        if (info.command !== expectedCommand) { rejectCommand(); return; }
        executionCount += 1;
        const channel = acceptCommand();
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
    assert.equal(await readFile(join(fixtureRoot, request.name, 'README.md'), 'utf8'), `# ${request.name}\n\n${request.description}\n`);
    await assert.rejects(executeRemoteCreation(request, transport), /失败/);
    assert.equal(await readFile(join(fixtureRoot, request.name, 'README.md'), 'utf8'), `# ${request.name}\n\n${request.description}\n`);
    assert.equal(executionCount, 2);
    console.log('PASS SSH client preflight and repair cancellation prevent task launch and server writes');
    console.log('PASS confirmed SSH path repair persists settings and real OpenSSH tasks create server-side Git projects');
    console.log('PASS real OpenSSH tasks reject duplicate creation and preserve server files');
  } finally {
    for (const client of clients) { client.end(); }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
