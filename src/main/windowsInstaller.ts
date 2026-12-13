import { spawn } from 'child_process';
import path from 'path';
import fs from 'fs';

export default function prepareInstaller(
  file: string,
  digest: string,
  executable = process.execPath,
  resourceDir = process.resourcesPath,
) {
  return new Promise<(approved: boolean) => void>((resolve, reject) => {
    // NSIS replaces the original resources folder, including the bundled helper.
    const helperFile = path.join(path.dirname(file), 'StudioUpdate.exe');
    fs.rmSync(helperFile, { force: true });
    fs.copyFileSync(
      path.join(resourceDir, 'StudioUpdate.exe'),
      helperFile,
      fs.constants.COPYFILE_EXCL,
    );
    const helper = spawn(
      helperFile,
      [String(process.pid), executable, file, digest],
      {
        cwd: path.dirname(file),
        windowsHide: true,
        detached: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      },
    );
    const timer = setTimeout(() => {
      helper.kill();
      reject(Error('Update verification timed out'));
    }, 45000);
    function failed() {
      clearTimeout(timer);
      reject(Error('Cannot verify installed application or setup'));
    }
    helper.once('error', failed);
    helper.once('exit', failed);
    helper.stdin.on('error', failed);
    let output = '';
    helper.stdout.on('data', (bytes: Buffer) => {
      output += bytes.toString('ascii');
      if (!output.includes('\n')) return;
      clearTimeout(timer);
      if (output.trim() !== 'READY') {
        helper.kill();
        failed();
        return;
      }
      resolve((approved) => {
        if (helper.exitCode !== null || !helper.stdin.writable) {
          if (approved) throw Error('Helper exited');
          return;
        }
        helper.stdin.end(approved ? 'INSTALL\n' : 'STOP\n');
        helper.stdout.destroy();
        helper.unref();
      });
    });
  });
}
