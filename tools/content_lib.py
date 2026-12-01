"""Общая логика базы Hello USA: разбор исходников content/*.txt и проверка.

Исходники пишутся простым текстом (их удобно править руками), а приложение
читает собранный файл app/data/content.json. Сборка: build_content.py.
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "content"
OUT = ROOT / "app" / "data" / "content.json"

LEVELS = ["A1", "A2", "B1", "B2"]

# Темы курса. id используется в именах файлов vocab_<id>.txt и в прогрессе.
TOPICS = [
    {"id": "core", "title": "Ядро: 100 главных слов", "icon": "star"},
    {"id": "smalltalk", "title": "Small talk и общение", "icon": "chat"},
    {"id": "docs", "title": "Документы и банк", "icon": "bank"},
    {"id": "housing", "title": "Аренда жилья", "icon": "home"},
    {"id": "work", "title": "Работа и собеседования", "icon": "work"},
    {"id": "daily", "title": "Быт и магазины", "icon": "cart"},
    # Особые блоки: идут в начале курса у всех, вперемешку с ядром.
    {"id": "known", "title": "Ты это уже знаешь", "icon": "gift"},
    {"id": "rescue", "title": "Как выкрутиться", "icon": "sos"},
    {"id": "formulas", "title": "Формулы: говори блоками", "icon": "puzzle"},
    {"id": "ipa", "title": "Как читать транскрипцию", "icon": "book"},
]
TOPIC_IDS = {t["id"] for t in TOPICS}


def slug(text, limit=40):
    """'How are you?' -> 'how_are_you'. Из этого строятся id и имена mp3."""
    s = re.sub(r"[^a-z0-9]+", "_", text.lower().replace("'", "")).strip("_")
    return s[:limit].rstrip("_")


def _lines(path):
    """Строки файла без пустых и комментариев (#), с номерами для ошибок."""
    for no, raw in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        line = raw.strip()
        if line and not line.startswith("#"):
            yield no, line


def _split(line, n_min, n_max, where):
    parts = [p.strip() for p in line.split("|")]
    if not (n_min <= len(parts) <= n_max):
        raise ValueError(f"{where}: ожидалось {n_min}-{n_max} полей через |, найдено {len(parts)}")
    return parts + [""] * (n_max - len(parts))


def parse_core(path):
    """core.txt: en | ru | пример1 | перевод1 | пример2 | перевод2"""
    items = []
    for no, line in _lines(path):
        en, ru, e1, r1, e2, r2 = _split(line, 4, 6, f"{path.name}:{no}")
        ex = [{"en": e1, "ru": r1}] + ([{"en": e2, "ru": r2}] if e2 else [])
        items.append({"id": "core_" + slug(en), "topic": "core", "level": "A1",
                      "en": en, "ru": ru, "ex": ex, "_where": f"{path.name}:{no}"})
    return items


def parse_vocab(path, topic):
    """vocab_<тема>.txt: уровень | en | ru | пример | перевод примера [| пример 2 | перевод 2]"""
    items = []
    for no, line in _lines(path):
        level, en, ru, e1, r1, e2, r2 = _split(line, 5, 7, f"{path.name}:{no}")
        ex = [{"en": e1, "ru": r1}] + ([{"en": e2, "ru": r2}] if e2 else [])
        items.append({"id": f"{topic}_{slug(en)}", "topic": topic, "level": level,
                      "en": en, "ru": ru, "ex": ex, "_where": f"{path.name}:{no}"})
    return items


def _blocks(path):
    """Файлы с блоками: строка '== ...' начинает новый блок."""
    block = None
    for no, line in _lines(path):
        if line.startswith("=="):
            if block:
                yield block
            block = {"head": line[2:].strip(), "no": no, "body": []}
        elif block is None:
            raise ValueError(f"{path.name}:{no}: текст до первого заголовка '=='")
        else:
            block["body"].append((no, line))
    if block:
        yield block


def parse_dialogues(path):
    """== тема | уровень | название по-русски
    A: English line | русский перевод"""
    out, counters = [], {}
    for b in _blocks(path):
        where = f"{path.name}:{b['no']}"
        topic, level, title = _split(b["head"], 3, 3, where)
        counters[topic] = counters.get(topic, 0) + 1
        did = f"dlg_{topic}_{counters[topic]}"
        lines = []
        for no, line in b["body"]:
            m = re.match(r"^([A-Z]):\s*(.+)$", line)
            if not m:
                raise ValueError(f"{path.name}:{no}: реплика должна начинаться с 'A:' или 'B:'")
            en, ru = _split(m.group(2), 2, 2, f"{path.name}:{no}")
            lines.append({"s": m.group(1), "en": en, "ru": ru})
        out.append({"id": did, "topic": topic, "level": level, "title": title,
                    "lines": lines, "_where": where})
    return out


def parse_why(path):
    """== id | уровень | заголовок
    key: суть в одну строку
    text: абзац объяснения (можно несколько строк text:)
    ex: English | пояснение
    q: choose | фраза с ___ | правильный | неверный1;неверный2 | перевод
    q: build | English sentence | перевод"""
    out = []
    for b in _blocks(path):
        where = f"{path.name}:{b['no']}"
        # 4-е поле (необязательно) — тема особого блока, иначе обычная «Почему так?» (why).
        wid, level, title, topic = _split(b["head"], 3, 4, where)
        card = {"id": "why_" + wid, "level": level, "title": title, "topic": topic or "why", "key": "",
                "text": [], "ex": [], "q": [], "_where": where}
        for no, line in b["body"]:
            w = f"{path.name}:{no}"
            tag, _, rest = line.partition(":")
            rest = rest.strip()
            if tag == "key":
                card["key"] = rest
            elif tag == "text":
                card["text"].append(rest)
            elif tag == "ex":
                en, ru = _split(rest, 2, 2, w)
                card["ex"].append({"en": en, "ru": ru})
            elif tag == "q":
                kind = rest.split("|")[0].strip()
                if kind == "choose":
                    _, prompt, ans, wrong, ru = _split(rest, 4, 5, w)
                    card["q"].append({"type": "choose", "prompt": prompt, "answer": ans,
                                      "wrong": [x.strip() for x in wrong.split(";") if x.strip()],
                                      "ru": ru})
                elif kind == "build":
                    _, sent, ru = _split(rest, 3, 3, w)
                    card["q"].append({"type": "build", "en": sent, "ru": ru})
                elif kind in ("listen", "read"):
                    # listen | слово | верная транскрипция | неверные;…  — послушай и выбери транскрипцию
                    # read   | /транскрипция/ | верное слово | неверные;…  — прочитай и выбери слово
                    _, prompt, ans, wrong = _split(rest, 4, 4, w)
                    card["q"].append({"type": kind, "prompt": prompt, "answer": ans,
                                      "wrong": [x.strip() for x in wrong.split(";") if x.strip()]})
                else:
                    raise ValueError(f"{w}: неизвестный тип задания '{kind}'")
            else:
                raise ValueError(f"{w}: неизвестная метка '{tag}' (ожидалось key/text/ex/q)")
        out.append(card)
    return out


def parse_motivation(path):
    """motivation.txt: English | перевод — утренние голосовые для бота."""
    out = []
    for no, line in _lines(path):
        en, ru = _split(line, 2, 2, f"{path.name}:{no}")
        out.append({"id": f"mot_{len(out) + 1}", "en": en, "ru": ru, "_where": f"{path.name}:{no}"})
    return out


def assign_audio(content):
    """Каждой английской фразе даём id озвучки = имя файла audio/<id>.mp3."""
    for it in content["items"]:
        it["audio"] = it["id"]
        for i, ex in enumerate(it["ex"]):
            ex["audio"] = f"{it['id']}_ex{i}"
    for d in content["dialogues"]:
        for i, ln in enumerate(d["lines"]):
            ln["audio"] = f"{d['id']}_l{i}"
    for w in content["why"]:
        for i, ex in enumerate(w["ex"]):
            ex["audio"] = f"{w['id']}_ex{i}"
        for i, q in enumerate(w["q"]):
            if q["type"] in ("listen", "read"):
                # озвучиваем само слово: в listen оно в prompt, в read — правильный ответ
                q["audio"] = f"{w['id']}_q{i}"
                q["say"] = q["prompt"] if q["type"] == "listen" else q["answer"]
    for m in content["motivation"]:
        m["audio"] = m["id"]


def load_sources():
    items = parse_core(SRC / "core.txt")
    for t in TOPICS:
        if t["id"] not in ("core", "ipa"):  # у блока «транскрипция» только карточки, без словаря
            items += parse_vocab(SRC / f"vocab_{t['id']}.txt", t["id"])
    content = {
        "version": 1,
        "levels": LEVELS,
        "topics": TOPICS,
        "items": items,
        "dialogues": parse_dialogues(SRC / "dialogues.txt"),
        "why": parse_why(SRC / "why.txt"),
        "motivation": parse_motivation(SRC / "motivation.txt"),
    }
    assign_audio(content)
    # Американская транскрипция к каждому слову/фразе (словарь CMU + ручные дополнения).
    from transcribe import add_ipa
    content["_ipa_missing"] = add_ipa(content)
    return content


# ---------------------------------------------------------------- проверка

def validate(content):
    """Возвращает (ошибки, сводка). Пустой список ошибок = база в порядке."""
    errors = []

    def err(where, msg):
        errors.append(f"{where}: {msg}")

    def need(obj, keys, where):
        for k in keys:
            if not str(obj.get(k, "")).strip():
                err(where, f"пустое поле '{k}'")

    seen_ids, seen_en = {}, {}
    for it in content["items"]:
        w = it.get("_where", it.get("id"))
        need(it, ["id", "en", "ru", "level", "topic"], w)
        if it["level"] not in LEVELS:
            err(w, f"неизвестный уровень '{it['level']}'")
        if it["topic"] not in TOPIC_IDS:
            err(w, f"неизвестная тема '{it['topic']}'")
        if it["id"] in seen_ids:
            err(w, f"повтор id '{it['id']}' (уже есть в {seen_ids[it['id']]})")
        seen_ids[it["id"]] = w
        key = it["en"].lower().strip(" .?!")
        if key in seen_en:
            err(w, f"повтор фразы '{it['en']}' (уже есть в {seen_en[key]})")
        seen_en[key] = w
        if not it["ex"]:
            err(w, "нет примера")
        if "ipa" in it and not it["ipa"]:
            err(w, "нет транскрипции (добавь слово в content/ipa_overrides.txt)")
        for ex in it["ex"]:
            need(ex, ["en", "ru"], w)

    dids = set()
    for d in content["dialogues"]:
        w = d.get("_where", d["id"])
        need(d, ["title", "level", "topic"], w)
        if d["level"] not in LEVELS:
            err(w, f"неизвестный уровень '{d['level']}'")
        if d["topic"] not in TOPIC_IDS - {"core"}:
            err(w, f"неизвестная тема '{d['topic']}'")
        if d["id"] in dids:
            err(w, f"повтор id '{d['id']}'")
        dids.add(d["id"])
        if len(d["lines"]) < 4:
            err(w, "в диалоге меньше 4 реплик")
        for ln in d["lines"]:
            need(ln, ["en", "ru"], w)

    wids = set()
    for c in content["why"]:
        w = c.get("_where", c["id"])
        need(c, ["title", "key", "level"], w)
        if c["level"] not in LEVELS:
            err(w, f"неизвестный уровень '{c['level']}'")
        if c.get("topic", "why") not in TOPIC_IDS | {"why"}:
            err(w, f"неизвестная тема карточки '{c.get('topic')}'")
        if c["id"] in wids:
            err(w, f"повтор id '{c['id']}'")
        wids.add(c["id"])
        if not c["text"]:
            err(w, "нет объяснения (text:)")
        if len(c["ex"]) < 2:
            err(w, "меньше 2 примеров (ex:)")
        if len(c["q"]) < 3:
            err(w, "меньше 3 заданий (q:)")
        for q in c["q"]:
            if q["type"] == "choose":
                if "___" not in q["prompt"]:
                    err(w, f"в задании нет пропуска ___: {q['prompt']}")
                if len(q["wrong"]) < 1:
                    err(w, f"нет неверных вариантов: {q['prompt']}")
                if q["answer"] in q["wrong"]:
                    err(w, f"правильный ответ среди неверных: {q['prompt']}")
            elif q["type"] in ("listen", "read"):
                if not q["wrong"]:
                    err(w, f"нет неверных вариантов: {q['prompt']}")
                if q["answer"] in q["wrong"]:
                    err(w, f"правильный ответ среди неверных: {q['prompt']}")
            elif len(q["en"].split()) < 3:
                err(w, f"слишком короткая фраза для сборки: {q['en']}")

    for word in content.get("_ipa_missing", []):
        err("транскрипция", f"слова «{word}» нет в словаре — добавь его в content/ipa_overrides.txt")

    seen_mot = set()
    for m in content.get("motivation", []):
        w = m.get("_where", m["id"])
        need(m, ["en", "ru"], w)
        if m["en"] in seen_mot:
            err(w, f"повтор утренней фразы: {m['en']}")
        seen_mot.add(m["en"])

    summary = {}
    for it in content["items"]:
        row = summary.setdefault(it["topic"], {lv: 0 for lv in LEVELS})
        if it["level"] in row:  # неизвестный уровень уже попал в ошибки выше
            row[it["level"]] += 1
    return errors, summary


def strip_private(content):
    """Убираем служебные поля (_where) перед записью для приложения."""
    def clean(x):
        if isinstance(x, dict):
            return {k: clean(v) for k, v in x.items() if not k.startswith("_")}
        if isinstance(x, list):
            return [clean(v) for v in x]
        return x
    return clean(content)


def print_report(errors, summary, content):
    print("Темы и уровни (слова и фразы):")
    print(f"  {'тема':<10} " + " ".join(f"{lv:>4}" for lv in LEVELS) + "  всего")
    total = 0
    for topic, row in summary.items():
        n = sum(row.values())
        total += n
        print(f"  {topic:<10} " + " ".join(f"{row[lv]:>4}" for lv in LEVELS) + f"  {n:>5}")
    print(f"  Всего единиц: {total}, диалогов: {len(content['dialogues'])}, "
          f"карточек «Почему так?»: {len(content['why'])}, "
          f"утренних фраз: {len(content.get('motivation', []))}")
    if errors:
        print(f"\nОШИБКИ ({len(errors)}):")
        for e in errors:
            print("  - " + e)
    else:
        print("\nОшибок нет.")


def write_json(content, path=OUT):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(strip_private(content), ensure_ascii=False, separators=(",", ":")),
                    encoding="utf-8")
