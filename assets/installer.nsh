; NSIS uses APP_FILENAME to append a subdirectory when the directory page closes.
; Keep the existing installation directory when the visible product and EXE are renamed.
!define /redef APP_FILENAME "sdstudio-hyunnjg"

; keepShortcuts may rename or keep the previous .lnk without refreshing its icon.
!macro customInstall
  ${If} ${FileExists} "$newStartMenuLink"
    CreateShortCut "$newStartMenuLink" "$appExe" "" "$INSTDIR\resources\assets\icon.ico" 0 "" "" "${APP_DESCRIPTION}"
    WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
    System::Call 'shell32::SHChangeNotify(i 0x2000, i 0x5, w "$newStartMenuLink", p 0)'
  ${EndIf}
!macroend
