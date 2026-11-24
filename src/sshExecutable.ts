import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';

export class SshExecutableError extends Error {
  readonly candidate?: string;

  constructor(message: string, candidate?: string) {
    super(message);
    this.name = 'SshExecutableError';
    this.candidate = candidate;
  }
}

async function isExecutable(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) { return false; }
    await access(path, constants.X_OK);
    return true;
  } catch { return false; }
}

async function findExecutable(value: string, environment: NodeJS.ProcessEnv): Promise<string | undefined> {
  if (isAbsolute(value)) {
    if (await isExecutable(value)) { return value; }
    const windowsExecutable = value + '.exe';
    if (process.platform === 'win32' && !value.toLowerCase().endsWith('.exe') && await isExecutable(windowsExecutable)) { return windowsExecutable; }
    return undefined;
  }
  if (value.includes('/') || value.includes('\\')) { return undefined; }
  const name = process.platform === 'win32' && !value.toLowerCase().endsWith('.exe') ? value + '.exe' : value;
  const directories = (environment.PATH ?? environment.Path ?? '').split(delimiter).filter(Boolean);
  if (process.platform === 'win32' && /^ssh(?:\.exe)?$/iu.test(value)) {
    const systemRoot = environment.SystemRoot ?? environment.SYSTEMROOT ?? environment.WINDIR;
    if (systemRoot) { directories.push(join(systemRoot, 'System32', 'OpenSSH')); }
  }
  for (const directory of directories) {
    const path = join(directory.replace(/^"(.*)"$/u, '$1'), name);
    if (isAbsolute(path) && await isExecutable(path)) { return path; }
  }
  return undefined;
}

export async function resolveSshExecutable(configured: string, environment: NodeJS.ProcessEnv = process.env): Promise<string> {
  const executable = await findExecutable(configured || 'ssh', environment);
  if (executable) { return executable; }
  if (!configured) {
    throw new SshExecutableError('未找到可用的 SSH 客户端。请安装 OpenSSH，或在 remote.SSH.path 中设置客户端的完整路径。');
  }
  const candidate = await findExecutable('ssh', environment);
  throw new SshExecutableError(`SSH 客户端路径不可用：${configured}。请修复 remote.SSH.path 设置。${candidate ? `检测到可用客户端：${candidate}。` : '请安装 OpenSSH。'}`, candidate);
}
