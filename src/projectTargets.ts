import type { Project } from './projects.ts';
import { validateProjectName } from './projects.ts';
import { posix, resolve } from 'node:path';
import { validateRemoteRoot, validateRemoteProjectName, validateSshHost } from './remoteProjects.ts';

export type ProjectTarget = { kind: 'local'; root: string } | { kind: 'ssh'; host: string; root: string };
export interface ManagedProject extends Project { target: ProjectTarget; }

export interface TargetState { get<T>(key: string): T | undefined; keys(): readonly string[]; update(key: string, value: unknown): PromiseLike<void>; }
export interface ProjectCache { version: 1; target: ProjectTarget; projects: Project[]; fetchedAt: number; }
export function targetKey(target: ProjectTarget): string {
  return JSON.stringify(target.kind === 'ssh' ? ['ssh', target.host, posix.resolve(target.root)]
    : ['local', process.platform === 'win32' ? resolve(target.root).toLowerCase() : resolve(target.root)]);
}

function validProject(target: ProjectTarget, project: Project): boolean {
  return typeof project?.name === 'string' && typeof project.path === 'string' && !(target.kind === 'ssh' ? validateRemoteProjectName(project.name) : validateProjectName(project.name))
    && project.path === (target.kind === 'ssh' ? posix.join(posix.resolve(target.root), project.name) : resolve(target.root, project.name));
}

export class ProjectTargetStore {
  private readonly state: TargetState;
  constructor(state: TargetState) { this.state = state; }
  getRoot(host: string): string | undefined {
    const root = this.state.get<unknown>('sshProjectRoot.' + host);
    return typeof root === 'string' && !validateRemoteRoot(root) ? posix.resolve(root) : undefined;
  }
  hosts(): string[] {
    const previous = this.state.get<unknown>('lastSshProjectHost');
    const roots = this.state.keys().filter((key) => key.startsWith('sshProjectRoot.')).map((key) => key.slice('sshProjectRoot.'.length));
    return [...new Set([...roots, ...(typeof previous === 'string' ? [previous] : [])])].filter((host) => !validateSshHost(host)).sort();
  }
  async setRoot(host: string, root: string): Promise<void> {
    const invalid = validateSshHost(host) ?? validateRemoteRoot(root);
    if (invalid) { throw new Error(invalid); }
    await this.state.update('sshProjectRoot.' + host, posix.resolve(root));
  }
  readCache(target: ProjectTarget): ProjectCache | undefined {
    const cache = this.state.get<ProjectCache>('projectCache.' + targetKey(target));
    try {
      if (cache?.version !== 1 || targetKey(cache.target) !== targetKey(target) || !Number.isFinite(cache.fetchedAt)
        || !Array.isArray(cache.projects) || !cache.projects.every((project) => validProject(target, project))) { return undefined; }
      return cache;
    } catch { return undefined; }
  }
  async saveCache(target: ProjectTarget, projects: Project[], fetchedAt = Date.now()): Promise<void> {
    if (!projects.every((project) => validProject(target, project))) { throw new Error('项目路径不属于指定主机根目录。'); }
    await this.state.update('projectCache.' + targetKey(target), { version: 1, target, projects, fetchedAt });
  }
  async recordCreated(target: Extract<ProjectTarget, { kind: 'ssh' }>, project: Project): Promise<void> {
    await this.setRoot(target.host, target.root);
    const projects = this.readCache(target)?.projects ?? [];
    await this.saveCache(target, [...projects.filter((value) => value.path !== project.path), project]);
  }
}
