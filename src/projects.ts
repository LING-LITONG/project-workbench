import { execFile } from 'node:child_process';
import { lstat, mkdir, readdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export interface Project {
  name: string;
  path: string;
}

export function validateProjectName(name: string): string | undefined {
  if (!name || name === '.' || name === '..' || name !== name.trim()
    || /[<>:"/\\|?*\x00-\x1f]/u.test(name) || name.endsWith('.')) {
    return '项目名称需为有效的单段目录名，首尾不能包含空白，不能包含路径分隔符。';
  }
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(\.|$)/iu.test(name)) {
    return '项目名称不能使用 Windows 保留设备名。';
  }
  if (name.toLowerCase().endsWith('.code-workspace')) {
    return '项目名称不能以 .code-workspace 结尾，VS Code 会将它当作工作区文件。';
  }
  return undefined;
}

async function inspect(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) {
      return undefined;
    }
    throw error;
  }
}

function normalizeRoot(root: string): string {
  if (!isAbsolute(root) || (process.platform === 'win32' && parse(root).root.length < 3)) {
    throw new Error('项目根目录需要使用完整的绝对路径，Windows 下包含盘符或 UNC 共享名。');
  }
  return resolve(root);
}

async function checkRoot(root: string): Promise<boolean> {
  const volume = parse(root).root;
  const components = [volume, ...relative(volume, root).split(sep).filter(Boolean)];
  let current = '';
  for (const component of components) {
    current = join(current, component);
    const info = await inspect(current);
    if (!info) {
      return false;
    }
    if (info.isSymbolicLink()) {
      throw new Error('项目根目录不能经过目录链接。请设置实际路径 ' + current);
    }
    if (!info.isDirectory()) {
      throw new Error('项目根目录需要是文件夹 ' + current);
    }
  }
  return true;
}

export async function createProject(
  root: string,
  name: string,
  description = '',
): Promise<Project> {
  const invalidName = validateProjectName(name);
  if (invalidName) {
    throw new Error(invalidName);
  }
  root = normalizeRoot(root);
  await checkRoot(root);
  const projectPath = join(root, name);
  let step = '准备项目根目录';
  try {
    await mkdir(root, { recursive: true });
    await checkRoot(root);
    step = '创建项目目录';
    await mkdir(projectPath);
    step = 'Git 初始化';
    const gitEnvironment = { ...process.env };
    const repositoryVariables = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE',
      'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_PREFIX'];
    for (const key of Object.keys(gitEnvironment)) {
      if (repositoryVariables.includes(key.toUpperCase())) {
        delete gitEnvironment[key];
      }
    }
    await run('git', ['init', '--', projectPath], {
      env: gitEnvironment,
      timeout: 30_000,
      windowsHide: true,
    });
    step = '写入开发容器配置';
    await mkdir(join(projectPath, '.devcontainer'));
    const config = {
      name,
      image: 'mcr.microsoft.com/devcontainers/base:ubuntu-24.04',
      remoteUser: 'vscode',
      shutdownAction: 'stopContainer',
    };
    await writeFile(join(projectPath, '.devcontainer', 'devcontainer.json'),
      JSON.stringify(config, null, 2) + '\n', { flag: 'wx' });
    step = '写入项目说明';
    await writeFile(join(projectPath, 'README.md'),
      '# ' + name + '\n\n' + description + '\n', { flag: 'wx' });
  } catch (error) {
    if (step === '创建项目目录' && (error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error('项目目录已存在 ' + projectPath, { cause: error });
    }
    throw new Error(step + '失败，项目路径 ' + projectPath + '。' + (error as Error).message, { cause: error });
  }
  return { name, path: projectPath };
}

export async function listProjects(root: string): Promise<Project[]> {
  root = normalizeRoot(root);
  if (!await checkRoot(root)) {
    return [];
  }
  const entries = await readdir(root, { withFileTypes: true });
  const projects: Project[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.toLowerCase().endsWith('.code-workspace')) {
      continue;
    }
    const projectPath = join(root, entry.name);
    const git = await inspect(join(projectPath, '.git'));
    const configDirectory = await inspect(join(projectPath, '.devcontainer'));
    if (!git?.isDirectory() || !configDirectory?.isDirectory()) {
      continue;
    }
    const config = await inspect(join(projectPath, '.devcontainer', 'devcontainer.json'));
    if (config?.isFile()) {
      projects.push({ name: entry.name, path: projectPath });
    }
  }
  return projects;
}
