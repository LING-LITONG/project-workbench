export function projectFiles(name: string, description = '') {
  return {
    devcontainer: JSON.stringify({
      name,
      image: 'mcr.microsoft.com/devcontainers/base:ubuntu-24.04',
      remoteUser: 'vscode',
      shutdownAction: 'stopContainer',
    }, null, 2) + '\n',
    readme: '# ' + name + '\n\n' + description + '\n',
  };
}
