import { readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, posix, resolve } from 'node:path';
import { glob } from 'glob';
import SSHConfig, { type Line } from 'ssh-config';
import { projectFiles } from './projectFiles.ts';
import { validateProjectName } from './projects.ts';

export interface RemoteProjectRequest {
  host: string;
  root: string;
  name: string;
  description?: string;
}

export function validateSshHost(host: string): string | undefined {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.@:+\[\]-]*$/u.test(host)) {
    return '服务器需使用 SSH Host 别名或 user@hostname，不能包含空白和命令参数。';
  }
  return undefined;
}

export function validateRemoteRoot(root: string): string | undefined {
  if (!root.startsWith('/') || /[\\\x00-\x1f]/u.test(root)) {
    return '请输入 Linux 服务器上的绝对路径，例如 /home/dev/DevProjects。';
  }
  return undefined;
}

export function validateRemoteProjectName(name: string): string | undefined {
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\0') || name.toLowerCase().endsWith('.code-workspace')) {
    return '服务器项目名称必须是普通目录名。';
  }
  return undefined;
}

export function remoteAuthorityForHost(host: string): string {
  const invalid = validateSshHost(host);
  if (invalid) { throw new Error(invalid); }
  const separator = host.lastIndexOf('@');
  const info = separator < 0 ? { hostName: host }
    : { hostName: host.slice(separator + 1), user: host.slice(0, separator) };
  return 'ssh-remote+' + Buffer.from(JSON.stringify(info), 'utf8').toString('hex');
}

export function quote(value: string): string {
  // Split the token before VS Code resolves task variables, then let sh join the quoted parts.
  return "'" + value.replaceAll("'", "'\\''").replaceAll('${', () => "$''{") + "'";
}

const REMOTE_SCRIPT = `set -eu
fail() { printf '%s\\n' "$*" >&2; exit 1; }
root="$1"
name="$2"
project="$root/$name"
check_path() {
  current="$1"
  while [ "$current" != / ]; do
    [ ! -L "$current" ] || fail "项目根目录经过链接 $current"
    if [ -e "$current" ] && [ ! -d "$current" ]; then fail "项目根目录不是文件夹 $current"; fi
    current=$(dirname "$current")
  done
}
command -v git >/dev/null 2>&1 || fail '服务器未安装 Git'
check_path "$root"
mkdir -p "$root"
check_path "$root"
mkdir "$project" || fail "项目目录已存在或不可写 $project"
unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_NAMESPACE GIT_PREFIX
cd "$project"
git init || fail "Git 初始化失败，保留项目目录 $project"
mkdir "$project/.devcontainer"
set -C
printf '%s' "$3" > "$project/.devcontainer/devcontainer.json"
printf '%s' "$4" > "$project/README.md"
printf '项目已创建 %s\\n' "$project"
`;

export function buildRemoteCreateCommand(request: RemoteProjectRequest): string {
  const invalid = validateSshHost(request.host) ?? validateRemoteRoot(request.root) ?? validateProjectName(request.name);
  if (invalid) { throw new Error(invalid); }
  if (request.description?.includes('\0')) { throw new Error('项目描述不能包含 NUL 字符。'); }
  const files = projectFiles(request.name, request.description);
  return 'sh -c ' + quote(REMOTE_SCRIPT) + ' sh ' + [posix.resolve(request.root), request.name, files.devcontainer, files.readme].map(quote).join(' ');
}

export async function readSshHosts(configFile: string, includeDirectory: string): Promise<string[]> {
  const hosts = new Set<string>();
  const visited = new Set<string>();
  async function visitFile(file: string): Promise<void> {
    let canonical: string;
    try {
      canonical = await realpath(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') { return; }
      throw error;
    }
    if (visited.has(canonical)) { return; }
    visited.add(canonical);
    await visitLines(SSHConfig.parse(await readFile(canonical, 'utf8')));
  }
  async function visitLines(lines: Line[]): Promise<void> {
    for (const line of lines) {
      if (line.type !== SSHConfig.DIRECTIVE) { continue; }
      const values = Array.isArray(line.value) ? line.value.map((part) => part.val)
        : line.quoted ? [line.value] : line.value.split(/\s+/u);
      if (line.param.toLowerCase() === 'host') {
        for (const value of values) {
          if (!validateSshHost(value)) { hosts.add(value); }
        }
      }
      if (line.param.toLowerCase() === 'include') {
        for (const pattern of values) {
          const expanded = pattern.startsWith('~/') ? join(homedir(), pattern.slice(2)) : pattern;
          const files = await glob(resolve(includeDirectory, expanded).replaceAll('\\', '/'), { absolute: true, nodir: true });
          for (const included of files.sort()) { await visitFile(included); }
        }
      }
      if ('config' in line) { await visitLines(line.config); }
    }
  }
  await visitFile(configFile);
  return [...hosts].sort();
}
