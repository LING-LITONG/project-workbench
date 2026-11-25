import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sshReadError } from '../src/sshErrors.ts';
test('SSH catalog errors distinguish root state, authentication, host keys and connectivity', () => {
  assert.match(sshReadError(41, '').message, /目录不存在/);
  assert.match(sshReadError(42, '').message, /权限/);
  assert.match(sshReadError(43, '').message, /链接/);
  assert.match(sshReadError(44, '').message, /不是文件夹/);
  assert.match(sshReadError(255, 'Permission denied (publickey,password).').message, /认证失败/);
  assert.match(sshReadError(255, 'Host key verification failed.').message, /主机密钥/);
  assert.match(sshReadError(255, 'Connection refused').message, /无法连接/);
  assert.match(sshReadError(124, '').message, /超时/);
});
