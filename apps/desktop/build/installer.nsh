; electron-builder NSIS qo'shimchasi (build/installer.nsh avtomatik ulanadi).
; Ilova o'zi yozadigan avtoyuklash yozuvini (app.setLoginItemSettings, nomi = appId) o'chirishda
; tozalaymiz; avtomatik yangilanishda (eski versiya o'chirilganda) yozuv saqlanadi.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "uz.clubpass.admin"
  ${endIf}
!macroend
