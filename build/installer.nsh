; M42g (C3). electron-builder picks this file up by itself (nsis.include defaults to build/installer.nsh).
;
; Every install copies the installer into %LOCALAPPDATA%\voice-agent-updater\installer.exe (about 126 MB),
; which electron-updater compares against to download only what changed. electron-builder's uninstaller
; never removes that folder, so it was left behind (measured: C3, 2026-12-15). Remove it on a real uninstall.
;
; NOT during an update: an update runs the old version's uninstaller with --updated, and the new installer
; then stores its own copy. ${isUpdated} skips this then. The folder is derived from electron-builder's own
; define, so a build under another package name (scripts/update-recon.mjs) removes its own folder.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ${StdUtils.GetParentPath} $R9 "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
    ${if} $R9 != ""
    ${andIf} $R9 != "$LOCALAPPDATA"
      RMDir /r "$R9"
    ${endIf}
  ${endIf}
!macroend
