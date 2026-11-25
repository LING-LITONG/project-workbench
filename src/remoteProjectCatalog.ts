import type { Project } from './projects.ts';
import { posix } from 'node:path';
import { quote, validateRemoteRoot, validateRemoteProjectName } from './remoteProjects.ts';
import type { ProjectTarget } from './projectTargets.ts';
import type { SshTransport } from './sshExecution.ts';

const listScript = `set -eu
fail() { code="$1"; shift; printf '%s\\n' "$*" >&2; exit "$code"; }
root="$1"
current="$root"
while [ "$current" != / ]; do
  [ ! -L "$current" ] || fail 43 "项目根目录经过链接 $current"
  if [ -d "$current" ] && [ ! -x "$current" ]; then fail 42 "项目根目录不可访问 $current"; fi
  current=$(dirname "$current")
done
[ -e "$root" ] || fail 41 "项目根目录不存在 $root"
[ -d "$root" ] || fail 44 "项目根目录不是文件夹 $root"
[ -r "$root" ] && [ -x "$root" ] || fail 42 "项目根目录不可读取 $root"
cd "$root" || fail 42 "项目根目录不可读取 $root"
prefix="$root"
[ "$root" != / ] || prefix=''
printf 'PWB1\\0'
for name in * .[!.]* ..?*; do
  [ -d "$name" ] && [ ! -L "$name" ] || continue
  case "$name" in *.[cC][oO][dD][eE]-[wW][oO][rR][kK][sS][pP][aA][cC][eE]) continue;; esac
  [ -d "$name/.git" ] && [ ! -L "$name/.git" ] || continue
  [ -d "$name/.devcontainer" ] && [ ! -L "$name/.devcontainer" ] || continue
  [ -f "$name/.devcontainer/devcontainer.json" ] && [ ! -L "$name/.devcontainer/devcontainer.json" ] || continue
  printf '%s\\0%s\\0' "$name" "$prefix/$name"
done
printf 'PWB_END\\0\\0'
`;

export function buildRemoteListCommand(root: string): string {
  const invalid = validateRemoteRoot(root);
  if (invalid) { throw new Error(invalid); }
  return 'sh -c ' + quote(listScript) + ' sh ' + quote(posix.resolve(root));
}

export function parseRemoteProjectList(output: Buffer, root: string): Project[] {
  function invalid(): never { throw new Error('服务器项目列表格式无效，请查看 SSH 任务终端后重试。'); }
  if (output.length > 4 * 1024 * 1024) { invalid(); }
  const header = Buffer.from('PWB1\0');
  const footer = Buffer.from('PWB_END\0\0');
  const start = output.indexOf(header);
  const end = output.indexOf(footer, start + header.length);
  if (start < 0 || end < start + header.length) { invalid(); }
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(output.subarray(start + header.length, end)); } catch { invalid(); }
  const fields = text ? text.split('\0') : [];
  if (fields.length && fields.pop() !== '' || fields.length % 2) { invalid(); }
  const projects: Project[] = [];
  const names = new Set<string>();
  for (let i = 0; i < fields.length; i += 2) {
    const name = fields[i];
    const path = fields[i + 1];
    if (validateRemoteProjectName(name) || path !== posix.join(posix.resolve(root), name) || names.has(name)) { invalid(); }
    names.add(name);
    projects.push({ name, path });
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name));
}

export async function listRemoteProjects(target: Extract<ProjectTarget, { kind: 'ssh' }>, transport: SshTransport, signal?: AbortSignal): Promise<Project[]> {
  const { executeSshCommand } = await import('./sshExecution.ts');
  return parseRemoteProjectList(await executeSshCommand(target.host, buildRemoteListCommand(target.root), transport, signal), target.root);
}
