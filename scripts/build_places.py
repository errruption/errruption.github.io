#!/usr/bin/env python3
"""Сборка справочника IATA (города, аэропорты, страны) для статического сайта.

Тянет открытые справочники Travelpayouts, склеивает город/аэропорт в одну
подпись с кодом и пишет site/places.json. Секретов не требует.
"""

from __future__ import annotations

import difflib
import json
import re
import sys
import urllib.request
from collections import defaultdict
from pathlib import Path

PLACES = {
    "airports": "https://api.travelpayouts.com/data/ru/airports.json",
    "cities": "https://api.travelpayouts.com/data/ru/cities.json",
    "countries": "https://api.travelpayouts.com/data/ru/countries.json",
}

# Имена ближе этого порога — варианты транслитерации («Вильгельмина» /
# «Вихелмина»), а не отдельное название аэропорта.
SAME_NAME_RATIO = 0.8
_TRAILING_GROUP = re.compile(r"^(?P<bare>.+?)\s*\((?P<group>[^()]*)\)\s*$")
_ANY_GROUP = re.compile(r"\s*\([^()]*\)")

# Кириллица → латиница для сравнения имён: «Пермь» ≈ «Perm», но при этом
# «Гейнсвилл» не путается с «Lee Gilmer Memorial».
_TRANSLIT = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e",
    "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
    "ф": "f", "х": "h", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "sch",
    "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
}


def _fetch_json(url: str) -> list[dict]:
    req = urllib.request.Request(url, headers={"User-Agent": "errruption/1.0"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        return json.loads(resp.read().decode("utf8"))


def _code(item: dict) -> str:
    """Код IATA: три латинские буквы. Мусор вроде кириллического «БГГ» — мимо."""
    code = str(item.get("code") or "").strip().upper()
    if len(code) == 3 and code.isascii() and code.isalpha():
        return code
    return ""


def _text(item: dict) -> str:
    """Имя из /ru/ справочника: ru → name → en.

    У городов русское имя часто лежит в `name` (у PEE «Пермь» только там, а в
    переводах — «Perm»), поэтому `name` идёт до `en`.
    """
    translations = item.get("name_translations") or {}
    for value in (translations.get("ru"), item.get("name"), translations.get("en")):
        value = (value or "").strip()
        if value:
            return value
    return ""


def _place_name(item: dict) -> str:
    """Имя записи; если имени нет совсем — сам код, чтобы не было пустых label."""
    return _text(item) or _code(item) or str(item.get("code") or "").strip()


def _translit(text: str) -> str:
    return "".join(_TRANSLIT.get(ch, ch) for ch in text.lower().replace("ё", "е"))


def _norm(text: str) -> str:
    return re.sub(r"[^0-9a-z]", "", _translit(text))


def _same_place(left: str, right: str) -> bool:
    """Это одно и то же название, записанное иначе (транслит, опечатка)?"""
    a, b = _norm(left), _norm(right)
    if not a or not b or a == b:
        return True
    return difflib.SequenceMatcher(None, a, b).ratio() >= SAME_NAME_RATIO


def _clean_alias(text: str) -> str:
    """Убирает вложенные скобки: «Иль-Ар (Ваала)» → «Иль-Ар»."""
    return _ANY_GROUP.sub("", text).strip()


def _split_name(name: str) -> tuple[str, list[str]]:
    """«Кашгар (Каши)» → «Кашгар» и уточнение «Каши» отдельным токеном.

    Так в данных уже есть пояснения; они не должны давать вторые скобки.
    """
    match = _TRAILING_GROUP.match(name)
    if match:
        bare, group = match["bare"].strip(), match["group"].strip()
        if bare and group:
            return bare, [group]
    return name, []


def _collect(cities: list[dict], airports: list[dict]) -> dict[str, dict]:
    """Один код — одна запись: город приоритетнее, имя аэропорта идёт в алиас."""
    def entry(item: dict) -> dict:
        name, tokens = _split_name(_place_name(item))
        return {
            "code": _code(item),
            "name": name,
            "tokens": tokens,
            "country": str(item.get("country_code") or "").upper(),
        }

    rows: dict[str, dict] = {}
    for city in cities:
        code = _code(city)
        if code and code not in rows:
            rows[code] = entry(city)

    aliased: set[str] = set()
    for airport in airports:
        code = _code(airport)
        if not code or airport.get("iata_type") not in (None, "airport"):
            continue
        row = rows.get(code)
        if row is None:
            rows[code] = entry(airport)
            continue
        if code in aliased:
            continue
        # PEE: город «Пермь» и аэропорт «Большое Савино» — один код.
        alias = _clean_alias(_split_name(_place_name(airport))[0])
        if not alias or _same_place(row["name"], alias):
            continue
        if any(_same_place(token, alias) for token in row["tokens"]):
            continue
        row["tokens"].append(alias)
        aliased.add(code)
    return rows


def _render(row: dict) -> str:
    tokens = row["tokens"]
    return f"{row['name']} ({', '.join(tokens)})" if tokens else row["name"]


def _add_tokens(rows: dict[str, dict], token_of, key=None, where=None) -> None:
    """Помечает совпавшие названия уточнением: сначала страной, потом кодом."""
    key = key or _render
    groups: dict[str, list[str]] = defaultdict(list)
    for code, row in rows.items():
        groups[key(row)].append(code)
    for codes in groups.values():
        if len(codes) < 2 or (where and not where([rows[c] for c in codes])):
            continue
        for code in codes:
            token = token_of(rows[code])
            if token and token not in rows[code]["tokens"]:
                rows[code]["tokens"].append(token)


def build_places_payload(
    cities: list[dict], airports: list[dict], countries: list[dict]
) -> list[list[str]]:
    """Справочник для селектов: `[[code, label], ...]` — формат читает app.js.

    label — город, в скобках уточнения через запятую, если без них одинаковые
    названия не различить:
    * алиас аэропорта, когда он называется иначе: «Пермь (Большое Савино)»;
    * страна, когда город с таким именем есть в разных странах:
      «Бирмингем (США)» / «Бирмингем (Великобритания)»;
    * код, когда совпало даже внутри одной страны: «Лондон (LON)».
    Уникальные названия остаются короткими: «Москва», «Санкт-Петербург (Пулково)».
    """
    country_names: dict[str, str] = {}
    for country in countries:
        code = str(country.get("code") or "").upper()
        if code:
            country_names[code] = _text(country) or code

    rows = _collect(cities, airports)
    for row in rows.values():
        row["country_name"] = country_names.get(row["country"], row["country"] or "?")

    # Страна — городам, чьё имя встречается в разных странах: «Бирмингем (США)».
    _add_tokens(
        rows,
        lambda row: row["country_name"],
        key=lambda row: row["name"],
        where=lambda group: len({row["country"] for row in group}) > 1,
    )
    # Код — тем, что остались неразличимыми в одной стране: «Лондон (LON)».
    _add_tokens(rows, lambda row: row["code"])

    return sorted(
        ([code, _render(row)] for code, row in rows.items()),
        key=lambda r: (r[1].casefold(), r[0]),
    )


def build_places(dest: Path) -> None:
    """Скачивает справочники IATA и пишет site/places.json."""
    rows = build_places_payload(
        _fetch_json(PLACES["cities"]),
        _fetch_json(PLACES["airports"]),
        _fetch_json(PLACES["countries"]),
    )
    payload = json.dumps({"places": rows}, ensure_ascii=False, separators=(",", ":"))
    (dest / "places.json").write_text(payload, encoding="utf8")
    empty = sum(1 for _, label in rows if not label.strip())
    print(f"[snapshot] справочник: {len(rows)} кодов без дублей, пустых: {empty}")


if __name__ == "__main__":
    out = Path(sys.argv[1] if len(sys.argv) > 1 else "site")
    out.mkdir(parents=True, exist_ok=True)
    build_places(out)
