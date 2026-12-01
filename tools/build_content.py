"""Собрать базу: content/*.txt -> app/data/content.json (с проверкой).

Запуск: python tools/build_content.py
Если в базе ошибки, файл не перезаписывается.
"""
import sys

sys.stdout.reconfigure(encoding="utf-8")
from content_lib import OUT, load_sources, print_report, validate, write_json  # noqa: E402

if __name__ == "__main__":
    content = load_sources()
    errors, summary = validate(content)
    print_report(errors, summary, content)
    if errors:
        print("\ncontent.json НЕ обновлён: сначала исправь ошибки.")
        sys.exit(1)
    write_json(content)
    print(f"\nГотово: {OUT}")
