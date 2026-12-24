; M42g (C3). electron-builder picks this file up by itself (nsis.include defaults to build/installer.nsh).
;
; Every install copies the installer into %LOCALAPPDATA%\voice-agent-updater\installer.exe (about 126 MB),
; which electron-updater compares against to download only what changed. electron-builder's uninstaller
; never removes that folder, so it was left behind (measured: C3, 2026-12-15). Remove it on a real uninstall.
;
; NOT during an update: an update runs the old version's uninstaller with --updated, and the new installer
; then stores its own copy. ${isUpdated} skips this then. The folder is derived from electron-builder's own
; define, so a build under another package name (scripts/update-recon.mjs) removes its own folder.
;
; M45e. "Add to your browser" (src/main/browser/BrowserSetup.ts) writes two registry keys and a folder in the data folder.
; A real uninstall removes them; the keys only when they are this app's own, since the update check installs a second app.
; An open browser keeps the bridge program in that folder running: the file named "leave" ends it within half a second.
;
; M47f. "Start Voice Agent with Windows" (src/main/loginItem.ts) is one value under the app's own name, on by default. A real
; uninstall takes it away, with Task Manager's note of it, only when it starts the app in this folder. An update keeps it.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ReadRegStr $R9 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_PACKAGE_NAME}"
    StrLen $R8 '"$INSTDIR\'
    StrCpy $R9 $R9 $R8
    ${if} $R9 == '"$INSTDIR\'
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_PACKAGE_NAME}"
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${APP_PACKAGE_NAME}"
    ${endIf}
    ReadRegStr $R9 HKCU "Software\Google\Chrome\NativeMessagingHosts\io.github.voiceagent.browser" ""
    ${if} $R9 == "$APPDATA\${APP_PACKAGE_NAME}\browser\host.json"
      DeleteRegKey HKCU "Software\Google\Chrome\NativeMessagingHosts\io.github.voiceagent.browser"
    ${endIf}
    ReadRegStr $R9 HKCU "Software\Microsoft\Edge\NativeMessagingHosts\io.github.voiceagent.browser" ""
    ${if} $R9 == "$APPDATA\${APP_PACKAGE_NAME}\browser\host.json"
      DeleteRegKey HKCU "Software\Microsoft\Edge\NativeMessagingHosts\io.github.voiceagent.browser"
    ${endIf}
    ${if} ${FileExists} "$APPDATA\${APP_PACKAGE_NAME}\browser\*.*"
      Delete "$APPDATA\${APP_PACKAGE_NAME}\browser\host.json"
      FileOpen $R9 "$APPDATA\${APP_PACKAGE_NAME}\browser\leave" w
      FileClose $R9
      Sleep 1500
      RMDir /r "$APPDATA\${APP_PACKAGE_NAME}\browser"
    ${endIf}
    ${StdUtils.GetParentPath} $R9 "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
    ${if} $R9 != ""
    ${andIf} $R9 != "$LOCALAPPDATA"
      RMDir /r "$R9"
    ${endIf}
  ${endIf}
!macroend

; ---------------------------------------------------------------------------------------------------------------
; M42 (for SignPath, whose terms ask that software sending data to a service the user didn't choose "display this
; policy during installation" and offer "installation options to disable these functions"). The one such thing
; is crash reports, to Sentry. So a first install shows two pages after the welcome:
;
;   Privacy        PRIVACY.md as plain text (build/privacy.txt, made by scripts/installer-privacy.mjs; electron-
;                  builder's own license page, named Privacy, with Next where "I Agree" would be)
;   Crash reports  a "Send crash reports" box, ticked (on by default, Sejal's M42b call)
;
; Unticked, or a silent install run with /CRASHREPORTS=0, writes ONE file into the app's data folder,
; crash-reports-off-at-install, and the app's first start moves that choice into crash-state.json
; (src/main/recovery/CrashStore.ts, INSTALL_OFF_FILE; while the file is there, reports are off). A ticked box
; writes nothing: the installer can only turn reports off, so installing again never turns them back on.
;
; An update (electron-updater runs the new installer with --updated /S) shows neither page and writes nothing.
; Everything here is the installer's own: the uninstaller is built from this file too, and skips it.
!ifndef BUILD_UNINSTALLER
  !include LogicLib.nsh
  !include FileFunc.nsh
  !include nsDialogs.nsh

  Var crashReportsOff ; "1": unticked, or /CRASHREPORTS=0. Empty until then, which writes nothing.
  Var crashReportsBox
  Var crashReportsArgs
  Var crashReportsOpt

  !macro customInit
    ${GetParameters} $crashReportsArgs
    ClearErrors
    ${GetOptions} $crashReportsArgs "/CRASHREPORTS=" $crashReportsOpt
    ${ifNot} ${Errors}
    ${andIf} $crashReportsOpt == "0"
      StrCpy $crashReportsOff "1"
    ${endIf}
  !macroend

  ; electron-builder inserts this only when no license is configured for it (there is none), after the welcome
  ; page and behind its own "skip when updating".
  !macro licensePage
    !define MUI_PAGE_HEADER_TEXT "Privacy"
    !define MUI_PAGE_HEADER_SUBTEXT "What Voice Agent sends, and to whom."
    !define MUI_LICENSEPAGE_TEXT_TOP "Voice Agent's privacy policy. Scroll to read all of it."
    !define MUI_LICENSEPAGE_TEXT_BOTTOM "On the next page you can turn crash reports off."
    !define MUI_LICENSEPAGE_BUTTON "$(^NextBtn)"
    !insertmacro MUI_PAGE_LICENSE "${BUILD_RESOURCES_DIR}\privacy.txt"
  !macroend

  ; Functions inside the macro: they use ${isUpdated}, which electron-builder defines after this file is read.
  !macro customPageAfterChangeDir
    Page custom crashReportsShow crashReportsLeave

    Function crashReportsShow
      ${if} ${isUpdated}
        Abort
      ${endIf}
      !insertmacro MUI_HEADER_TEXT "Crash reports" "You can change this later in Settings."
      nsDialogs::Create 1018
      Pop $0
      ${if} $0 == error
        Abort
      ${endIf}
      ${NSD_CreateLabel} 0 0 100% 54u "When Voice Agent breaks, it can send its developer a short report: what stopped, the kind of error and where in the app's own code, and the version numbers. Never what you said or typed, your keys, your files or your screen. It goes to Sentry, as the Privacy page says."
      Pop $0
      ${NSD_CreateCheckbox} 0 62u 100% 12u "&Send crash reports when Voice Agent breaks"
      Pop $crashReportsBox
      ${if} $crashReportsOff == "1"
        ${NSD_Uncheck} $crashReportsBox
      ${else}
        ${NSD_Check} $crashReportsBox
      ${endIf}
      ${NSD_CreateLabel} 0 84u 100% 24u "To change it later: Settings, Voice and privacy, Send crash reports."
      Pop $0
      nsDialogs::Show
    FunctionEnd

    Function crashReportsLeave
      ${NSD_GetState} $crashReportsBox $0
      ${if} $0 == ${BST_CHECKED}
        StrCpy $crashReportsOff ""
      ${else}
        StrCpy $crashReportsOff "1"
      ${endIf}
    FunctionEnd
  !macroend

  !macro customInstall
    ${ifNot} ${isUpdated}
    ${andIf} $crashReportsOff == "1"
      Push $0
      CreateDirectory "$APPDATA\${APP_PACKAGE_NAME}"
      FileOpen $0 "$APPDATA\${APP_PACKAGE_NAME}\crash-reports-off-at-install" w
      FileWrite $0 "Send crash reports was turned off in the installer.$\r$\n"
      FileClose $0
      Pop $0
    ${endIf}
  !macroend
!endif
