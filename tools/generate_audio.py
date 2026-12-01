"""Озвучка базы Hello USA: делает mp3 для каждой английской фразы.

- Голос: нейросетевой американский (Microsoft Edge, бесплатно, нужен интернет).
- Идемпотентно: уже готовые файлы пропускает, делает только недостающие.
  Можно прервать (закрыть окно) и запустить снова — продолжит с того же места.
- Файлы от фраз, которых больше нет в базе, удаляет (их создавал сам скрипт).
- В конце пишет app/audio/index.json — список готовых записей для приложения.

Запуск: python tools/generate_audio.py            (или двойной клик generate_audio.bat)
        python tools/generate_audio.py --dry-run  (только посчитать, ничего не скачивая)
"""
import argparse
import asyncio
import json
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "app" / "data" / "content.json"
AUDIO = ROOT / "app" / "audio"
# «Отпечатки» текста каждой записи: если фразу в базе поправили, файл переозвучится.
HASHES = ROOT / "tools" / "audio_hashes.json"

VOICE_MAIN = "en-US-JennyNeural"  # слова, примеры, «Почему так?», реплики B
VOICE_A = "en-US-GuyNeural"       # реплики собеседника A в диалогах — другой голос
RATE = "-5%"                       # чуть медленнее обычного, для учёбы
PARALLEL = 6                       # сколько файлов качаем одновременно
MIN_BYTES = 1500                   # меньше — считаем файл битым и переделываем


def collect(content):
    """Все фразы для озвучки: {id: (текст, голос)}."""
    jobs = {}
    for it in content["items"]:
        jobs[it["audio"]] = (it["en"], VOICE_MAIN)
        for ex in it["ex"]:
            jobs[ex["audio"]] = (ex["en"], VOICE_MAIN)
    for d in content["dialogues"]:
        for ln in d["lines"]:
            jobs[ln["audio"]] = (ln["en"], VOICE_A if ln["s"] == "A" else VOICE_MAIN)
    for w in content["why"]:
        for ex in w["ex"]:
            jobs[ex["audio"]] = (ex["en"], VOICE_MAIN)
        for q in w["q"]:
            if q.get("audio"):  # задания «послушай / прочитай транскрипцию»
                jobs[q["audio"]] = (q["say"], VOICE_MAIN)
    for m in content.get("motivation", []):  # утренние голосовые бота — от «подруги»
        jobs[m["audio"]] = (m["en"], VOICE_MAIN)
    return jobs


def speakable(text):
    """Подготовка текста для диктора: «…» в шаблонах вроде 'My name is…' читается как пауза."""
    return text.replace("…", "...").replace(" / ", ", ")


def is_ready(path):
    return path.exists() and path.stat().st_size >= MIN_BYTES


def fingerprint(text, voice):
    import hashlib
    return hashlib.sha1(f"{voice}|{RATE}|{text}".encode("utf-8")).hexdigest()[:12]


def load_hashes():
    try:
        return json.loads(HASHES.read_text(encoding="utf-8-sig"))
    except (FileNotFoundError, ValueError):
        return {}


def save_hashes(hashes, jobs):
    clean = {aid: h for aid, h in sorted(hashes.items()) if aid in jobs}
    HASHES.write_text(json.dumps(clean, indent=0, ensure_ascii=False), encoding="utf-8")


async def make_one(edge_tts, aid, text, voice, sem, stats):
    path = AUDIO / f"{aid}.mp3"
    tmp = path.with_suffix(".part")
    async with sem:
        for attempt in range(3):
            try:
                await edge_tts.Communicate(speakable(text), voice, rate=RATE).save(str(tmp))
                if tmp.stat().st_size < MIN_BYTES:
                    raise RuntimeError("слишком маленький файл")
                tmp.replace(path)
                stats["hashes"][aid] = fingerprint(text, voice)
                stats["done"] += 1
                if stats["done"] % 25 == 0 or stats["done"] == stats["todo"]:
                    print(f"  готово {stats['done']} из {stats['todo']}")
                return
            except Exception as e:  # сеть моргнула — пробуем ещё раз
                tmp.unlink(missing_ok=True)
                if attempt == 2:
                    stats["failed"].append(f"{aid}: {e}")
                else:
                    await asyncio.sleep(2 * (attempt + 1))


def write_index(jobs):
    ready = sorted(aid for aid in jobs if is_ready(AUDIO / f"{aid}.mp3"))
    (AUDIO / "index.json").write_text(json.dumps(ready, separators=(",", ":")), encoding="utf-8")
    return ready


def cleanup(jobs):
    """Удаляем забытые .part и mp3 от фраз, которых больше нет в базе."""
    removed = 0
    for f in AUDIO.glob("*.part"):
        f.unlink()
    for f in AUDIO.glob("*.mp3"):
        if f.stem not in jobs:
            f.unlink()
            removed += 1
    return removed


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="только показать, сколько нужно сделать")
    args = ap.parse_args()

    content = json.loads(CONTENT.read_text(encoding="utf-8"))
    jobs = collect(content)
    AUDIO.mkdir(parents=True, exist_ok=True)
    removed = cleanup(jobs)
    hashes = load_hashes()
    todo, changed = {}, 0
    for aid, (text, voice) in jobs.items():
        fp = fingerprint(text, voice)
        if not is_ready(AUDIO / f"{aid}.mp3"):
            todo[aid] = (text, voice)
        elif aid not in hashes:
            hashes[aid] = fp  # файл сделан до появления отпечатков — считаем актуальным
        elif hashes[aid] != fp:
            todo[aid] = (text, voice)  # текст фразы изменился — переозвучиваем
            changed += 1

    print(f"Фраз в базе: {len(jobs)}. Уже озвучено: {len(jobs) - len(todo)}. Нужно сделать: {len(todo)}"
          + (f" (из них изменённых: {changed})" if changed else "") + ".")
    if removed:
        print(f"Удалено устаревших файлов: {removed}.")
    if args.dry_run or not todo:
        if not args.dry_run:
            save_hashes(hashes, jobs)
        ready = write_index(jobs)
        print(f"Список записей обновлён: {len(ready)} файлов.")
        return 0

    try:
        import edge_tts
    except ImportError:
        print("Не установлен модуль edge-tts. Установи: python -m pip install edge-tts")
        return 1

    stats = {"done": 0, "todo": len(todo), "failed": [], "hashes": hashes}
    sem = asyncio.Semaphore(PARALLEL)
    await asyncio.gather(*(make_one(edge_tts, aid, t, v, sem, stats) for aid, (t, v) in todo.items()))
    save_hashes(hashes, jobs)
    ready = write_index(jobs)
    size_mb = sum(f.stat().st_size for f in AUDIO.glob("*.mp3")) / 1024 / 1024

    print(f"\nГотово: {len(ready)} из {len(jobs)} фраз озвучено, папка audio занимает {size_mb:.1f} МБ.")
    if stats["failed"]:
        print(f"Не получилось: {len(stats['failed'])} (запусти ещё раз — доделает только их):")
        for line in stats["failed"][:10]:
            print("  - " + line)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
