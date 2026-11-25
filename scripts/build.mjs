import { build } from 'esbuild';

await build({
  entryPoints: { extension: 'src/extension.ts', sshTaskRunner: 'src/sshTaskRunner.ts', 'test/integration': 'test/vscode/integration.ts' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['vscode', 'ssh2'],
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  logLevel: 'info',
});
