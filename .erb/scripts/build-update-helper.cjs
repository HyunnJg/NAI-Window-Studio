const { execFileSync } = require('node:child_process');
const path = require('node:path');

// The .NET Framework compiler ships with the Windows build environment.
module.exports = ({electronPlatformName, appOutDir}) => {
  if (electronPlatformName !== 'win32') return;
  const csc = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  const output = path.join(appOutDir, 'resources', 'StudioUpdate.exe');
  execFileSync(csc, [
    '/nologo', '/target:winexe', '/platform:x64', '/codepage:65001',
    '/reference:System.Windows.Forms.dll', '/out:' + output, path.resolve('tools/StudioUpdate.cs'),
  ], {windowsHide: true, stdio: 'inherit'});
};
