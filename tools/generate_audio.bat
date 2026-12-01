@echo off
chcp 65001 >nul
rem Hello USA: озвучка всей базы (разовый запуск, ~5-10 минут, нужен интернет).
rem Окно показывает прогресс и закроется по нажатию любой клавиши.
cd /d "%~dp0.."
echo === Hello USA: озвучка ===
python -c "import edge_tts" 2>nul || (
  echo Устанавливаю модуль edge-tts (один раз)...
  python -m pip install --user --quiet edge-tts || goto :fail
)
python tools\generate_audio.py || goto :fail
echo.
echo Всё готово. Теперь эти файлы нужно залить на GitHub вместе с приложением.
pause
exit /b 0
:fail
echo.
echo Что-то пошло не так (см. сообщение выше). Проверь интернет и запусти ещё раз:
echo уже готовые файлы скрипт пропустит.
pause
exit /b 1
