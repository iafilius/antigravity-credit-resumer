#!/usr/bin/env python3
"""
Deterministic, timestamp-free Architecture Status Summary Generator.

Usage:
  python3 scripts/generate_status_summary.py --write [--repo <path>]
  python3 scripts/generate_status_summary.py --check [--repo <path>]
"""

from __future__ import annotations

import argparse
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Dict, List, Optional, Tuple

ARCHIMATE_NS = "http://www.opengroup.org/xsd/archimate/3.0/"
STATUS_REL_PATH = Path("docs/architecture/status-summary.md")

# Row prefixes that are excluded in clean-room public mirrors when the
# corresponding private/dev directory is absent.
OPENSPEC_ROW_PREFIX = "| OpenSpec Durable Capabilities |"
TS_TESTS_ROW_PREFIX = "| TypeScript Unit Test Suites |"
PY_TESTS_ROW_PREFIX = "| Python Architecture Drift Tests |"


def _local_tag(tag: str) -> str:
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def _count_archimate_xml(xml_path: Path) -> Tuple[int, int, int]:
    if not xml_path.is_file():
        return (0, 0, 0)
    try:
        root = ET.parse(xml_path).getroot()
    except ET.ParseError:
        return (0, 0, 0)

    elements = 0
    relationships = 0
    views = 0
    for elem in root.iter():
        tag = _local_tag(elem.tag)
        if tag == "element":
            elements += 1
        elif tag == "relationship":
            relationships += 1
        elif tag == "view":
            views += 1
    return (elements, relationships, views)


def collect_metrics(repo_root: Path) -> Dict[str, object]:
    src_dir = repo_root / "src"
    core_dir = src_dir / "core"
    plugin_dir = src_dir / "plugin"
    arch_dir = repo_root / "docs" / "architecture"
    adrs_dir = arch_dir / "adrs"
    contracts_dir = arch_dir / "contracts"
    archimate_dir = arch_dir / "archimate"
    diagrams_dir = arch_dir / "diagrams"
    graphs_dir = arch_dir / "graphs"
    openspec_specs_dir = repo_root / "openspec" / "specs"
    tests_dir = repo_root / "tests"

    core_modules = sorted(p.name for p in core_dir.glob("*.ts")) if core_dir.is_dir() else []
    plugin_modules = sorted(p.name for p in plugin_dir.glob("*.ts")) if plugin_dir.is_dir() else []
    ide_modules = sorted(p.name for p in src_dir.glob("*.ts")) if src_dir.is_dir() else []

    adrs = sorted(p.name for p in adrs_dir.glob("ADR-*.md")) if adrs_dir.is_dir() else []
    contracts = (
        sorted(p.name for p in contracts_dir.glob("*.schema.json"))
        if contracts_dir.is_dir()
        else []
    )
    archimate_puml = (
        sorted(p.name for p in archimate_dir.glob("*.puml"))
        if archimate_dir.is_dir()
        else []
    )
    diagram_d2 = (
        sorted(p.name for p in diagrams_dir.glob("*.d2"))
        if diagrams_dir.is_dir()
        else []
    )
    diagram_puml = (
        sorted(p.name for p in diagrams_dir.glob("*.puml"))
        if diagrams_dir.is_dir()
        else []
    )
    graph_svgs = (
        sorted(p.name for p in graphs_dir.glob("*.svg"))
        if graphs_dir.is_dir()
        else []
    )

    xml_elements, xml_relationships, xml_views = _count_archimate_xml(
        archimate_dir / "model.archimate.xml"
    )

    has_openspec = (repo_root / "openspec").is_dir()
    openspec_specs = (
        sorted(p.parent.name for p in openspec_specs_dir.glob("*/spec.md"))
        if openspec_specs_dir.is_dir()
        else []
    )

    has_tests = tests_dir.is_dir()
    ts_tests = sorted(p.name for p in tests_dir.glob("*.test.ts")) if has_tests else []
    py_tests = sorted(p.name for p in tests_dir.glob("test_*.py")) if has_tests else []

    return {
        "core_modules": core_modules,
        "plugin_modules": plugin_modules,
        "ide_modules": ide_modules,
        "adrs": adrs,
        "contracts": contracts,
        "archimate_puml": archimate_puml,
        "diagram_d2": diagram_d2,
        "diagram_puml": diagram_puml,
        "graph_svgs": graph_svgs,
        "xml_elements": xml_elements,
        "xml_relationships": xml_relationships,
        "xml_views": xml_views,
        "has_openspec": has_openspec,
        "openspec_specs": openspec_specs,
        "has_tests": has_tests,
        "ts_tests": ts_tests,
        "py_tests": py_tests,
    }


def render_status_summary(repo_root: Path) -> str:
    m = collect_metrics(repo_root)
    core_modules: List[str] = m["core_modules"]  # type: ignore[assignment]
    plugin_modules: List[str] = m["plugin_modules"]  # type: ignore[assignment]
    ide_modules: List[str] = m["ide_modules"]  # type: ignore[assignment]
    adrs: List[str] = m["adrs"]  # type: ignore[assignment]
    contracts: List[str] = m["contracts"]  # type: ignore[assignment]
    archimate_puml: List[str] = m["archimate_puml"]  # type: ignore[assignment]
    diagram_d2: List[str] = m["diagram_d2"]  # type: ignore[assignment]
    diagram_puml: List[str] = m["diagram_puml"]  # type: ignore[assignment]
    graph_svgs: List[str] = m["graph_svgs"]  # type: ignore[assignment]
    xml_elements: int = m["xml_elements"]  # type: ignore[assignment]
    xml_relationships: int = m["xml_relationships"]  # type: ignore[assignment]
    xml_views: int = m["xml_views"]  # type: ignore[assignment]
    has_openspec: bool = m["has_openspec"]  # type: ignore[assignment]
    openspec_specs: List[str] = m["openspec_specs"]  # type: ignore[assignment]
    has_tests: bool = m["has_tests"]  # type: ignore[assignment]
    ts_tests: List[str] = m["ts_tests"]  # type: ignore[assignment]
    py_tests: List[str] = m["py_tests"]  # type: ignore[assignment]

    lines: List[str] = [
        "# Architecture & Codebase Status Summary",
        "",
        "<!-- Generated deterministically by scripts/generate_status_summary.py --write. Do not hand-edit. -->",
        "",
        "## Live Repository Inventory",
        "",
        "| Dimension | Source Pattern | Count |",
        "| --- | --- | ---: |",
        f"| Shared Pure-Node Core Modules | `src/core/*.ts` | {len(core_modules)} |",
        f"| Native App Plugin Modules | `src/plugin/*.ts` | {len(plugin_modules)} |",
        f"| IDE Extension Adapter Modules | `src/*.ts` | {len(ide_modules)} |",
        f"| Architecture Decision Records | `docs/architecture/adrs/ADR-*.md` | {len(adrs)} |",
        f"| Executable JSON Schema Contracts | `docs/architecture/contracts/*.schema.json` | {len(contracts)} |",
        f"| ArchiMate PlantUML Views | `docs/architecture/archimate/*.puml` | {len(archimate_puml)} |",
        f"| Architecture D2 Diagrams | `docs/architecture/diagrams/*.d2` | {len(diagram_d2)} |",
        f"| Architecture PlantUML Diagrams | `docs/architecture/diagrams/*.puml` | {len(diagram_puml)} |",
        f"| Quantitative SVG Graphs | `docs/architecture/graphs/*.svg` | {len(graph_svgs)} |",
        f"| ArchiMate 3.2 XML Elements | `docs/architecture/archimate/model.archimate.xml` | {xml_elements} |",
        f"| ArchiMate 3.2 XML Relationships | `docs/architecture/archimate/model.archimate.xml` | {xml_relationships} |",
        f"| ArchiMate 3.2 XML Views | `docs/architecture/archimate/model.archimate.xml` | {xml_views} |",
    ]

    if has_openspec:
        lines.append(
            f"{OPENSPEC_ROW_PREFIX} `openspec/specs/*/spec.md` | {len(openspec_specs)} |"
        )
    if has_tests:
        lines.append(
            f"{TS_TESTS_ROW_PREFIX} `tests/*.test.ts` | {len(ts_tests)} |"
        )
        lines.append(
            f"{PY_TESTS_ROW_PREFIX} `tests/test_*.py` | {len(py_tests)} |"
        )

    lines.extend(
        [
            "",
            "## Source Module Breakdown",
            "",
            f"- **Shared Core (`src/core/`)**: {', '.join(f'`{name}`' for name in core_modules) or '_none_'}",
            f"- **Native App Plugin (`src/plugin/`)**: {', '.join(f'`{name}`' for name in plugin_modules) or '_none_'}",
            f"- **IDE Adapter (`src/`)**: {', '.join(f'`{name}`' for name in ide_modules) or '_none_'}",
            f"- **Executable Contracts (`docs/architecture/contracts/`)**: {', '.join(f'`{name}`' for name in contracts) or '_none_'}",
            "",
        ]
    )
    return "\n".join(lines)


def _normalize_for_clean_room_check(
    text: str, *, skip_openspec: bool, skip_tests: bool
) -> str:
    kept: List[str] = []
    for line in text.splitlines():
        if skip_openspec and line.startswith(OPENSPEC_ROW_PREFIX):
            continue
        if skip_tests and (
            line.startswith(TS_TESTS_ROW_PREFIX)
            or line.startswith(PY_TESTS_ROW_PREFIX)
        ):
            continue
        kept.append(line)
    return "\n".join(kept) + "\n"


def check_status_summary(repo_root: Path) -> Tuple[bool, str]:
    target = repo_root / STATUS_REL_PATH
    if not target.is_file():
        return (
            False,
            f"Missing {STATUS_REL_PATH}; run 'python3 scripts/generate_status_summary.py --write'.",
        )

    expected = render_status_summary(repo_root)
    actual = target.read_text(encoding="utf-8")

    skip_openspec = not (repo_root / "openspec").is_dir()
    skip_tests = not (repo_root / "tests").is_dir()

    norm_expected = _normalize_for_clean_room_check(
        expected, skip_openspec=skip_openspec, skip_tests=skip_tests
    )
    norm_actual = _normalize_for_clean_room_check(
        actual, skip_openspec=skip_openspec, skip_tests=skip_tests
    )

    if norm_actual != norm_expected:
        return (
            False,
            f"{STATUS_REL_PATH} is out of date with disk inventory; run 'python3 scripts/generate_status_summary.py --write'.",
        )
    return (True, f"{STATUS_REL_PATH} is up to date.")


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Generate or verify deterministic docs/architecture/status-summary.md."
    )
    parser.add_argument(
        "--repo",
        type=Path,
        default=Path(__file__).resolve().parent.parent,
        help="Repository root path (default: auto-detected from script location).",
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--write",
        action="store_true",
        help="Write generated summary to docs/architecture/status-summary.md.",
    )
    mode.add_argument(
        "--check",
        action="store_true",
        help="Verify docs/architecture/status-summary.md matches current disk inventory.",
    )
    args = parser.parse_args(argv)
    repo_root = args.repo.resolve()

    if args.write:
        out_path = repo_root / STATUS_REL_PATH
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(render_status_summary(repo_root), encoding="utf-8")
        print(f"Wrote {out_path.relative_to(repo_root).as_posix()}")
        return 0

    if args.check:
        ok, msg = check_status_summary(repo_root)
        if not ok:
            print(f"FAIL: {msg}", file=sys.stderr)
            return 1
        print(f"OK: {msg}")
        return 0

    sys.stdout.write(render_status_summary(repo_root))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
