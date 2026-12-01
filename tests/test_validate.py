"""Проверяем, что валидатор базы действительно ловит ошибки.
Запуск: python -m unittest discover -s tests -p "test_*.py"
"""
import copy
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
from content_lib import load_sources, validate  # noqa: E402


class ValidateTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.base = load_sources()

    def errors_after(self, change):
        c = copy.deepcopy(self.base)
        change(c)
        return validate(c)[0]

    def test_real_base_is_clean(self):
        self.assertEqual(validate(self.base)[0], [])

    def test_duplicate_phrase(self):
        errs = self.errors_after(lambda c: c["items"].append(copy.deepcopy(c["items"][150])))
        self.assertTrue(any("повтор" in e for e in errs))

    def test_empty_field(self):
        errs = self.errors_after(lambda c: c["items"][200].update(ru=""))
        self.assertTrue(any("пустое поле 'ru'" in e for e in errs))

    def test_unknown_level_and_topic(self):
        errs = self.errors_after(lambda c: c["items"][120].update(level="C1", topic="cars"))
        self.assertTrue(any("неизвестный уровень" in e for e in errs))
        self.assertTrue(any("неизвестная тема" in e for e in errs))

    def test_bad_grammar_task(self):
        def broken(c):
            q = next(q for q in c["why"][0]["q"] if q["type"] == "choose")
            q["prompt"] = "no blank here"
            q["wrong"].append(q["answer"])
        errs = self.errors_after(broken)
        self.assertTrue(any("нет пропуска" in e for e in errs))
        self.assertTrue(any("среди неверных" in e for e in errs))


if __name__ == "__main__":
    unittest.main()
