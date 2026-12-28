Unicode True
RequestExecutionLevel user
Name "Kiteway Lens"
OutFile "${OUTFILE}"
Icon "${ICON}"
SetCompressor /SOLID lzma
SetCompressorDictSize 8
VIProductVersion "${VERSION}.0"
VIAddVersionKey "CompanyName" "Kiteway Studio contributors"
VIAddVersionKey "ProductName" "Kiteway Lens"
VIAddVersionKey "FileDescription" "Kiteway Lens desktop AI assistant"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Kiteway Studio contributors"
!macro AppFiles
  File "${APP}\Kiteway Lens.exe"
  File "${APP}\Notices.txt"
  !ifdef LOADER
    File "${APP}\WebView2Loader.dll"
  !endif
!macroend

!ifdef PORTABLE
SilentInstall silent
Section
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  !insertmacro AppFiles
  ExecWait '"$PLUGINSDIR\Kiteway Lens.exe"' $0
  SetErrorLevel $0
SectionEnd
!else
!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\KitewayLensRust"
InstallDir "$LOCALAPPDATA\Programs\Kiteway Lens 2"
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
Section
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  !insertmacro AppFiles
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortCut "$SMPROGRAMS\Kiteway Lens 2.lnk" "$INSTDIR\Kiteway Lens.exe"
  WriteRegStr HKCU "${REGKEY}" "DisplayName" "Kiteway Lens 2"
  WriteRegStr HKCU "${REGKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${REGKEY}" "DisplayIcon" "$INSTDIR\Kiteway Lens.exe"
  WriteRegStr HKCU "${REGKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd
Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\Kiteway Lens 2.lnk"
  DeleteRegKey HKCU "${REGKEY}"
  Delete "$INSTDIR\Kiteway Lens.exe"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\Notices.txt"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
!endif
