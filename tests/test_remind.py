"""Тесты напоминаний бота. Запуск: python -m unittest discover -s tests -p "test_*.py" """
import datetime as dt
import io
import json
import os
import re
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "bot"))
import remind  # noqa: E402

CONTENT = json.loads(remind.CONTENT.read_text(encoding="utf-8"))
UTC = dt.timezone.utc


class ScheduleTest(unittest.TestCase):
    def test_cron_lines_match_workflow(self):
        yml = (remind.ROOT / ".github" / "workflows" / "remind.yml").read_text(encoding="utf-8")
        in_yml = set(re.findall(r"cron: '([^']+)'", yml))
        self.assertEqual(in_yml, {line for line, _ in remind.cron_lines()})

    def test_winter_and_summer(self):
        winter = dt.datetime(2027, 1, 10, 7, 3, tzinfo=UTC)   # Киев UTC+2
        summer = dt.datetime(2027, 7, 10, 6, 3, tzinfo=UTC)   # Киев UTC+3
        self.assertEqual(remind.slot_for_schedule("0 7 * * *", winter), "morning")
        self.assertIsNone(remind.slot_for_schedule("0 6 * * *", winter), "летняя строка зимой молчит")
        self.assertEqual(remind.slot_for_schedule("0 6 * * *", summer), "morning")
        self.assertIsNone(remind.slot_for_schedule("0 7 * * *", summer), "зимняя строка летом молчит")
        self.assertEqual(remind.slot_for_schedule("30 18 * * *", winter), "evening")
        self.assertEqual(remind.slot_for_schedule("30 10 * * *", summer), "noon")

    def test_delayed_run_still_correct(self):
        # GitHub опоздал на 40 минут — слот определяется по строке cron, а не по часам.
        late = dt.datetime(2027, 1, 10, 12, 10, tzinfo=UTC)
        self.assertEqual(remind.slot_for_schedule("30 11 * * *", late), "noon")

    def test_every_slot_fires_exactly_once_per_day(self):
        for when in (dt.datetime(2027, 1, 10, 12, tzinfo=UTC), dt.datetime(2027, 7, 10, 12, tzinfo=UTC)):
            fired = [remind.slot_for_schedule(line, when) for line, _ in remind.cron_lines()]
            self.assertEqual(sorted(f for f in fired if f), ["evening", "morning", "noon"])


class MessagesTest(unittest.TestCase):
    def test_all_slots_for_a_year(self):
        start = dt.datetime(2027, 1, 1, 12, tzinfo=UTC)
        for d in range(366):
            now = start + dt.timedelta(days=d)
            for slot in remind.SLOTS:
                for m in remind.build_messages(slot, CONTENT, now):
                    self.assertTrue(m["text"])
                    self.assertLessEqual(len(m["text"]), 1024, "подпись к голосовому не длиннее 1024")
                    if m["kind"] == "voice":
                        self.assertTrue(m["voice"].exists(), m["voice"].name)

    def test_word_of_day_changes_daily_without_quick_repeats(self):
        start = dt.datetime(2027, 3, 1, 12, tzinfo=UTC)
        words = [remind.pick(remind.word_pool(CONTENT), remind.day_index(start + dt.timedelta(days=d)), 42)["id"]
                 for d in range(60)]
        self.assertEqual(len(set(words)), 60)
        mots = [remind.pick(CONTENT["motivation"], remind.day_index(start + dt.timedelta(days=d)), 7)["id"]
                for d in range(60)]
        self.assertEqual(len(set(mots)), 60, "60 утренних фраз без повторов")


class PrivacyTest(unittest.TestCase):
    def test_log_never_shows_token_or_ids(self):
        env = {"BOT_TOKEN": "123:SECRET", "CHAT_IDS": "111111111,222222222"}

        def fail(*a, **k):
            raise remind.TelegramError("403 Forbidden: bot was blocked by the user 123:SECRET")

        out = io.StringIO()
        with mock.patch.dict(os.environ, env), mock.patch.object(remind, "send", fail), \
                mock.patch.object(sys, "argv", ["remind.py", "--slot", "evening"]), redirect_stdout(out):
            remind.main()
        log = out.getvalue()
        self.assertNotIn("SECRET", log)
        self.assertNotIn("111111111", log)
        self.assertNotIn("222222222", log)
        self.assertIn("№1", log)


if __name__ == "__main__":
    unittest.main()
