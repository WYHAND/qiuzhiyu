// Minimal mountpoint enumeration for Theia's getDrives API. This is an original
// adapter, not a copy of the upstream native drivelist implementation.
const fs = require('node:fs/promises');
const os = require('node:os');

exports.list = async function list() {
  const roots = process.platform === 'win32'
    ? Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i) + ':\\')
    : ['/'];
  const drives = await Promise.all(roots.map(async root => {
    try {
      await fs.access(root);
      return { device: root, description: root, mountpoints: [{ path: root }], isSystem: root.toLowerCase() === os.homedir().slice(0, 3).toLowerCase() };
    } catch { return null; }
  }));
  return drives.filter(Boolean);
};
