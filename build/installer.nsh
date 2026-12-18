; Asciilands Desktop's additions to electron-builder's NSIS installer
; (package.json build.nsis.include).
;
; The one-click, per-user installer would install into
; %LOCALAPPDATA%\Programs\asciilands-desktop (the package name). This puts a
; first install into %LOCALAPPDATA%\Programs\Asciilands Desktop instead (the
; per-user Program Files: no admin prompt, now or for updates). An existing
; install keeps the folder it is in (electron-builder reads it from the
; registry before this runs).

!include "FileFunc.nsh"

!macro customInit
  ${if} $installMode == "CurrentUser"
  ${andIf} $PerUserInstallationFolder == ""
    ${GetParent} "$INSTDIR" $R9
    StrCpy $INSTDIR "$R9\${PRODUCT_FILENAME}"
  ${endIf}
!macroend

; Before installing or uninstalling, only this install's own running copy is
; closed: the processes whose exe is inside "$INSTDIR\" (with the backslash),
; never the installer or uninstaller itself (which may run from there).
; electron-builder's own check matches "$INSTDIR" as a plain prefix, so it
; would also close a copy of another app in a folder whose name starts the
; same (such as "...\Programs\Asciilands Desktop Experimental"); and the
; modloader build's exe has the same name as this one ("Asciilands Desktop.exe",
; docs/side-by-side.md). Otherwise the same steps as electron-builder's:
; asked first unless this is an update (which waits a moment for the app to
; quit by itself), then closed, checked again, and after a few tries the
; player is asked to close it. Without PowerShell (rare) the paths cannot be
; read, so it falls back to electron-builder's own way: by exe name, this
; Windows user's processes only.
!macro customCheckAppRunning
  !insertmacro IS_POWERSHELL_AVAILABLE
  ${if} ${isUpdated}
    Sleep 300
  ${endIf}
  StrCpy $R1 0
  asciiwraps_find:
  ${if} $IsPowerShellAvailable == 0
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "$$me = (Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId=' + $$PID)).ParentProcessId; if (@(Get-CimInstance -ClassName Win32_Process | ? {$$_.Path -and $$_.ProcessId -ne $$me -and $$_.Path.StartsWith('$INSTDIR\', 'OrdinalIgnoreCase')}).Count -gt 0) { exit 0 } else { exit 1 }"`
  ${else}
    nsExec::Exec `"$CmdPath" /C tasklist /FI "USERNAME eq %USERNAME%" /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
  ${endIf}
  Pop $R0
  ${if} $R0 == 0
    ${if} $R1 == 0
      ${if} ${isUpdated}
        Sleep 1000
      ${else}
        MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK asciiwraps_stop
        Quit
      ${endIf}
      asciiwraps_stop:
      DetailPrint "$(appClosing)"
    ${endIf}
    ${if} $IsPowerShellAvailable == 0
      nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "$$me = (Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId=' + $$PID)).ParentProcessId; Get-CimInstance -ClassName Win32_Process | ? {$$_.Path -and $$_.ProcessId -ne $$me -and $$_.Path.StartsWith('$INSTDIR\', 'OrdinalIgnoreCase')} | % { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"`
    ${else}
      nsExec::Exec `"$CmdPath" /C taskkill /F /IM "${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%"`
    ${endIf}
    Pop $R0
    Sleep 1000
    IntOp $R1 $R1 + 1
    ${if} $R1 < 4
      Goto asciiwraps_find
    ${endIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY asciiwraps_retry
    Quit
    asciiwraps_retry:
    StrCpy $R1 1
    Goto asciiwraps_find
  ${endIf}
!macroend
