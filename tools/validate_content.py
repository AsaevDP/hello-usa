"""Проверить уже собранный app/data/content.json (дубли, пустые поля, уровни, темы).

Запуск: python tools/validate_content.py
Код выхода 0 = всё в порядке, 1 = есть ошибки.
"""
import json
import sys

sys.stdout.reconfigure(encoding="utf-8")
from content_lib import OUT, print_report, validate  # noqa: E402

if __name__ == "__main__":
    content = json.loads(OUT.read_text(encoding="utf-8"))
    errors, summary = validate(content)
    print_report(errors, summary, content)
    sys.exit(1 if errors else 0)
