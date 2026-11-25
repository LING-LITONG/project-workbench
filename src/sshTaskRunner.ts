import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync, writeSync } from 'node:fs';

const request = JSON.parse(readFileSync(process.argv[2], 'utf8')) as { executable: string; args: string[]; output: string; errors: string; timeoutMs: number };
const output = openSync(request.output, 'wx', 0o600);
const errors = openSync(request.errors, 'wx', 0o600);
const environment = { ...process.env };
delete environment.ELECTRON_RUN_AS_NODE;
const child = spawn(request.executable, request.args, { stdio: ['inherit', 'pipe', 'pipe'], env: environment, windowsHide: true });
let bytes = 0;
let failed = 0;
let errorBytes = 0;
const fail = (code: number, message: string) => {
  if (failed) { return; }
  failed = code;
  process.stderr.write(message + '\n');
  child.kill();
};
const timer = setTimeout(() => fail(124, 'SSH 项目读取超时。'), request.timeoutMs);
child.stdout.on('data', (chunk: Buffer) => {
  bytes += chunk.length;
  if (bytes > 4 * 1024 * 1024) { fail(1, 'SSH 项目列表超过 4 MiB 上限。'); }
  else if (!failed) { writeSync(output, chunk); }
});
child.stderr.on('data', (chunk: Buffer) => {
  process.stderr.write(chunk);
  const remaining = 64 * 1024 - errorBytes;
  if (remaining > 0) { const part = chunk.subarray(0, remaining); writeSync(errors, part); errorBytes += part.length; }
});
child.on('error', (error) => { fail(1, `SSH 客户端启动失败：${error.message}`); });
child.on('close', (code) => {
  clearTimeout(timer);
  closeSync(output);
  closeSync(errors);
  process.exitCode = failed || code || (code === 0 ? 0 : 1);
});
for (const event of ['SIGTERM', 'SIGINT'] as const) { process.on(event, () => fail(130, 'SSH 项目读取已取消。')); }
