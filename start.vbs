' Hello USA — открыть приложение на этом компьютере (для проверки).
' Запускает маленький веб-сервер без окна на порту 8870 и открывает браузер.
' На телефоне приложение работает с GitHub Pages, этот сервер для него не нужен.
Option Explicit
Dim sh, fso, root, port, url
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
port = "8870"
url = "http://127.0.0.1:" & port & "/"

' Уже запущен? Тогда просто открываем браузер (второй сервер не плодим).
If sh.Run("powershell -NoProfile -WindowStyle Hidden -Command ""if (Get-NetTCPConnection -State Listen -LocalPort " & port & " -ErrorAction SilentlyContinue) { exit 1 } else { exit 0 }""", 0, True) = 0 Then
  sh.CurrentDirectory = root
  sh.Run "pythonw -m http.server " & port & " --bind 127.0.0.1 --directory app", 0, False
  WScript.Sleep 1200
End If
sh.Run url
