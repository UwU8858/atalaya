// Checked before anything else is loaded, so an unsupported computer gets a clear sentence and not a stack trace.
// Plain JavaScript on purpose: it has to run on a Node that cannot read the rest of the project.

/** @param {string} platform process.platform  @param {string} nodeVersion process.versions.node */
export function unsupportedReason(platform, nodeVersion) {
  if (platform === 'win32') {
    return 'Atalaya does not run on Windows (it uses Unix sockets and /bin/sh). Use WSL: open a WSL terminal and run it there.';
  }
  const [major, minor] = nodeVersion.split('.').map((part) => Number.parseInt(part, 10));
  // 24.11 is the lowest Node that CI runs (package.json "engines"): what is promised is what is tested.
  if (major === undefined || minor === undefined || !Number.isFinite(major) || !Number.isFinite(minor) || major < 24 || (major === 24 && minor < 11)) {
    return `Atalaya needs Node 24.11 or newer, and this is Node ${nodeVersion}. Install a newer Node (https://nodejs.org) and try again.`;
  }
  return null;
}
