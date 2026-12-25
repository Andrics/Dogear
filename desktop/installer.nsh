; Lets people choose the folder. electron-builder's own folder page isn't used, because it
; accepts any path with "Dogear" somewhere in it, and uninstalling erases the whole folder.

; Without this, a page asks whether to install for everyone, which needs an administrator.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro customPageAfterChangeDir
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE checkFolder
  !insertmacro MUI_PAGE_DIRECTORY
  ; The page after this one, which installs. NSIS sets the folder to what was typed once
  ; checkFolder is done, so the name has to be added again there.
  !define MUI_PAGE_CUSTOMFUNCTION_PRE useOwnFolder

  ; The program always gets a folder of its own, called Dogear.
  Function useOwnFolder
    ${GetFileName} "$INSTDIR" $0
    ${If} $0 != "${PRODUCT_FILENAME}"
      StrCpy $0 "$INSTDIR" 1 -1
      ${If} $0 == "\"
        StrCpy $INSTDIR "$INSTDIR" -1
      ${EndIf}
      StrCpy $INSTDIR "$INSTDIR\${PRODUCT_FILENAME}"
    ${EndIf}
  FunctionEnd

  ; Aborting stays on the page.
  Function checkFolder
    Call useOwnFolder

    ${DirState} "$INSTDIR" $0
    ${If} $0 == 1
    ${AndIfNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      MessageBox MB_OK|MB_ICONEXCLAMATION "There are already other files in $INSTDIR. Please choose another folder."
      Abort
    ${EndIf}

    ClearErrors
    CreateDirectory "$INSTDIR"
    GetTempFileName $0 "$INSTDIR"
    ${If} ${Errors}
      MessageBox MB_OK|MB_ICONEXCLAMATION "Windows doesn't allow installing in $INSTDIR. Please choose another folder."
      Abort
    ${EndIf}
    Delete "$0"
    RMDir "$INSTDIR"
  FunctionEnd
!macroend

; electron-builder keeps a copy of the whole installer on the system drive for its own updater.
; Dogear has a smaller one, in updates.js, that doesn't need it.
!macro customInstall
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  ${GetParent} "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}" $0
  RMDir "$0"
!macroend
