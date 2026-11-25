import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProjectTargetStore, targetKey } from '../src/projectTargets.ts';

function fixture(initial: Record<string, unknown> = {}) {
  const values = new Map(Object.entries(initial));
  const state = { get<T>(key: string) { return values.get(key) as T | undefined; }, keys() { return [...values.keys()]; }, async update(key: string, value: unknown) { values.set(key, value); } };
  return { values, state, store: new ProjectTargetStore(state) };
}
const alpha = { kind: 'ssh' as const, host: 'alpha', root: '/projects' };

test('project targets recover existing per-host roots and manually used hosts', async () => {
  const { store } = fixture({ 'sshProjectRoot.alpha': '/projects/', lastSshProjectHost: 'manual@host' });
  assert.equal(store.getRoot('alpha'), '/projects');
  assert.deepEqual(store.hosts().sort(), ['alpha', 'manual@host']);
  assert.equal(store.getRoot('other'), undefined);
  await store.setRoot('beta', '/work');
  assert.equal(store.getRoot('alpha'), '/projects');
  assert.equal(store.getRoot('beta'), '/work');
  await assert.rejects(store.setRoot('beta', 'relative'), /绝对路径/);
});

test('project cache separates hosts, roots and local projects and survives service restart', async () => {
  const { state, store } = fixture();
  const project = { name: 'notes', path: '/projects/notes' };
  await store.saveCache(alpha, [project]);
  assert.deepEqual(new ProjectTargetStore(state).readCache(alpha)?.projects, [project]);
  assert.equal(store.readCache({ ...alpha, host: 'beta' }), undefined);
  assert.equal(store.readCache({ ...alpha, root: '/other' }), undefined);
  assert.notEqual(targetKey(alpha), targetKey({ kind: 'local', root: '/projects' }));
  assert.notEqual(targetKey(alpha), targetKey({ ...alpha, host: 'beta' }));
});

test('corrupt cache and escaping project paths are rejected without modifying disk', async () => {
  const { values, store } = fixture();
  await store.saveCache(alpha, []);
  const key = [...values.keys()].find((value) => value.startsWith('projectCache.'))!;
  values.set(key, { version: 2, target: alpha, projects: [] });
  assert.equal(store.readCache(alpha), undefined);
  values.set(key, { version: 1, target: alpha, fetchedAt: 1, projects: [{ name: 'notes', path: '/escape' }] });
  assert.equal(store.readCache(alpha), undefined);
  await assert.rejects(store.saveCache(alpha, [{ name: 'notes', path: '/escape' }]), /项目/);
});

test('recording a newly created project preserves other cached entries and remembers its root', async () => {
  const { store } = fixture();
  await store.saveCache(alpha, [{ name: 'old', path: '/projects/old' }]);
  await store.recordCreated(alpha, { name: 'new', path: '/projects/new' });
  assert.deepEqual(store.readCache(alpha)?.projects.map((value) => value.name).sort(), ['new', 'old']);
  assert.equal(store.getRoot('alpha'), '/projects');
});

test('SSH project caches accept existing POSIX names without applying Windows creation rules', async () => {
  const { store } = fixture();
  const projects = [{ name: 'aux', path: '/projects/aux' }, { name: 'a"b', path: '/projects/a"b' }];
  await store.saveCache(alpha, projects);
  assert.deepEqual(store.readCache(alpha)?.projects, projects);
});
