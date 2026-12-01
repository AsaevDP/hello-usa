"""Напоминания Hello USA в Telegram: утро / обед / вечер.

Запускается по расписанию на серверах GitHub (.github/workflows/remind.yml),
компьютер не нужен. Пишет от имени бота тем, чьи Telegram ID лежат в секретах.

Секреты (Settings → Secrets and variables → Actions):
  BOT_TOKEN — токен бота от @BotFather
  CHAT_IDS  — Telegram ID через запятую (видны в Профиле приложения)

Локальная проверка без отправки:  python bot/remind.py --slot morning --dry-run
Только стандартная библиотека Python — ничего устанавливать не нужно.

ВАЖНО: журнал GitHub Actions публичный, поэтому скрипт никогда не печатает
ни токен, ни ID получателей.
"""
import argparse
import datetime as dt
import html
import json
import os
import random
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from zoneinfo import ZoneInfo

sys.stdout.reconfigure(encoding="utf-8")

# ---------------------------------------------------------------- настройки
# После переезда: поменять TZ (например, "America/New_York") и обновить строки cron
# в .github/workflows/remind.yml — их печатает:  python bot/remind.py --print-cron
TZ = "Europe/Kyiv"
SLOTS = {"morning": "09:00", "noon": "13:30", "evening": "20:30"}
APP_URL = "https://asaevdp.github.io/hello-usa/"

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "app" / "data" / "content.json"
AUDIO = ROOT / "app" / "audio"

# Вечерние сообщения «от подруги»: по-английски, перевод под спойлером.
EVENING = [
    ("Hey! How was your day? Did you get a chance to practice your English?", "Привет! Как прошёл день? Удалось попрактиковать английский?"),
    ("Hi there! Long day? Just five minutes of English and then relax. Deal?", "Привет! Долгий день? Всего пять минут английского — и отдыхай. Договорились?"),
    ("Evening! Don't let your streak die today. I'm watching you!", "Добрый вечер! Не дай сегодня серии прерваться. Я слежу!"),
    ("Hey, what's up? Quick lesson before Netflix?", "Привет, как дела? Быстрый урок перед Netflix?"),
    ("Hi! I just finished dinner. What did you have? Tell me in English!", "Привет! Я только что поужинала. А ты что ел? Расскажи по-английски!"),
    ("Good evening! You did so well this week. Let's keep it going tonight.", "Добрый вечер! Ты так хорошо поработал на этой неделе. Давай продолжим сегодня."),
    ("Hey you! Tired? Me too. But a short lesson always makes me feel better.", "Эй! Устал? Я тоже. Но короткий урок всегда поднимает мне настроение."),
    ("Hi! Did anything funny happen today? Try to describe it in English.", "Привет! Случилось сегодня что-нибудь смешное? Попробуй описать это по-английски."),
    ("Evening check-in! Have you opened the app today? Five minutes is enough.", "Вечерняя проверка! Ты сегодня открывал приложение? Пяти минут хватит."),
    ("Hey! Your future neighbors will be so impressed. One more lesson tonight?", "Привет! Твои будущие соседи будут впечатлены. Ещё один урок сегодня?"),
    ("Hi! I'm about to go to bed. Don't forget your English before you do!", "Привет! Я скоро спать. Не забудь про английский перед сном!"),
    ("Hey! Remember: a little every day beats a lot once a week.", "Привет! Помни: понемногу каждый день лучше, чем много раз в неделю."),
    ("Good evening! What was the best part of your day?", "Добрый вечер! Что было лучшим за сегодня?"),
    ("Hi! Repeat after me: I'm getting better every day. Now go prove it!", "Привет! Повторяй за мной: с каждым днём у меня получается лучше. А теперь докажи!"),
    ("Hey! Quick review of your cards before bed? Your brain will thank you.", "Привет! Быстро повторить карточки перед сном? Мозг скажет спасибо."),
    ("Evening! Did you study together today? It's way more fun as a team.", "Добрый вечер! Вы сегодня занимались вместе? Командой гораздо веселее."),
    ("Hi! No pressure, but your streak misses you.", "Привет! Без давления, но твоя серия по тебе скучает."),
    ("Hey! Tomorrow you'll be glad you studied tonight.", "Привет! Завтра ты будешь рад, что позанимался сегодня вечером."),
    ("Good evening! Chill music, a cup of tea, and one English lesson. Perfect night!", "Добрый вечер! Спокойная музыка, чашка чая и один урок английского. Идеальный вечер!"),
    ("Hi! Sleep well tonight. But first, a few words, okay?", "Привет! Спокойной ночи. Но сначала — пару слов, ладно?"),
]


# ---------------------------------------------------------------- время и слоты
def tz_offsets(year=None):
    """Смещения часового пояса от UTC зимой и летом, в минутах (у Киева +120 и +180)."""
    tz = ZoneInfo(TZ)
    year = year or dt.date.today().year
    offs = {int(dt.datetime(year, m, 15, 12, tzinfo=tz).utcoffset().total_seconds() // 60) for m in (1, 7)}
    return sorted(offs)


def utc_hm(local_hm, offset_min):
    h, m = map(int, local_hm.split(":"))
    total = (h * 60 + m - offset_min) % (24 * 60)
    return total // 60, total % 60


def cron_lines():
    """Строки расписания для GitHub (оно в UTC): по одной на зимнее и летнее время."""
    out = []
    for slot, hm in SLOTS.items():
        for off in tz_offsets():
            h, m = utc_hm(hm, off)
            out.append((f"{m} {h} * * *", slot))
    return out


def slot_for_schedule(schedule, now_utc):
    """Какой слот означает сработавшая строка cron, с учётом текущего перехода на летнее время.
    GitHub запускает обе строки (зимнюю и летнюю), лишняя ничего не отправляет."""
    try:
        m, h = (int(x) for x in schedule.split()[:2])
    except (ValueError, AttributeError):
        return None
    off = int(now_utc.astimezone(ZoneInfo(TZ)).utcoffset().total_seconds() // 60)
    for slot, hm in SLOTS.items():
        if utc_hm(hm, off) == (h, m):
            return slot
    return None


# ---------------------------------------------------------------- что отправить
def day_index(now_utc):
    return now_utc.astimezone(ZoneInfo(TZ)).date().toordinal()


def pick(seq, day, seed):
    """Предсказуемый выбор на день: свой перемешанный порядок, без повторов, пока список не кончится."""
    order = list(range(len(seq)))
    random.Random(seed).shuffle(order)
    return seq[order[day % len(seq)]]


def esc(s):
    return html.escape(s, quote=False)


def word_pool(content):
    return [x for x in content["items"] if x["topic"] != "core"]


def build_messages(slot, content, now_utc):
    """Список сообщений: {'kind': 'text'|'voice', 'text', 'voice'(путь)}."""
    day = day_index(now_utc)
    if slot == "morning":
        mot = pick(content["motivation"], day, 7)
        word = pick(word_pool(content), day, 42)
        ex = word["ex"][0]
        return [
            {"kind": "voice", "voice": AUDIO / f"{mot['audio']}.mp3",
             "text": f"☀️ <b>Доброе утро!</b> Послушай и попробуй понять на слух 🎧\n\n"
                     f"Что она сказала: <tg-spoiler>{esc(mot['en'])}</tg-spoiler>\n"
                     f"Перевод: <tg-spoiler>{esc(mot['ru'])}</tg-spoiler>"},
            {"kind": "voice", "voice": AUDIO / f"{ex['audio']}.mp3",
             "text": f"📌 <b>Слово дня</b> · {word['level']}\n\n"
                     f"<b>{esc(word['en'])}</b> — {esc(word['ru'])}\n"
                     + (f"<code>{esc(word['ipa'])}</code>\n" if word.get("ipa") else "") + "\n"
                     f""
                     f"<i>{esc(ex['en'])}</i>\n<tg-spoiler>{esc(ex['ru'])}</tg-spoiler>",
             "button": True},
        ]
    if slot == "noon":
        if day % 2 == 0:
            item = pick(word_pool(content), day + 1, 99)  # не совпадает со словом дня
            ex = item["ex"][0]
            text = (f"🧠 <b>Вопрос дня</b>\n\nКак сказать по-английски: <b>«{esc(item['ru'])}»</b>?\n\n"
                    f"Подумай и проверь себя 👇\n<tg-spoiler>{esc(item['en'])}\n{esc(ex['en'])}</tg-spoiler>")
        else:
            qs = [(w, q) for w in content["why"] for q in w["q"] if q["type"] == "choose"]
            w, q = pick(qs, day, 5)
            opts = [q["answer"], *q["wrong"]]
            random.Random(day).shuffle(opts)
            text = (f"🧠 <b>Вопрос дня</b>: вставь пропуск\n\n<b>{esc(q['prompt'])}</b>\n"
                    f"Варианты: {' / '.join(esc(o) for o in opts)}\n\n"
                    f"Ответ 👇\n<tg-spoiler>{esc(q['answer'])}" + (f" — {esc(q['ru'])}" if q.get("ru") else "")
                    + f"</tg-spoiler>\n\n💡 Тема: {esc(w['title'])}")
        return [{"kind": "text", "text": text, "button": True}]
    if slot == "evening":
        en, ru = pick(EVENING, day, 3)
        return [{"kind": "text", "button": True,
                 "text": f"🌙 {esc(en)}\n<tg-spoiler>{esc(ru)}</tg-spoiler>\n\n"
                         f"🔥 Если ещё не занимался сегодня — 5 минут, и серия сохранится."}]
    raise ValueError(f"неизвестный слот: {slot}")


# ---------------------------------------------------------------- отправка в Telegram
class TelegramError(Exception):
    pass


def keyboard():
    return {"inline_keyboard": [[{"text": "📚 Учиться", "web_app": {"url": APP_URL}}]]}


def api(token, method, fields, files=None):
    url = f"https://api.telegram.org/bot{token}/{method}"
    if files:
        boundary = uuid.uuid4().hex
        body = b""
        for k, v in fields.items():
            body += f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode()
        for k, path in files.items():
            body += (f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"; filename=\"{path.name}\"\r\n"
                     f"Content-Type: audio/mpeg\r\n\r\n").encode() + path.read_bytes() + b"\r\n"
        body += f"--{boundary}--\r\n".encode()
        req = urllib.request.Request(url, body, {"Content-Type": f"multipart/form-data; boundary={boundary}"})
    else:
        req = urllib.request.Request(url, json.dumps(fields).encode(), {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        try:
            desc = json.loads(e.read()).get("description", "")
        except ValueError:
            desc = ""
        raise TelegramError(f"{e.code} {desc}") from None
    except urllib.error.URLError as e:
        raise TelegramError(f"сеть: {e.reason}") from None


def send(token, chat_id, msg):
    markup = json.dumps(keyboard()) if msg.get("button") else None
    if msg["kind"] == "voice" and msg["voice"].exists():
        fields = {"chat_id": chat_id, "caption": msg["text"], "parse_mode": "HTML"}
        if markup:
            fields["reply_markup"] = markup
        return api(token, "sendVoice", fields, {"voice": msg["voice"]})
    fields = {"chat_id": chat_id, "text": msg["text"], "parse_mode": "HTML", "link_preview_options": {"is_disabled": True}}
    if markup:
        fields["reply_markup"] = keyboard()
    return api(token, "sendMessage", fields)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--slot", choices=list(SLOTS), help="какой слот отправить (для ручного запуска)")
    ap.add_argument("--schedule", default="", help="строка cron, которая сработала (передаёт GitHub)")
    ap.add_argument("--dry-run", action="store_true", help="показать сообщения, ничего не отправлять")
    ap.add_argument("--print-cron", action="store_true", help="напечатать строки расписания для remind.yml")
    args = ap.parse_args()

    if args.print_cron:
        for line, slot in cron_lines():
            print(f"    - cron: '{line}'   # {slot} {SLOTS[slot]} ({TZ})")
        return 0

    now = dt.datetime.now(dt.timezone.utc)
    slot = args.slot or slot_for_schedule(args.schedule, now)
    if not slot:
        print("Эта строка расписания — для другого сезона (летнее/зимнее время). Пропускаю.")
        return 0

    content = json.loads(CONTENT.read_text(encoding="utf-8"))
    messages = build_messages(slot, content, now)

    if args.dry_run:
        print(f"[проба] слот {slot} ({SLOTS[slot]} {TZ}):")
        for m in messages:
            print(f"--- {m['kind']}" + (f" ({m['voice'].name})" if m["kind"] == "voice" else ""))
            print(m["text"])
        return 0

    token = os.environ.get("BOT_TOKEN", "").strip()
    chats = [c.strip() for c in os.environ.get("CHAT_IDS", "").split(",") if c.strip()]
    if not token or not chats:
        print("Не заданы секреты BOT_TOKEN и/или CHAT_IDS — см. docs/SETUP.md, раздел «Напоминания».")
        return 1

    failed = 0
    for n, chat in enumerate(chats, 1):
        for m in messages:
            try:
                send(token, chat, m)
            except TelegramError as e:
                failed += 1
                # Ни ID, ни токен в журнал не пишем: журнал публичный.
                print(f"Получатель №{n}: ошибка {str(e).replace(token, '***')}")
                break
    print(f"Слот {slot}: отправлено получателям: {len(chats) - failed} из {len(chats)}.")
    return 1 if failed == len(chats) else 0


if __name__ == "__main__":
    sys.exit(main())
