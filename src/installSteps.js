// First-time steps for the desktop app, per system: shown on the intro page
// and in Settings → Desktop app. The app isn't signed by Apple or Microsoft
// yet, so each system asks once before opening it. Commands use the fixed
// file names of each release (see .github/workflows/desktop.yml).
export const INSTALL_CMDS = {
  mac: "xattr -dr com.apple.quarantine /Applications/ReadCraft.app",
  win: 'Unblock-File "$env:USERPROFILE\\Downloads\\ReadCraft-win-x64.exe"',
  fuse: "sudo apt install libfuse2t64",
  appimage: "chmod +x ~/Downloads/ReadCraft-linux-x86_64.AppImage && ~/Downloads/ReadCraft-linux-x86_64.AppImage",
  deb: "sudo apt install ~/Downloads/ReadCraft-linux-amd64.deb",
};

// [os, [[i18n key of the step, command name or null], …], i18n key of the alternative or null]
export const INSTALL_STEPS = [
  ["darwin", [["inst.mac1", null], ["inst.mac2", "mac"], ["inst.mac3", null]], "inst.macAlt"],
  ["win32", [["inst.win1", null], ["inst.win2", null]], "inst.winAlt", "win"],
  ["linux", [["inst.linux1", "fuse"], ["inst.linux2", "appimage"], ["inst.linux3", "deb"]], null],
];
