import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTests } from '@vscode/test-electron';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const testRoot = join(projectRoot, '.vscode-test');
await mkdir(testRoot, { recursive: true });
const runRoot = await mkdtemp(join(testRoot, 'run-'));
const workspace = join(runRoot, 'workspace');
await mkdir(workspace);
// Register the external settings schema without loading a connection UI in the isolated host.
const sshSettingsFixture = join(runRoot, 'ssh-settings-fixture');
await mkdir(sshSettingsFixture);
await writeFile(join(sshSettingsFixture, 'package.json'), JSON.stringify({
  name: 'ssh-settings-fixture', publisher: 'workbench-tests', version: '0.0.1',
  engines: { vscode: '^1.90.0' },
  contributes: { configuration: { properties: {
    'remote.SSH.configFile': { type: 'string', default: '', scope: 'application' },
    'remote.SSH.path': { type: 'string', default: '', scope: 'application' },
  } } },
}));
delete process.env.ELECTRON_RUN_AS_NODE;

try {
  await runTests({
    vscodeExecutablePath: process.env.VSCODE_EXECUTABLE_PATH,
    extensionDevelopmentPath: [process.env.PROJECT_WORKBENCH_EXTENSION_PATH ?? projectRoot, sshSettingsFixture],
    extensionTestsPath: join(projectRoot, 'dist', 'test', 'integration.cjs'),
    extensionTestsEnv: {
      PROJECT_WORKBENCH_TEST_ROOT: runRoot,
      // Keep the test host independent of inherited Git command-line settings.
      GIT_CONFIG_COUNT: '0',
      GIT_CONFIG_GLOBAL: join(runRoot, 'gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
    },
    launchArgs: [
      workspace,
      '--user-data-dir', join(runRoot, 'profile'),
      '--extensions-dir', join(runRoot, 'extensions'),
      '--disable-workspace-trust',
      '--disable-extensions',
      '--skip-welcome',
      '--skip-release-notes',
      '--disable-gpu',
    ],
  });
} finally {
  if (!resolve(runRoot).startsWith(resolve(testRoot) + sep)) {
    throw new Error('Test cleanup path is outside the test directory');
  }
  await rm(runRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
