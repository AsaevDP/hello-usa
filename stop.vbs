' Hello USA — остановить локальный сервер проверки (порт 8870).
' Гасит только процесс python http.server на этом порту, ничего другого не трогает.
Option Explicit
Dim sh, code
Set sh = CreateObject("WScript.Shell")
code = sh.Run("powershell -NoProfile -WindowStyle Hidden -Command ""$p = Get-NetTCPConnection -State Listen -LocalPort 8870 -ErrorAction SilentlyContinue | Select-Object -First 1; if (-not $p) { exit 2 }; $proc = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $p.OwningProcess); if ($proc.CommandLine -notmatch 'http.server') { exit 3 }; Stop-Process -Id $p.OwningProcess -Force; exit 0""", 0, True)
If code = 0 Then
  MsgBox "Сервер Hello USA остановлен.", 64, "Hello USA"
ElseIf code = 2 Then
  MsgBox "Сервер Hello USA и так не запущен.", 64, "Hello USA"
Else
  MsgBox "Порт 8870 занят другой программой, её не трогаю.", 48, "Hello USA"
End If
