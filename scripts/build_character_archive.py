#!/usr/bin/env python3
"""Convert the first Mirror Sea character DOCX into the runtime archive JSON."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

from docx import Document


CHARACTERS = [
    {"id": "lan_qingqiu", "name": "兰擎秋", "start": "MSA-C01", "basic_table": 3, "dialogue_table": 6},
    {"id": "lin_cang", "name": "林苍", "start": "MSA-C02", "basic_table": 13, "dialogue_table": 16},
    {"id": "xu_tuan", "name": "徐湍", "start": "MSA-C03", "basic_table": 23, "dialogue_table": 26},
    {"id": "karlie_bernadotte", "name": "卡尔利·贝尔纳多特", "start": "MSA-C04", "basic_table": 33, "dialogue_table": 36},
    {"id": "ji_fengzhi", "name": "季冯之", "start": "MSA-C05", "basic_table": 43, "dialogue_table": 46},
    {"id": "shiliu", "name": "石榴", "start": "MSA-C06", "basic_table": 53, "dialogue_table": 56},
    {"id": "thirty_seven", "name": "37", "start": "MSA-C07", "basic_table": 63, "dialogue_table": 66},
]

SECTION_RULES = [
    ("灵魂结构与能力分析", 13),
    ("档案资料一", 25),
    ("档案资料二", 50),
    ("档案资料三", 75),
    ("档案资料四", 100),
    ("最高权限观察记录", 100),
]


def clean(value: str) -> str:
    return re.sub(r"\s+", " ", value or "").strip()


def table_rows(table) -> list[list[str]]:
    return [[clean(cell.text) for cell in row.cells] for row in table.rows]


def basic_fields(table) -> list[dict[str, str]]:
    fields = []
    for row in table_rows(table):
        for offset in (0, 2):
            if len(row) > offset + 1 and row[offset]:
                fields.append({"label": row[offset], "value": row[offset + 1] or "未公开"})
    return fields


def ratings(table) -> list[dict[str, str]]:
    rows = table_rows(table)
    return [
        {"item": row[0], "rating": row[1], "summary": row[2]}
        for row in rows[1:]
        if len(row) >= 3 and row[0]
    ]


def unlock_dialogue(table) -> str:
    rows = table_rows(table)
    text = " ".join(cell for row in rows for cell in row if cell and cell != "解锁对白")
    return clean(text).strip("“”\"")


def paragraph_range(paragraphs: list[str], start: int, end: int) -> list[str]:
    return [value for value in paragraphs[start:end] if value]


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: build_character_archive.py INPUT.docx OUTPUT.json")
    source = Path(sys.argv[1])
    output = Path(sys.argv[2])
    document = Document(source)
    paragraphs = [clean(paragraph.text) for paragraph in document.paragraphs]
    starts = []
    for character in CHARACTERS:
        starts.append(next(i for i, value in enumerate(paragraphs) if value.startswith(character["start"])))

    archive_characters = []
    for index, character in enumerate(CHARACTERS):
        start = starts[index]
        end = starts[index + 1] if index + 1 < len(starts) else len(paragraphs)
        segment = paragraphs[start:end]
        objective_at = segment.index("客观履历")
        soul_at = next(i for i, value in enumerate(segment) if value.startswith("灵魂结构与能力分析"))
        objective_text = paragraph_range(segment, objective_at + 1, soul_at)

        entries = [
            {
                "entry_id": f'{character["id"]}_basic',
                "title": "基础档案",
                "unlock_trust": 0,
                "kind": "fields",
                "fields": basic_fields(document.tables[character["basic_table"]]),
            },
            {
                "entry_id": f'{character["id"]}_capability',
                "title": "综合能力评估",
                "unlock_trust": 0,
                "kind": "ratings",
                "ratings": ratings(document.tables[character["basic_table"] + 1]),
            },
            {
                "entry_id": f'{character["id"]}_record',
                "title": "客观履历",
                "unlock_trust": 0,
                "kind": "prose",
                "paragraphs": objective_text,
            },
        ]

        dialogue_index = 0
        for section_index, (heading_prefix, trust) in enumerate(SECTION_RULES):
            heading_at = next(i for i, value in enumerate(segment) if value.startswith(heading_prefix))
            following = [
                i for i, value in enumerate(segment)
                if i > heading_at and (
                    any(value.startswith(prefix) for prefix, _ in SECTION_RULES)
                    or value == "秘闻索引"
                )
            ]
            section_end = min(following) if following else len(segment)
            body = paragraph_range(segment, heading_at + 1, section_end)
            title = segment[heading_at].split("/")[0].strip()
            entry_id = f'{character["id"]}_archive_{section_index + 1}'
            entries.append({
                "entry_id": entry_id,
                "title": title,
                "unlock_trust": trust,
                "kind": "prose",
                "paragraphs": body,
                "unlock_dialogue": unlock_dialogue(document.tables[character["dialogue_table"] + dialogue_index]),
            })
            dialogue_index += 1

        subtitle = segment[2] if len(segment) > 2 else character["name"]
        archive_characters.append({
            "character_id": character["id"],
            "display_name": character["name"],
            "subtitle": subtitle,
            "entries": entries,
        })

    payload = {
        "schema_version": 1,
        "package_id": "jinghai_character_archive_v1",
        "display_name": "镜海人物档案·第一辑",
        "source_document": source.name,
        "trust_scale": {
            "initial": 0,
            "source_25_percent": 13,
            "source_50_percent": 25,
            "source_100_percent": 50,
            "source_150_percent": 75,
            "source_200_percent": 100,
            "source_full_value": 100,
        },
        "characters": archive_characters,
    }
    output.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {output}: {len(archive_characters)} characters, {sum(len(c['entries']) for c in archive_characters)} entries")


if __name__ == "__main__":
    main()
