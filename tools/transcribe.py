"""Американская транскрипция (IPA) для слов и фраз базы.

Источник: CMU Pronouncing Dictionary (американское произношение, университет
Карнеги-Меллон). Его коды ARPAbet переводятся в привычные знаки IPA.
Слова, которых нет в словаре (сокращения, имена), берутся из content/ipa_overrides.txt.

Нужен модуль cmudict (только при сборке базы):  python -m pip install --user cmudict
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OVERRIDES = ROOT / "content" / "ipa_overrides.txt"

VOWELS = {
    "AA": "ɑ", "AE": "æ", "AO": "ɔ", "AW": "aʊ", "AY": "aɪ", "EH": "ɛ", "EY": "eɪ",
    "IH": "ɪ", "IY": "i", "OW": "oʊ", "OY": "ɔɪ", "UH": "ʊ", "UW": "u",
}
CONSONANTS = {
    "B": "b", "CH": "tʃ", "D": "d", "DH": "ð", "F": "f", "G": "g", "HH": "h", "JH": "dʒ",
    "K": "k", "L": "l", "M": "m", "N": "n", "NG": "ŋ", "P": "p", "R": "r", "S": "s",
    "SH": "ʃ", "T": "t", "TH": "θ", "V": "v", "W": "w", "Y": "j", "Z": "z", "ZH": "ʒ",
}
# Сочетания согласных, с которых может начинаться английский слог (для места знака ударения).
ONSETS = {
    "pl", "bl", "kl", "gl", "fl", "sl", "pr", "br", "tr", "dr", "kr", "gr", "fr", "θr", "ʃr",
    "tw", "dw", "kw", "sw", "sp", "st", "sk", "sm", "sn", "spl", "spr", "str", "skr", "skw",
    "pj", "bj", "kj", "fj", "mj", "vj", "hj",
}


def _vowel(code):
    base, stress = code[:-1], code[-1]
    if base == "AH":
        return "ə" if stress == "0" else "ʌ"
    if base == "ER":
        return "ɚ" if stress == "0" else "ɝ"
    return VOWELS[base]


def arpabet_to_ipa(phones):
    """['AH0','P','AA1','R','T','M','AH0','N','T'] -> 'əˈpɑrtmənt'"""
    units = []  # (ipa, is_vowel, stress)
    for p in phones:
        if p[-1].isdigit():
            units.append((_vowel(p), True, p[-1]))
        else:
            units.append((CONSONANTS[p], False, None))
    vowels = [u for u in units if u[1]]
    out = [u[0] for u in units]
    if len(vowels) > 1:  # у односложных слов ударение не ставят
        i = next((k for k, u in enumerate(units) if u[1] and u[2] == "1"), None)
        if i is not None:
            # отступаем назад на самое длинное допустимое начало слога
            j = i
            while j > 0 and not units[j - 1][1]:
                j -= 1
            cluster_start = j
            for s in range(cluster_start, i + 1):
                onset = "".join(u[0] for u in units[s:i])
                if s == i or len(units[s:i]) == 1 or onset in ONSETS:
                    cluster_start = s
                    break
            out.insert(cluster_start, "ˈ")
    return "".join(out)


def load_overrides():
    out = {}
    if OVERRIDES.exists():
        for line in OVERRIDES.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#"):
                word, _, ipa = line.partition("|")
                out[word.strip().lower()] = ipa.strip()
    return out


_DICT = None


def _cmu():
    global _DICT
    if _DICT is None:
        import cmudict
        _DICT = cmudict.dict()
    return _DICT


def tokens(text):
    """Слова фразы без знаков препинания и многоточий-заготовок."""
    text = text.replace("…", " ").replace("’", "'")
    return [t for t in re.findall(r"[A-Za-z0-9][A-Za-z0-9'().]*", text)]


def transcribe(text, overrides, missing):
    """IPA для фразы: каждое слово отдельно, через пробел. Ненайденные слова — в missing."""
    parts = []
    for raw in tokens(text):
        full = raw.lower().rstrip(".'")
        w = raw.lower().strip("().'")
        if full in overrides or w in overrides:  # «401(k)» проверяем целиком
            parts.append(overrides.get(full) or overrides[w])
            continue
        prons = _cmu().get(w)
        if not prons:
            missing.add(w)
            continue
        parts.append(arpabet_to_ipa(prons[0]))
    return "/" + " ".join(parts) + "/" if parts else ""


def add_ipa(content):
    """Добавляет поле ipa к каждому слову/фразе базы. Возвращает слова, которых нет нигде."""
    overrides = load_overrides()
    missing = set()
    for it in content["items"]:
        it["ipa"] = transcribe(it["en"], overrides, missing)
    return sorted(missing)
