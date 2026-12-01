"""Метка версии в адресах файлов приложения (запускается при выкладке на GitHub).

Зачем: Telegram на телефоне держит старые файлы приложения в кэше. Если у каждого
выпуска свои адреса (app.js?v=1a2b3c), телефон обязан скачать новые.
Плюс пишется version.json: открытое приложение сверяет с ним свою версию и,
если она устарела, перезагружается само.

Запуск: python tools/cache_bust.py <папка app> <версия>
Меняет файлы в указанной папке (на сервере выкладки, не в репозитории).
"""
import json
import re
import sys
from pathlib import Path


def bust(app_dir, version):
    app = Path(app_dir)
    v = re.sub(r"[^A-Za-z0-9._-]", "", version)[:20]
    # import ... from './x.js'  →  './x.js?v=...'  (одинаково во всех модулях)
    for js in (app / "js").glob("*.js"):
        text = js.read_text(encoding="utf-8")
        text = re.sub(r"""(from\s+['"]\./[\w-]+\.js)(['"])""", rf"\1?v={v}\2", text)
        js.write_text(text, encoding="utf-8")
    index = app / "index.html"
    html = index.read_text(encoding="utf-8")
    html = html.replace('src="js/app.js"', f'src="js/app.js?v={v}"')
    html = html.replace('href="css/style.css"', f'href="css/style.css?v={v}"')
    html = html.replace("__BUILD__", v)
    index.write_text(html, encoding="utf-8")
    (app / "version.json").write_text(json.dumps({"build": v}), encoding="utf-8")
    return v


if __name__ == "__main__":
    print("Версия сборки:", bust(sys.argv[1], sys.argv[2]))
