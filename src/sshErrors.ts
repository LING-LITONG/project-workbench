export function sshReadError(code: number | undefined, diagnostic: string): Error {
  const messages: Record<number, string> = {
    41: '服务器项目目录不存在，请设置正确的目录。',
    42: '没有权限读取服务器项目目录，请检查目录权限。',
    43: '服务器项目根目录经过链接，请使用实际目录。',
    44: '服务器项目根目录不是文件夹。',
    124: 'SSH 项目读取超时。',
  };
  if (code !== undefined && messages[code]) { return new Error(messages[code]); }
  if (code === 255) {
    if (/permission denied|authentication failed|too many authentication failures|no supported authentication methods/iu.test(diagnostic)) { return new Error('SSH 认证失败，请检查用户名、密钥或密码。'); }
    if (/host key verification failed|remote host identification has changed/iu.test(diagnostic)) { return new Error('SSH 主机密钥校验失败，请检查已信任的主机记录。'); }
    if (/connection refused|timed out|could not resolve|no route to host|network is unreachable/iu.test(diagnostic)) { return new Error('无法连接 SSH 服务器，请检查地址、端口和网络。'); }
    return new Error('SSH 连接或认证失败，请查看任务终端。');
  }
  return new Error('SSH 项目读取失败，请查看任务终端。');
}
