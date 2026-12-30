#!/usr/bin/env python3
"""
Generate pure-vector quantitative architecture graphs (SVG, zero foreignObject)
for Antigravity Credit Resumer v0.9.0 Solution Architecture documentation.

Zero external dependencies (Python 3 standard library only).
Outputs:
  - docs/architecture/graphs/01-dual-window-quota-polling.svg
  - docs/architecture/graphs/02-overflow-fuse-and-stagger.svg
  - docs/architecture/graphs/03-model-detection-latency.svg
"""

from __future__ import annotations

import os
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape

# Cohesive Principal-Architect Color-Blind-Safe Palette
NAVY = "#0F172A"
SLATE_DARK = "#334155"
SLATE = "#64748B"
SLATE_LIGHT = "#94A3B8"
BORDER = "#CBD5E1"
GRID = "#E2E8F0"
CARD_BG = "#FFFFFF"
CANVAS_BG = "#F8FAFC"
SUBTLE_BG = "#F1F5F9"

BLUE = "#2563EB"
BLUE_LIGHT = "#EFF6FF"
BLUE_MID = "#BFDBFE"

TEAL = "#0D9488"
TEAL_LIGHT = "#F0FDFA"
TEAL_MID = "#99F6E4"

AMBER = "#D97706"
AMBER_LIGHT = "#FFFBEB"
AMBER_MID = "#FDE68A"

CRIMSON = "#DC2626"
CRIMSON_LIGHT = "#FEF2F2"
CRIMSON_MID = "#FECACA"

PURPLE = "#7C3AED"
PURPLE_LIGHT = "#F5F3FF"
PURPLE_MID = "#DDD6FE"

FONT_SANS = "Inter, -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Helvetica, Arial, sans-serif"
FONT_MONO = "'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace"


def esc(text: str) -> str:
    return escape(text, {'"': "&quot;", "'": "&#39;"})


class SvgBuilder:
    """Minimal pure-vector SVG builder (strictly zero foreignObject)."""

    def __init__(self, width: int, height: int, title: str):
        self.width = width
        self.height = height
        self.title = title
        self.defs: list[str] = []
        self.body: list[str] = []

    def add_def(self, raw: str) -> None:
        self.defs.append(raw)

    def add(self, raw: str) -> None:
        self.body.append(raw)

    def rect(
        self,
        x: float,
        y: float,
        w: float,
        h: float,
        fill: str = "none",
        stroke: str = "none",
        stroke_width: float = 1.0,
        rx: float = 0.0,
        dash: str = "",
        opacity: float | None = None,
    ) -> None:
        attrs = [
            f'x="{x:.1f}"',
            f'y="{y:.1f}"',
            f'width="{w:.1f}"',
            f'height="{h:.1f}"',
            f'fill="{fill}"',
        ]
        if stroke != "none":
            attrs.append(f'stroke="{stroke}"')
            attrs.append(f'stroke-width="{stroke_width:.2f}"')
        if rx > 0:
            attrs.append(f'rx="{rx:.1f}"')
        if dash:
            attrs.append(f'stroke-dasharray="{dash}"')
        if opacity is not None:
            attrs.append(f'opacity="{opacity:.2f}"')
        self.body.append(f'  <rect {" ".join(attrs)}/>')

    def line(
        self,
        x1: float,
        y1: float,
        x2: float,
        y2: float,
        stroke: str = GRID,
        stroke_width: float = 1.0,
        dash: str = "",
        marker_end: str = "",
        opacity: float | None = None,
    ) -> None:
        attrs = [
            f'x1="{x1:.1f}"',
            f'y1="{y1:.1f}"',
            f'x2="{x2:.1f}"',
            f'y2="{y2:.1f}"',
            f'stroke="{stroke}"',
            f'stroke-width="{stroke_width:.2f}"',
        ]
        if dash:
            attrs.append(f'stroke-dasharray="{dash}"')
        if marker_end:
            attrs.append(f'marker-end="url(#{marker_end})"')
        if opacity is not None:
            attrs.append(f'opacity="{opacity:.2f}"')
        self.body.append(f'  <line {" ".join(attrs)}/>')

    def polyline(
        self,
        points: list[tuple[float, float]],
        stroke: str,
        stroke_width: float = 2.0,
        fill: str = "none",
        dash: str = "",
        opacity: float | None = None,
    ) -> None:
        pts = " ".join(f"{x:.1f},{y:.1f}" for x, y in points)
        attrs = [
            f'points="{pts}"',
            f'fill="{fill}"',
            f'stroke="{stroke}"',
            f'stroke-width="{stroke_width:.2f}"',
            'stroke-linejoin="round"',
            'stroke-linecap="round"',
        ]
        if dash:
            attrs.append(f'stroke-dasharray="{dash}"')
        if opacity is not None:
            attrs.append(f'opacity="{opacity:.2f}"')
        self.body.append(f'  <polyline {" ".join(attrs)}/>')

    def path(
        self,
        d: str,
        fill: str = "none",
        stroke: str = "none",
        stroke_width: float = 1.5,
        dash: str = "",
        marker_end: str = "",
        opacity: float | None = None,
    ) -> None:
        attrs = [f'd="{d}"', f'fill="{fill}"']
        if stroke != "none":
            attrs.append(f'stroke="{stroke}"')
            attrs.append(f'stroke-width="{stroke_width:.2f}"')
            attrs.append('stroke-linejoin="round"')
            attrs.append('stroke-linecap="round"')
        if dash:
            attrs.append(f'stroke-dasharray="{dash}"')
        if marker_end:
            attrs.append(f'marker-end="url(#{marker_end})"')
        if opacity is not None:
            attrs.append(f'opacity="{opacity:.2f}"')
        self.body.append(f'  <path {" ".join(attrs)}/>')

    def circle(
        self,
        cx: float,
        cy: float,
        r: float,
        fill: str,
        stroke: str = "none",
        stroke_width: float = 1.5,
    ) -> None:
        attrs = [f'cx="{cx:.1f}"', f'cy="{cy:.1f}"', f'r="{r:.1f}"', f'fill="{fill}"']
        if stroke != "none":
            attrs.append(f'stroke="{stroke}"')
            attrs.append(f'stroke-width="{stroke_width:.2f}"')
        self.body.append(f'  <circle {" ".join(attrs)}/>')

    def text(
        self,
        x: float,
        y: float,
        content: str,
        size: float = 11.0,
        weight: str = "400",
        fill: str = NAVY,
        anchor: str = "start",
        mono: bool = False,
        rotate: str = "",
    ) -> None:
        font = FONT_MONO if mono else FONT_SANS
        attrs = [
            f'x="{x:.1f}"',
            f'y="{y:.1f}"',
            f'font-family="{font}"',
            f'font-size="{size:.1f}"',
            f'font-weight="{weight}"',
            f'fill="{fill}"',
            f'text-anchor="{anchor}"',
        ]
        if rotate:
            attrs.append(f'transform="rotate({rotate})"')
        self.body.append(f'  <text {" ".join(attrs)}>{esc(content)}</text>')

    def badge(
        self,
        x: float,
        y: float,
        w: float,
        h: float,
        label: str,
        bg: str = SUBTLE_BG,
        fg: str = SLATE_DARK,
        stroke: str = BORDER,
        size: float = 10.0,
        mono: bool = True,
    ) -> None:
        self.rect(x, y, w, h, fill=bg, stroke=stroke, stroke_width=1.0, rx=h / 2.0)
        self.text(
            x + w / 2.0,
            y + h / 2.0 + size * 0.35,
            label,
            size=size,
            weight="600",
            fill=fg,
            anchor="middle",
            mono=mono,
        )

    def callout_box(
        self,
        x: float,
        y: float,
        w: float,
        h: float,
        lines: list[tuple[str, str, str]],
        bg: str = CARD_BG,
        border: str = BORDER,
        accent: str | None = None,
    ) -> None:
        """Draw a crisp callout card. lines: list of (text, color, weight)."""
        self.rect(x, y, w, h, fill=bg, stroke=border, stroke_width=1.1, rx=6.0)
        if accent:
            self.rect(x, y, 4.0, h, fill=accent, rx=2.0)
        pad_x = x + (11.0 if accent else 8.0)
        line_h = (h - 10.0) / max(1, len(lines))
        for idx, (txt, color, weight) in enumerate(lines):
            cy = y + 6.0 + line_h * idx + line_h * 0.68
            self.text(pad_x, cy, txt, size=10.2, weight=weight, fill=color)

    def render(self) -> str:
        defs_block = ""
        if self.defs:
            defs_inner = "\n".join(self.defs)
            defs_block = f"  <defs>\n{defs_inner}\n  </defs>\n"
        body_str = "\n".join(self.body)
        return (
            f'<?xml version="1.0" encoding="UTF-8"?>\n'
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.width} {self.height}" '
            f'width="{self.width}" height="{self.height}" role="img" aria-label="{esc(self.title)}">\n'
            f'  <title>{esc(self.title)}</title>\n'
            f"{defs_block}"
            f"{body_str}\n"
            f"</svg>\n"
        )


def add_standard_arrow_markers(svg: SvgBuilder) -> None:
    for name, color in [
        ("arrow-navy", NAVY),
        ("arrow-blue", BLUE),
        ("arrow-teal", TEAL),
        ("arrow-amber", AMBER),
        ("arrow-crimson", CRIMSON),
        ("arrow-purple", PURPLE),
        ("arrow-slate", SLATE),
    ]:
        svg.add_def(
            f'    <marker id="{name}" viewBox="0 0 10 10" refX="8" refY="5" '
            f'markerWidth="6" markerHeight="6" orient="auto-start-reverse">\n'
            f'      <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="{color}"/>\n'
            f"    </marker>"
        )


def add_header(svg: SvgBuilder, title: str, subtitle: str, fig_badge: str) -> None:
    svg.rect(0, 0, svg.width, svg.height, fill=CANVAS_BG)
    svg.rect(14, 14, svg.width - 28, svg.height - 28, fill=CARD_BG, stroke=GRID, stroke_width=1.2, rx=12)
    svg.rect(14, 14, svg.width - 28, 6, fill=NAVY, rx=3)
    svg.text(36, 46, title, size=18.5, weight="700", fill=NAVY)
    svg.text(36, 66, subtitle, size=11.3, weight="400", fill=SLATE)
    svg.badge(svg.width - 144, 30, 108, 24, fig_badge, bg=BLUE_LIGHT, fg=BLUE, stroke=BLUE_MID, size=10.2)
    svg.line(36, 78, svg.width - 36, 78, stroke=GRID, stroke_width=1.0)


# =============================================================================
# GRAPH 1: Dual-Window (5h vs 7d) Quota Dynamics & Adaptive Polling Cadence
# =============================================================================
def build_graph_01() -> str:
    svg = SvgBuilder(1120, 660, "Dual-Window Quota Dynamics (5h vs 7d) and Adaptive Polling Cadence")
    add_standard_arrow_markers(svg)

    svg.add_def(
        '    <pattern id="hatch-weekly" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">\n'
        f'      <line x1="0" y1="0" x2="0" y2="8" stroke="{CRIMSON_MID}" stroke-width="1.5"/>\n'
        "    </pattern>"
    )
    svg.add_def(
        '    <linearGradient id="eff-fill" x1="0" y1="0" x2="0" y2="1">\n'
        f'      <stop offset="0%" stop-color="{TEAL}" stop-opacity="0.16"/>\n'
        f'      <stop offset="100%" stop-color="{TEAL}" stop-opacity="0.01"/>\n'
        "    </linearGradient>"
    )

    add_header(
        svg,
        "Dual-Window Quota Dynamics (5h vs 7d) & Adaptive Polling Cadence",
        "v0.9.0 Effective Quota = min(5h, 7d) | Exhaustion <= 5% | Refill Jump >= +10pp | Weekly Cap Backoff 60s -> 30m -> T-60m Fast-Reversion",
        "FIG 01 · v0.9.0",
    )

    # Coordinate helpers
    px0, px1 = 92.0, 1072.0
    pw = px1 - px0  # 980px

    def tx(t: float) -> float:
        return px0 + (t / 100.0) * pw

    # --- PANEL A: QUOTA TRAJECTORIES ---
    ay0, ay1 = 114.0, 368.0
    ah = ay1 - ay0  # 254px

    def qy(pct: float) -> float:
        return ay1 - (pct / 100.0) * ah

    svg.text(px0, 100, "A. Dual-Window Quota Trajectory (% Remaining)", size=13.0, weight="700", fill=NAVY)

    # Legend on top right of Panel A
    leg_y = 96.0
    legend_items = [
        (536, BLUE, "5h Rolling Bucket", "5,3", 2.0),
        (680, PURPLE, "7d Weekly Tail", "2,3", 2.0),
        (808, TEAL, "Effective min(5h, 7d)", "", 3.0),
        (962, AMBER, "Arm <= 5%", "3,3", 1.5),
    ]
    for lx, color, label, dash, sw in legend_items:
        svg.line(lx, leg_y, lx + 20, leg_y, stroke=color, stroke_width=sw, dash=dash)
        svg.text(lx + 26, leg_y + 3.8, label, size=10.3, weight="600", fill=SLATE_DARK)

    # Shaded operational zones behind Panel A plot
    # Waiting for 5h refill zone (t=18..28)
    svg.rect(tx(18), ay0, tx(28) - tx(18), ah, fill=AMBER_LIGHT, opacity=0.75)
    # Weekly limit zone (t=48..88)
    svg.rect(tx(48), ay0, tx(88) - tx(48), ah, fill=CRIMSON_LIGHT, opacity=0.55)
    svg.rect(tx(48), ay0, tx(80) - tx(48), ah, fill="url(#hatch-weekly)", opacity=0.35)
    # T-60m fast-reversion strip (t=80..88)
    svg.rect(tx(80), ay0, tx(88) - tx(80), ah, fill=BLUE_LIGHT, opacity=0.75)
    # <= 5% exhaustion band
    svg.rect(px0, qy(5), pw, qy(0) - qy(5), fill=AMBER_MID, opacity=0.35)

    # Horizontal gridlines & Y ticks
    for pct in [0, 20, 40, 60, 80, 100]:
        y = qy(pct)
        svg.line(px0, y, px1, y, stroke=BORDER if pct == 0 else GRID, stroke_width=1.2 if pct == 0 else 1.0)
        svg.text(px0 - 10, y + 3.8, f"{pct}%", size=10.2, weight="500", fill=SLATE, anchor="end", mono=True)
    svg.text(34, (ay0 + ay1) / 2.0, "Remaining Quota (%)", size=11.0, weight="600", fill=SLATE_DARK, anchor="middle", rotate=f"-90 34 {(ay0 + ay1) / 2.0:.1f}")

    # 5% arming threshold line
    svg.line(px0, qy(5), px1, qy(5), stroke=AMBER, stroke_width=1.3, dash="4,3")
    svg.text(px1 - 4, qy(5) - 4, "5% Arming Threshold", size=9.2, weight="600", fill=AMBER, anchor="end")

    # Vertical phase boundary lines spanning Panels A & B
    by0, by1 = 442.0, 580.0
    for t_mark, color, dash in [
        (18, AMBER, "3,3"),
        (28, TEAL, "3,3"),
        (48, CRIMSON, "4,3"),
        (68, BLUE, "2,3"),
        (80, BLUE, "4,3"),
        (88, TEAL, "4,3"),
    ]:
        x = tx(t_mark)
        svg.line(x, ay0, x, ay1, stroke=color, stroke_width=1.0, dash=dash, opacity=0.7)
        svg.line(x, by0, x, by1, stroke=color, stroke_width=1.0, dash=dash, opacity=0.7)

    # Data series (time t in 0..100, quota in 0..100%)
    # 5h bucket: starts 100%, depletes to 5% (t=14) -> 0.98% (t=18), flat until 5h refill at t=28 -> 100%,
    # depletes to 62% at t=48 when weekly hits 0.0% (5h paused/disabled -> shown dropped/paused at 0%),
    # resets at t=88 -> 100%, depletes to 82% at t=100.
    five_hour_pts = [
        (0, 100.0), (8, 52.0), (14, 5.0), (18, 0.98), (27.6, 0.98),
        (28.0, 100.0), (36, 82.0), (44, 68.0), (47.8, 62.0),
    ]
    five_hour_post_reset = [
        (88.0, 100.0), (94, 91.0), (100, 82.0),
    ]

    # 7d weekly tail: starts 48%, depletes gradually to 25% (t=14), 24.04% (t=18..28),
    # then depletes during resumed wave to 4% (t=44), 0.0% (t=48..87.6), resets to 100% at t=88, 96% at t=100.
    weekly_pts = [
        (0, 48.0), (8, 36.0), (14, 25.0), (18, 24.04), (28, 24.04),
        (36, 14.0), (44, 4.0), (48, 0.0), (87.6, 0.0), (88.0, 100.0), (94, 98.0), (100, 96.0),
    ]

    # Effective = min(5h, 7d)
    effective_pts = [
        (0, 48.0), (8, 36.0), (14, 5.0), (18, 0.98), (27.6, 0.98),
        (28.0, 24.04), (36, 14.0), (44, 4.0), (48, 0.0), (87.6, 0.0),
        (88.0, 100.0), (94, 91.0), (100, 82.0),
    ]

    # Area under effective curve
    eff_area = [f"M {tx(effective_pts[0][0]):.1f} {qy(0):.1f}"]
    for t_val, pct in effective_pts:
        eff_area.append(f"L {tx(t_val):.1f} {qy(pct):.1f}")
    eff_area.append(f"L {tx(effective_pts[-1][0]):.1f} {qy(0):.1f} Z")
    svg.path(" ".join(eff_area), fill="url(#eff-fill)")

    # Plot curves
    svg.polyline([(tx(t), qy(p)) for t, p in five_hour_pts], stroke=BLUE, stroke_width=2.1, dash="6,3")
    # Paused 5h segment during WEEKLY_LIMIT
    svg.line(tx(48), qy(62), tx(48), qy(1.5), stroke=BLUE, stroke_width=1.4, dash="2,3", opacity=0.6)
    svg.line(tx(48), qy(1.5), tx(87.6), qy(1.5), stroke=BLUE, stroke_width=1.6, dash="2,4", opacity=0.55)
    svg.polyline([(tx(t), qy(p)) for t, p in five_hour_post_reset], stroke=BLUE, stroke_width=2.1, dash="6,3")

    svg.polyline([(tx(t), qy(p)) for t, p in weekly_pts], stroke=PURPLE, stroke_width=2.2, dash="3,3")
    svg.polyline([(tx(t), qy(p)) for t, p in effective_pts], stroke=TEAL, stroke_width=3.0)

    # Key event markers on Effective curve
    key_dots = [
        (18, 0.98, AMBER),
        (28, 24.04, TEAL),
        (48, 0.0, CRIMSON),
        (88, 100.0, TEAL),
    ]
    for t_val, pct, col in key_dots:
        svg.circle(tx(t_val), qy(pct), 4.8, fill=CARD_BG, stroke=col, stroke_width=2.5)

    # Callouts in Panel A (carefully positioned with zero overlap)
    # 1. Exhaustion & Arming
    c1_x, c1_y, c1_w, c1_h = tx(9.2), qy(94), 178, 54
    svg.line(tx(18), qy(0.98) - 6, tx(18), c1_y + c1_h, stroke=AMBER, stroke_width=1.1)
    svg.callout_box(
        c1_x, c1_y, c1_w, c1_h,
        [
            ("5h Exhausted (0.98% <= 5%)", AMBER, "700"),
            ("Arms WAITING_FOR_REFILL", NAVY, "600"),
            ("Idle chats filtered out", SLATE, "400"),
        ],
        bg=CARD_BG, border=AMBER_MID, accent=AMBER,
    )

    # 2. Partial Refill +10pp jump
    c2_x, c2_y, c2_w, c2_h = tx(29.5), qy(76), 192, 56
    svg.line(tx(28) + 4, qy(24.04) - 4, c2_x + 24, c2_y + c2_h, stroke=TEAL, stroke_width=1.1)
    svg.callout_box(
        c2_x, c2_y, c2_w, c2_h,
        [
            ("Partial Refill: 0.98% -> 24.04%", TEAL, "700"),
            ("5h=100% capped by 7d tail", SLATE_DARK, "500"),
            ("+23.06pp >= +10pp -> Resume!", NAVY, "700"),
        ],
        bg=CARD_BG, border=TEAL_MID, accent=TEAL,
    )

    # 3. Weekly Cap Hit
    c3_x, c3_y, c3_w, c3_h = tx(50.5), qy(90), 244, 62
    svg.line(tx(48) + 3, qy(0) - 6, c3_x + 28, c3_y + c3_h, stroke=CRIMSON, stroke_width=1.1)
    svg.callout_box(
        c3_x, c3_y, c3_w, c3_h,
        [
            ("WEEKLY_LIMIT (7d <= 0.1%, 5h Paused)", CRIMSON, "700"),
            ("Proto3 omitted float normalized -> 0.0%", SLATE_DARK, "500"),
            ("Backoff: 60s -> 30m (early renewal watch)", NAVY, "600"),
        ],
        bg=CARD_BG, border=CRIMSON_MID, accent=CRIMSON,
    )

    # 4. T-60m Fast Reversion badge inside the T-60m strip / left of reset
    c4_x, c4_y, c4_w, c4_h = tx(69.5), qy(47), 172, 46
    svg.callout_box(
        c4_x, c4_y, c4_w, c4_h,
        [
            ("T-60m Fast-Reversion", BLUE, "700"),
            ("Reverts 30m -> 60s polling", SLATE_DARK, "500"),
        ],
        bg=CARD_BG, border=BLUE_MID, accent=BLUE,
    )
    svg.line(tx(80), c4_y + c4_h, tx(80), qy(10), stroke=BLUE, stroke_width=1.2, marker_end="arrow-blue")

    # 5. Weekly Reset & Auto-Resume (cleanly to the right of t=88 vertical jump)
    c5_x, c5_y, c5_w, c5_h = tx(89.2), qy(62), 104, 46
    svg.line(tx(88) + 4, qy(96), c5_x + 20, c5_y, stroke=TEAL, stroke_width=1.1)
    svg.callout_box(
        c5_x, c5_y, c5_w, c5_h,
        [
            ("Weekly Reset", TEAL, "700"),
            ("100% -> Resume", NAVY, "600"),
        ],
        bg=CARD_BG, border=TEAL_MID, accent=TEAL,
    )

    # Subtle axis break pill on Panel A (cleanly above the 5% line)
    bx_mid = tx(63.5)
    svg.badge(bx_mid - 102, qy(17), 204, 20, "// Multi-day weekly wait (D2 - D6) //", bg=CARD_BG, fg=CRIMSON, stroke=CRIMSON_MID, size=9.0, mono=False)

    # --- PANEL B: ADAPTIVE POLLING CADENCE ---
    svg.text(px0, 424, "B. Adaptive Polling Interval Cadence (Piecewise Scale: 0.5s Focus -> 60s Standard -> 30m Weekly Backoff)", size=13.0, weight="700", fill=NAVY)

    # Panel B discrete Y levels
    y_30m = 460.0
    y_60s = 514.0
    y_focus = 566.0

    # Subtle background bands
    svg.rect(tx(48), by0, tx(80) - tx(48), by1 - by0, fill=CRIMSON_LIGHT, opacity=0.45)
    svg.rect(tx(80), by0, tx(88) - tx(80), by1 - by0, fill=BLUE_LIGHT, opacity=0.65)

    for y_lvl, lbl in [(y_30m, "30m (1800s)"), (y_60s, "60s (1m)"), (y_focus, "0.5s Focus")]:
        svg.line(px0, y_lvl, px1, y_lvl, stroke=GRID, stroke_width=1.0)
        svg.text(px0 - 10, y_lvl + 3.8, lbl, size=9.8, weight="600", fill=SLATE_DARK, anchor="end", mono=True)
    svg.line(px0, by1, px1, by1, stroke=BORDER, stroke_width=1.2)
    svg.text(26, (by0 + by1) / 2.0, "Poll Interval", size=10.8, weight="600", fill=SLATE_DARK, anchor="middle", rotate=f"-90 26 {(by0 + by1) / 2.0:.1f}")

    # Step polyline for polling interval
    # 0..48: 60s
    # 48..67.5: 30m
    # 68: focus spike down to 0.5s then immediately back to 30m (68.5..80)
    # 80..100: 60s
    poll_pts = [
        (0, y_60s), (48, y_60s),
        (48, y_30m), (67.5, y_30m),
        (68.0, y_focus), (68.5, y_30m),
        (80, y_30m), (80, y_60s),
        (100, y_60s),
    ]

    # Shaded regions under cadence segments
    svg.rect(tx(0), y_60s, tx(48) - tx(0), by1 - y_60s, fill=BLUE, opacity=0.09)
    svg.rect(tx(48), y_30m, tx(80) - tx(48), by1 - y_30m, fill=CRIMSON, opacity=0.08)
    svg.rect(tx(80), y_60s, tx(100) - tx(80), by1 - y_60s, fill=TEAL, opacity=0.11)

    svg.polyline([(tx(t), y) for t, y in poll_pts], stroke=NAVY, stroke_width=2.6)

    # Highlight focus spike marker & callout cleanly to the LEFT of t=68 spike
    svg.circle(tx(68.0), y_focus, 4.8, fill=BLUE, stroke=CARD_BG, stroke_width=1.5)
    f_box_x, f_box_y, f_box_w, f_box_h = tx(49.2), 526, 174, 44
    svg.callout_box(
        f_box_x, f_box_y, f_box_w, f_box_h,
        [
            ("Focus Spike (500ms)", BLUE, "700"),
            ("Bypasses 30m throttle", SLATE_DARK, "500"),
        ],
        bg=CARD_BG, border=BLUE_MID, accent=BLUE,
    )
    svg.line(f_box_x + f_box_w, y_focus, tx(68.0) - 6, y_focus, stroke=BLUE, stroke_width=1.2, marker_end="arrow-blue")

    # Labels on cadence segments
    svg.text(tx(24), y_60s - 10, "Standard 60s Poll (QuotaSummary: 5m healthy / 60s < 50%)", size=10.0, weight="600", fill=BLUE, anchor="middle")
    svg.text(tx(64), y_30m - 8, "Adaptive Weekly Backoff: 30m (weeklyCheckIntervalMinutes)", size=10.0, weight="700", fill=CRIMSON, anchor="middle")
    svg.badge(tx(90) - 62, y_60s - 25, 124, 19, "T-60m -> 60s Poll", bg=CARD_BG, fg=TEAL, stroke=TEAL_MID, size=9.3, mono=False)

    # Shared X-axis ticks below Panel B
    x_ticks = [
        (0, "D1 09:00", "Start"),
        (18, "D1 13:00", "5h <= 5%"),
        (28, "D1 14:00", "5h Refill"),
        (48, "D1 18:00", "7d = 0%"),
        (68, "D3 11:00", "Focus"),
        (80, "D6 23:00", "T-60m"),
        (88, "D7 00:00", "7d Reset"),
        (100, "D7 02:00", "Active"),
    ]
    for t_val, label, sub in x_ticks:
        x = tx(t_val)
        svg.line(x, by1, x, by1 + 5, stroke=SLATE, stroke_width=1.2)
        svg.text(x, by1 + 18, label, size=9.8, weight="600", fill=NAVY, anchor="middle", mono=True)
        svg.text(x, by1 + 30, sub, size=9.2, weight="500", fill=SLATE, anchor="middle")

    # Footer
    svg.text(
        36,
        636,
        "Verified against v0.9.0: src/auto-resumer.ts (isWeeklyCapThrottled, processTick), src/core/hub-resumer-engine.ts (EXHAUSTED=5%, JUMP=+10pp, WEEKLY<=0.1%), src/extension.ts (500ms focus).",
        size=9.4,
        weight="400",
        fill=SLATE,
    )

    return svg.render()


# =============================================================================
# GRAPH 2: Multi-Chat Hub Overflow Safety Fuse (halt vs cap) & Staggered Wave
# =============================================================================
def build_graph_02() -> str:
    svg = SvgBuilder(1120, 630, "Multi-Chat Hub Overflow Safety Fuse (halt vs cap) and Staggered Dispatch Wave")
    add_standard_arrow_markers(svg)

    svg.add_def(
        '    <pattern id="hatch-abort" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">\n'
        f'      <line x1="0" y1="0" x2="0" y2="7" stroke="{CRIMSON_MID}" stroke-width="1.6"/>\n'
        "    </pattern>"
    )

    add_header(
        svg,
        "Multi-Chat Hub Overflow Safety Fuse (halt vs cap) & Staggered Dispatch Wave",
        "v0.9.0 HubResumerEngine | maxConcurrentResumes = 10 | resumeStaggerSeconds = 5s | Atomic O_EXCL Claims & Mid-Batch HTTP 429 Circuit Breaker",
        "FIG 02 · v0.9.0",
    )

    # =========================================================================
    # PANEL A (LEFT CARD): Overflow Safety Fuse (halt vs cap)
    # =========================================================================
    ax_card, ay_card, aw_card, ah_card = 30.0, 92.0, 514.0, 496.0
    svg.rect(ax_card, ay_card, aw_card, ah_card, fill=CANVAS_BG, stroke=GRID, stroke_width=1.1, rx=10)
    svg.text(ax_card + 18, ay_card + 26, "A. Overflow Safety Fuse: halt vs cap Policy", size=13.2, weight="700", fill=NAVY)
    svg.text(ax_card + 18, ay_card + 44, "Dispatched Resumes vs Eligible Interrupted Root Chats (N = 1..20)", size=10.4, weight="400", fill=SLATE)

    # Plot A geometry
    px0, px1 = ax_card + 64, ax_card + aw_card - 22  # 94..522 (w=428)
    py0, py1 = ay_card + 72, ay_card + 378           # 164..470 (h=306)
    pw = px1 - px0
    ph = py1 - py0

    def nx(n: float) -> float:
        return px0 + ((n - 1.0) / 19.0) * pw

    def dy(val: float) -> float:
        return py1 - (val / 12.0) * ph

    # Plot background
    svg.rect(px0, py0, pw, ph, fill=CARD_BG, stroke=GRID, stroke_width=1.0)

    # Shaded OVERFLOW zone (N > 10)
    x_thresh = nx(10.5)
    svg.rect(x_thresh, py0, px1 - x_thresh, ph, fill=CRIMSON_LIGHT, opacity=0.45)

    # Skipped-capped shaded band between y=10 and top (or diagonal)
    # Show amber band above y=10 for N > 10 representing skipped_capped candidates
    svg.rect(x_thresh, py0, px1 - x_thresh, dy(10) - py0, fill=AMBER_LIGHT, opacity=0.85)

    # Gridlines & Y ticks
    for v in range(0, 13, 2):
        y = dy(v)
        svg.line(px0, y, px1, y, stroke=BORDER if v == 0 else GRID, stroke_width=1.2 if v == 0 else 1.0)
        svg.text(px0 - 9, y + 3.6, str(v), size=10.2, weight="500", fill=SLATE, anchor="end", mono=True)
    svg.text(ax_card + 22, (py0 + py1) / 2.0, "Dispatched Resumes", size=11.0, weight="600", fill=SLATE_DARK, anchor="middle", rotate=f"-90 {ax_card + 22:.1f} {(py0 + py1) / 2.0:.1f}")

    # X ticks
    for n in [1, 5, 10, 11, 15, 20]:
        x = nx(n)
        svg.line(x, py0, x, py1, stroke=GRID, stroke_width=0.9, opacity=0.7)
        svg.line(x, py1, x, py1 + 5, stroke=SLATE, stroke_width=1.1)
        svg.text(x, py1 + 18, str(n), size=10.0, weight="600" if n in (10, 11) else "500", fill=NAVY if n in (10, 11) else SLATE, anchor="middle", mono=True)
    svg.text((px0 + px1) / 2.0, py1 + 36, "Eligible Interrupted Root Conversations (N)", size=10.8, weight="600", fill=SLATE_DARK, anchor="middle")

    # Vertical fuse threshold line between 10 and 11
    svg.line(x_thresh, py0, x_thresh, py1, stroke=NAVY, stroke_width=1.4, dash="5,3")
    svg.badge(x_thresh - 74, py0 + 6, 148, 20, "maxConcurrentResumes = 10", bg=NAVY, fg=CARD_BG, stroke=NAVY, size=9.2)

    # Series 1: overflowPolicy = "cap" (Amber, solid 3.4px)
    cap_pts = [(nx(n), dy(min(n, 10))) for n in range(1, 21)]
    svg.polyline(cap_pts, stroke=AMBER, stroke_width=3.6)
    for n in [1, 5, 10, 15, 20]:
        svg.circle(nx(n), dy(min(n, 10)), 4.0, fill=AMBER, stroke=CARD_BG, stroke_width=1.4)

    # Series 2: overflowPolicy = "halt" (Crimson, dashed on shared 1..10 so amber stays visible, solid on drop & 11..20)
    halt_shared = [(nx(n), dy(n)) for n in range(1, 11)]
    svg.polyline(halt_shared, stroke=CRIMSON, stroke_width=2.4, dash="6,4")
    # Vertical hard drop from (10, 10) -> (10.5, 10) -> (10.5, 0) -> (11, 0)..(20, 0)
    halt_drop = [(nx(10), dy(10)), (x_thresh, dy(10)), (x_thresh, dy(0)), (nx(11), dy(0))]
    svg.polyline(halt_drop, stroke=CRIMSON, stroke_width=2.8)
    halt_zero = [(nx(n), dy(0)) for n in range(11, 21)]
    svg.polyline(halt_zero, stroke=CRIMSON, stroke_width=3.4)
    svg.circle(nx(10), dy(10), 4.8, fill=CARD_BG, stroke=CRIMSON, stroke_width=2.2)
    for n in [11, 15, 20]:
        svg.circle(nx(n), dy(0), 4.2, fill=CRIMSON, stroke=CARD_BG, stroke_width=1.4)

    # Annotations inside Panel A
    svg.text(nx(4.1), dy(7.8), "Safe Linear Zone", size=10.5, weight="700", fill=TEAL, anchor="middle")
    svg.text(nx(4.1), dy(6.9), "1:1 dispatch (N <= 10)", size=9.5, weight="500", fill=SLATE_DARK, anchor="middle")

    # Cap plateau annotation
    svg.callout_box(
        nx(11.3), dy(9.3), 186, 48,
        [
            ('overflowPolicy: "cap"', AMBER, "700"),
            ("Resumes top 10 newest chats", NAVY, "600"),
            ("N - 10 marked skipped_capped", SLATE, "500"),
        ],
        bg=CARD_BG, border=AMBER_MID, accent=AMBER,
    )
    svg.line(nx(15.0), dy(10) + 4, nx(15.0), dy(9.3), stroke=AMBER, stroke_width=1.1)

    # Halt zone annotation
    svg.callout_box(
        nx(11.3), dy(4.7), 186, 54,
        [
            ('overflowPolicy: "halt" (Default)', CRIMSON, "700"),
            ("Hard drop -> 0 RPCs sent", NAVY, "600"),
            ("State: OVERFLOW_HALTED", CRIMSON, "600"),
        ],
        bg=CARD_BG, border=CRIMSON_MID, accent=CRIMSON,
    )
    svg.line(nx(15.0), dy(0) - 5, nx(15.0), dy(4.7) + 54, stroke=CRIMSON, stroke_width=1.1)

    # Panel A Legend strip at bottom of card
    ly_a = ay_card + 444
    svg.rect(ax_card + 16, ly_a, aw_card - 32, 38, fill=CARD_BG, stroke=GRID, stroke_width=1.0, rx=6)
    svg.line(ax_card + 30, ly_a + 19, ax_card + 56, ly_a + 19, stroke=CRIMSON, stroke_width=3.0)
    svg.text(ax_card + 62, ly_a + 23, "halt (fail-closed, default)", size=10.0, weight="600", fill=NAVY)
    svg.line(ax_card + 240, ly_a + 19, ax_card + 266, ly_a + 19, stroke=AMBER, stroke_width=3.4)
    svg.text(ax_card + 272, ly_a + 23, "cap (top-10 plateau + skipped_capped)", size=10.0, weight="600", fill=NAVY)

    # =========================================================================
    # PANEL B (RIGHT CARD): Staggered Dispatch Wave & 429 Circuit Breaker
    # =========================================================================
    bx_card, by_card, bw_card, bh_card = 562.0, 92.0, 528.0, 496.0
    svg.rect(bx_card, by_card, bw_card, bh_card, fill=CANVAS_BG, stroke=GRID, stroke_width=1.1, rx=10)
    svg.text(bx_card + 18, by_card + 26, "B. Staggered Wave & HTTP 429 Circuit Breaker", size=13.2, weight="700", fill=NAVY)
    svg.text(bx_card + 18, by_card + 44, "8 Armed Chats (Newest-First) | resumeStaggerSeconds = 5s | Mid-Batch Trip at #4", size=10.4, weight="400", fill=SLATE)

    # Plot B geometry
    gx0, gx1 = bx_card + 86, bx_card + bw_card - 20  # 648..1070 (w=422)
    gy0, gy1 = by_card + 72, by_card + 378           # 164..470 (h=306)
    gw = gx1 - gx0
    gh = gy1 - gy0

    def gx(sec: float) -> float:
        return gx0 + (sec / 40.0) * gw

    svg.rect(gx0, gy0, gw, gh, fill=CARD_BG, stroke=GRID, stroke_width=1.0)

    # Vertical gridlines for t = 0..40s every 5s
    for sec in range(0, 41, 5):
        x = gx(sec)
        svg.line(x, gy0, x, gy1, stroke=GRID, stroke_width=1.0)
        svg.line(x, gy1, x, gy1 + 5, stroke=SLATE, stroke_width=1.1)
        svg.text(x, gy1 + 18, f"{sec}s", size=9.8, weight="600" if sec == 15 else "500", fill=CRIMSON if sec == 15 else SLATE, anchor="middle", mono=True)
    svg.text((gx0 + gx1) / 2.0, gy1 + 36, "Elapsed Wave Time (t, resumeStaggerSeconds = 5s)", size=10.8, weight="600", fill=SLATE_DARK, anchor="middle")

    # 8 swimlanes
    lane_h = gh / 8.0
    chats = [
        ("Chat #1", 0, "ok"),
        ("Chat #2", 5, "ok"),
        ("Chat #3", 10, "ok"),
        ("Chat #4", 15, "429"),
        ("Chat #5", 20, "aborted"),
        ("Chat #6", 25, "aborted"),
        ("Chat #7", 30, "aborted"),
        ("Chat #8", 35, "aborted"),
    ]

    # Shade aborted region (t >= 18.2s, lanes 4..8)
    cb_x = gx(18.2)
    svg.rect(cb_x, gy0 + 3 * lane_h, gx1 - cb_x, 5 * lane_h, fill=CRIMSON_LIGHT, opacity=0.45)

    for idx, (label, start_s, status) in enumerate(chats):
        ly_top = gy0 + idx * lane_h
        ly_mid = ly_top + lane_h / 2.0
        if idx > 0:
            svg.line(gx0, ly_top, gx1, ly_top, stroke=SUBTLE_BG, stroke_width=1.0)

        lbl_col = CRIMSON if status == "429" else (SLATE if status == "aborted" else NAVY)
        svg.text(gx0 - 10, ly_mid + 3.8, label, size=10.2, weight="700" if status != "aborted" else "500", fill=lbl_col, anchor="end", mono=True)

        bar_y = ly_mid - 10.0
        bar_h = 20.0

        if status == "ok":
            # Stagger wait indicator from previous start
            if idx > 0:
                prev_x = gx(start_s - 5)
                svg.line(prev_x, ly_mid, gx(start_s) - 2, ly_mid, stroke=SLATE_LIGHT, stroke_width=1.2, dash="3,2", marker_end="arrow-slate")
                svg.text((prev_x + gx(start_s)) / 2.0, ly_mid - 5, "5s", size=8.6, weight="600", fill=SLATE, anchor="middle", mono=True)

            # Claim lock (1.2s visual width)
            c_w = gx(start_s + 1.1) - gx(start_s)
            svg.rect(gx(start_s), bar_y, c_w, bar_h, fill=NAVY, rx=3)
            # RPC dispatch (2.3s visual width)
            d_x = gx(start_s + 1.2)
            d_w = gx(start_s + 3.8) - d_x
            svg.rect(d_x, bar_y, d_w, bar_h, fill=TEAL, rx=3)
            svg.text(gx(start_s + 4.3), ly_mid + 3.5, "200 OK", size=9.2, weight="700", fill=TEAL, mono=True)

        elif status == "429":
            prev_x = gx(start_s - 5)
            svg.line(prev_x, ly_mid, gx(start_s) - 2, ly_mid, stroke=SLATE_LIGHT, stroke_width=1.2, dash="3,2", marker_end="arrow-slate")
            svg.text((prev_x + gx(start_s)) / 2.0, ly_mid - 5, "5s", size=8.6, weight="600", fill=SLATE, anchor="middle", mono=True)

            c_w = gx(start_s + 1.1) - gx(start_s)
            svg.rect(gx(start_s), bar_y, c_w, bar_h, fill=NAVY, rx=3)
            d_x = gx(start_s + 1.2)
            d_w = cb_x - d_x
            svg.rect(d_x, bar_y, d_w, bar_h, fill=CRIMSON, rx=3)
            svg.badge(cb_x + 8, bar_y, 178, 20, "HTTP 429 / RESOURCE_EXHAUSTED", bg=CRIMSON, fg=CARD_BG, stroke=CRIMSON, size=8.8)

        else:
            # Ghosted scheduled slot
            g_w = gx(start_s + 3.6) - gx(start_s)
            svg.rect(gx(start_s), bar_y, g_w, bar_h, fill="url(#hatch-abort)", stroke=CRIMSON_MID, stroke_width=1.1, rx=3, dash="3,2")

    # Vertical Circuit Breaker trip line at t=18.2s
    svg.line(cb_x, gy0 + 3 * lane_h - 4, cb_x, gy1, stroke=CRIMSON, stroke_width=2.0, dash="5,3")

    # Callout box cleanly to the LEFT of cb_x (x=656..828, cb_x=840 -> 12px gap)
    cb_box_x = gx0 + 8
    cb_box_y = gy0 + 4.55 * lane_h
    cb_box_w = 172
    cb_box_h = 94
    svg.callout_box(
        cb_box_x, cb_box_y, cb_box_w, cb_box_h,
        [
            ("CIRCUIT BREAKER TRIPPED", CRIMSON, "700"),
            ("1. Breaks wave loop at #4", NAVY, "600"),
            ("2. #5..#8 aborted (0 RPCs)", SLATE_DARK, "500"),
            ("3. #4..#8 re-armed in pool", NAVY, "600"),
            ("4. waitingForRefill = true", CRIMSON, "600"),
        ],
        bg=CARD_BG, border=CRIMSON_MID, accent=CRIMSON,
    )
    svg.line(cb_box_x + cb_box_w, cb_box_y + cb_box_h / 2.0, cb_x - 3, cb_box_y + cb_box_h / 2.0, stroke=CRIMSON, stroke_width=1.2, marker_end="arrow-crimson")

    # Panel B Legend strip at bottom of card
    ly_b = by_card + 444
    svg.rect(bx_card + 16, ly_b, bw_card - 32, 38, fill=CARD_BG, stroke=GRID, stroke_width=1.0, rx=6)
    items_b = [
        (bx_card + 28, NAVY, "O_EXCL Claim"),
        (bx_card + 136, TEAL, "HTTP 200 OK"),
        (bx_card + 242, CRIMSON, "HTTP 429 Trip"),
        (bx_card + 356, "url(#hatch-abort)", "Aborted / Re-Armed"),
    ]
    for ix, fill_col, lbl in items_b:
        stroke_c = CRIMSON_MID if "url(" in fill_col else "none"
        svg.rect(ix, ly_b + 13, 14, 12, fill=fill_col, stroke=stroke_c, stroke_width=1.0, rx=2.5)
        svg.text(ix + 20, ly_b + 23, lbl, size=9.8, weight="600", fill=NAVY)

    # Footer
    svg.text(
        36,
        610,
        "Verified against v0.9.0: src/core/hub-resumer-engine.ts (dispatchPoolRefill, maxConcurrentResumes=10, resumeStaggerSeconds=5, quotaExhausted abort), src/core/claim-ledger.ts.",
        size=9.4,
        weight="400",
        fill=SLATE,
    )

    return svg.render()


# =============================================================================
# GRAPH 3: Active Model Resolution Waterfall & Switch Detection Latency
# =============================================================================
def build_graph_03() -> str:
    svg = SvgBuilder(1120, 660, "Active Model Resolution Waterfall and Switch Detection Latency")
    add_standard_arrow_markers(svg)

    svg.add_def(
        '    <pattern id="hatch-blind" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">\n'
        f'      <line x1="0" y1="0" x2="0" y2="8" stroke="{AMBER_MID}" stroke-width="1.8"/>\n'
        "    </pattern>"
    )
    svg.add_def(
        '    <linearGradient id="poll-band" x1="0" y1="0" x2="1" y2="0">\n'
        f'      <stop offset="0%" stop-color="{BLUE}" stop-opacity="0.22"/>\n'
        f'      <stop offset="50%" stop-color="{BLUE}" stop-opacity="0.34"/>\n'
        f'      <stop offset="100%" stop-color="{BLUE}" stop-opacity="0.16"/>\n'
        "    </linearGradient>"
    )

    add_header(
        svg,
        "Active Model Resolution Waterfall & Switch Detection Latency",
        "v0.9.0 IDE 5-Step Precedence + 7-Tier Cold Start | App Hub 256 KB Transcript Dual-Pool Mapping | Focus (~0.5s) vs Polling (0-60s) Latency",
        "FIG 03 · v0.9.0",
    )

    # =========================================================================
    # PANEL A (TOP): Active Model Resolution Waterfall (IDE Left, App Hub Right)
    # =========================================================================
    ax, ay, aw, ah = 30.0, 90.0, 1060.0, 314.0
    svg.rect(ax, ay, aw, ah, fill=CANVAS_BG, stroke=GRID, stroke_width=1.1, rx=10)

    # Split divider between IDE (left 696px) and App Hub (right 364px)
    split_x = ax + 706.0
    svg.line(split_x, ay + 14, split_x, ay + ah - 14, stroke=BORDER, stroke_width=1.1, dash="4,3")

    # --- LEFT SIDE: IDE resolveActiveModelId() ---
    svg.text(ax + 18, ay + 26, "A1. IDE Active Model Resolution Waterfall — resolveActiveModelId()", size=12.8, weight="700", fill=NAVY)
    svg.text(ax + 18, ay + 43, "First matching tier wins; falls through sequentially on cold start or missing signals", size=10.2, weight="400", fill=SLATE)

    steps = [
        ("P1", "Explicit VS Code Config", "gemini.model (modelSelectionConfigKey)", "Global Override", BLUE, BLUE_LIGHT, BLUE_MID, 662),
        ("P2", "Active Transcript Tail", "16 KB head + 64 KB tail: <USER_SETTINGS_CHANGE> / PLANNER_RESPONSE", "Primary Signal", TEAL, TEAL_LIGHT, TEAL_MID, 636),
        ("P3", "Sticky State Cache", "lastActiveModelId retained across ticks (prevents pool bouncing)", "Anti-Bounce", PURPLE, PURPLE_LIGHT, PURPLE_MID, 594),
        ("P4", "Quota Delta Tracking", "Model whose remainingFraction dropped > 0.0001 vs previous tick", "Delta Fallback", AMBER, AMBER_LIGHT, AMBER_MID, 552),
        ("P5", "Deterministic 7-Tier Cold Start", "selectDeterministicDefaultModel() — skips disabled models", "Cold Start", NAVY, SUBTLE_BG, BORDER, 510),
    ]

    sx0 = ax + 18.0
    sy0 = ay + 56.0
    row_h = 33.0
    row_gap = 6.0

    for i, (prio, title, desc, tag, col, bg, bdr, bar_w) in enumerate(steps):
        ry = sy0 + i * (row_h + row_gap)
        # Tapered funnel bar
        svg.rect(sx0, ry, bar_w, row_h, fill=CARD_BG, stroke=bdr, stroke_width=1.2, rx=6)
        # Priority pill on left
        svg.rect(sx0, ry, 38, row_h, fill=col, rx=6)
        svg.rect(sx0 + 32, ry, 6, row_h, fill=col)
        svg.text(sx0 + 19, ry + 20.5, prio, size=10.8, weight="700", fill=CARD_BG, anchor="middle", mono=True)
        # Title & detail
        svg.text(sx0 + 48, ry + 14.5, title, size=10.8, weight="700", fill=NAVY)
        svg.text(sx0 + 48, ry + 27.5, desc, size=9.4, weight="400", fill=SLATE_DARK)
        # Right badge inside bar
        svg.badge(sx0 + bar_w - 104, ry + 6.5, 96, 20, tag, bg=bg, fg=col, stroke=bdr, size=8.9, mono=False)

        # Downward fallthrough arrow between bars
        if i < len(steps) - 1:
            svg.line(sx0 + 19, ry + row_h, sx0 + 19, ry + row_h + row_gap, stroke=SLATE_LIGHT, stroke_width=1.4)

    # 7-Tier Cold-Start Strip beneath P5
    t_y = sy0 + 5 * (row_h + row_gap) + 8.0
    svg.text(sx0, t_y - 2, "P5 7-Tier Cold-Start Order:", size=9.6, weight="700", fill=NAVY)
    tiers = [
        ("T1", "Server Default"),
        ("T2", "Gemini 4+ (M)"),
        ("T3", "Flash (Med)"),
        ("T4", "Flash (High)"),
        ("T5", "Any Flash"),
        ("T6", "Placeholder"),
        ("T7", "First Enabled"),
    ]
    chip_w = 87.0
    chip_gap = 10.0
    chip_y = t_y + 6.0
    for idx, (tid, tlbl) in enumerate(tiers):
        cx = sx0 + idx * (chip_w + chip_gap)
        fill_c = BLUE_LIGHT if idx < 2 else CARD_BG
        stroke_c = BLUE_MID if idx < 2 else BORDER
        svg.rect(cx, chip_y, chip_w, 34, fill=fill_c, stroke=stroke_c, stroke_width=1.0, rx=5)
        svg.text(cx + chip_w / 2.0, chip_y + 13.5, tid, size=9.4, weight="700", fill=BLUE if idx < 2 else NAVY, anchor="middle", mono=True)
        svg.text(cx + chip_w / 2.0, chip_y + 26.5, tlbl, size=8.8, weight="500", fill=SLATE_DARK, anchor="middle")
        if idx < len(tiers) - 1:
            svg.line(cx + chip_w + 1, chip_y + 17, cx + chip_w + chip_gap - 2, chip_y + 17, stroke=SLATE_LIGHT, stroke_width=1.2, marker_end="arrow-slate")

    # --- RIGHT SIDE: APP HUB transcript-resolver.ts ---
    hx = split_x + 18.0
    hw = ax + aw - hx - 16.0  # ~320px
    svg.text(hx, ay + 26, "A2. App Hub Dual-Pool Resolver", size=12.8, weight="700", fill=NAVY)
    svg.text(hx, ay + 43, "src/core/transcript-resolver.ts (per root chat)", size=10.2, weight="400", fill=SLATE)

    # Stage 1 box
    s1_y = ay + 58.0
    svg.rect(hx, s1_y, hw, 52, fill=CARD_BG, stroke=BLUE_MID, stroke_width=1.2, rx=7)
    svg.rect(hx, s1_y, 5, 52, fill=BLUE, rx=2.5)
    svg.text(hx + 14, s1_y + 19, "1. Read 256 KB Tail of transcript.jsonl", size=10.8, weight="700", fill=NAVY)
    svg.text(hx + 14, s1_y + 34, "brain/<cascadeId>/.system_generated/logs/", size=9.2, weight="500", fill=SLATE, mono=True)
    svg.text(hx + 14, s1_y + 46, "Seek end - 262,144 B (bounded I/O per chat)", size=9.1, weight="400", fill=SLATE_DARK)

    # Arrow 1->2
    svg.line(hx + hw / 2.0, s1_y + 52, hx + hw / 2.0, s1_y + 70, stroke=NAVY, stroke_width=1.4, marker_end="arrow-navy")

    # Stage 2 box
    s2_y = s1_y + 73.0
    svg.rect(hx, s2_y, hw, 54, fill=CARD_BG, stroke=TEAL_MID, stroke_width=1.2, rx=7)
    svg.rect(hx, s2_y, 5, 54, fill=TEAL, rx=2.5)
    svg.text(hx + 14, s2_y + 19, "2. Reverse-Scan Latest Model Signal", size=10.8, weight="700", fill=NAVY)
    svg.text(hx + 14, s2_y + 34, "PLANNER_RESPONSE.model slug (preferred)", size=9.4, weight="500", fill=SLATE_DARK)
    svg.text(hx + 14, s2_y + 47, "or Model Selection tag -> inferQuotaPoolFromModel()", size=9.2, weight="400", fill=SLATE)

    # Fork arrows to 2 pools
    fork_y = s2_y + 54.0
    mid_x = hx + hw / 2.0
    left_cx = hx + hw * 0.24
    right_cx = hx + hw * 0.76
    s3_y = fork_y + 24.0
    svg.line(mid_x, fork_y, mid_x, fork_y + 10, stroke=NAVY, stroke_width=1.3)
    svg.line(left_cx, fork_y + 10, right_cx, fork_y + 10, stroke=NAVY, stroke_width=1.3)
    svg.line(left_cx, fork_y + 10, left_cx, s3_y - 3, stroke=TEAL, stroke_width=1.4, marker_end="arrow-teal")
    svg.line(right_cx, fork_y + 10, right_cx, s3_y - 3, stroke=PURPLE, stroke_width=1.4, marker_end="arrow-purple")

    # Pool cards
    pool_w = (hw - 12.0) / 2.0
    # Gemini pool
    svg.rect(hx, s3_y, pool_w, 72, fill=TEAL_LIGHT, stroke=TEAL_MID, stroke_width=1.3, rx=7)
    svg.badge(hx + 10, s3_y + 8, pool_w - 20, 20, 'Pool: "gemini"', bg=TEAL, fg=CARD_BG, stroke=TEAL, size=9.6)
    svg.text(hx + pool_w / 2.0, s3_y + 44, "Gemini Models", size=10.0, weight="700", fill=NAVY, anchor="middle")
    svg.text(hx + pool_w / 2.0, s3_y + 59, "(Default if unresolved)", size=9.0, weight="500", fill=SLATE_DARK, anchor="middle")

    # 3P pool
    p3_x = hx + pool_w + 12.0
    svg.rect(p3_x, s3_y, pool_w, 72, fill=PURPLE_LIGHT, stroke=PURPLE_MID, stroke_width=1.3, rx=7)
    svg.badge(p3_x + 10, s3_y + 8, pool_w - 20, 20, 'Pool: "3p"', bg=PURPLE, fg=CARD_BG, stroke=PURPLE, size=9.6)
    svg.text(p3_x + pool_w / 2.0, s3_y + 44, "Claude / GPT / o1 / o3", size=9.8, weight="700", fill=NAVY, anchor="middle")
    svg.text(p3_x + pool_w / 2.0, s3_y + 59, "Anthropic & OpenAI regex", size=8.9, weight="500", fill=SLATE_DARK, anchor="middle")

    svg.text(hx + hw / 2.0, ay + ah - 12, "Pools arm, throttle & dispatch refills independently", size=9.5, weight="600", fill=SLATE_DARK, anchor="middle")

    # =========================================================================
    # PANEL B (BOTTOM): Switch Detection Latency Timeline
    # =========================================================================
    bx, by, bw, bh = 30.0, 418.0, 1060.0, 204.0
    svg.rect(bx, by, bw, bh, fill=CANVAS_BG, stroke=GRID, stroke_width=1.1, rx=10)
    svg.text(bx + 18, by + 26, "B. Model Switch Detection Latency: Dropdown Blind Spot vs Focus Trigger (~0.5s) vs Background Poll (0-60s)", size=12.8, weight="700", fill=NAVY)
    svg.text(bx + 18, by + 43, "Compares time from first prompt flush (transcript.jsonl write) to Status Bar & Resumer active-model synchronization", size=10.2, weight="400", fill=SLATE)

    # Timeline coordinates
    lbl_end = bx + 182.0      # 212
    blind_x0 = lbl_end + 8.0  # 220
    t0_x = blind_x0 + 184.0   # 404 (First message sent: t = 0s)
    t60_x = bx + bw - 26.0    # 1064 (t = 60s -> width 660px => 11.0px/s)
    tl_y0 = by + 62.0         # 480
    tl_y1 = by + 168.0        # 586
    tl_h = tl_y1 - tl_y0      # 106

    def sx(sec: float) -> float:
        return t0_x + (sec / 60.0) * (t60_x - t0_x)

    # Timeline card plot area
    svg.rect(blind_x0, tl_y0, t60_x - blind_x0, tl_h, fill=CARD_BG, stroke=GRID, stroke_width=1.0)

    # Pre-first-message Blind Spot shaded zone
    svg.rect(blind_x0, tl_y0, t0_x - blind_x0, tl_h, fill=AMBER_LIGHT, opacity=0.85)
    svg.rect(blind_x0, tl_y0, t0_x - blind_x0, tl_h, fill="url(#hatch-blind)", opacity=0.45)

    # Vertical gridlines for 0s..60s
    for sec in range(0, 61, 10):
        x = sx(sec)
        svg.line(x, tl_y0, x, tl_y1, stroke=NAVY if sec == 0 else GRID, stroke_width=2.0 if sec == 0 else 1.0)
        svg.line(x, tl_y1, x, tl_y1 + 5, stroke=SLATE, stroke_width=1.1)
        svg.text(x, tl_y1 + 18, f"t={sec}s" if sec == 0 else f"+{sec}s", size=9.8, weight="700" if sec == 0 else "500", fill=NAVY if sec == 0 else SLATE, anchor="middle", mono=True)

    # Blind Spot label on X-axis
    svg.line(blind_x0, tl_y1, blind_x0, tl_y1 + 5, stroke=AMBER, stroke_width=1.2)
    svg.text(blind_x0 + 4, tl_y1 + 18, "Dropdown Changed", size=9.5, weight="700", fill=AMBER, anchor="start")
    svg.text((blind_x0 + t0_x) / 2.0, tl_y1 + 31, "(unobserved pre-send window)", size=8.8, weight="500", fill=SLATE, anchor="middle")
    svg.text((t0_x + t60_x) / 2.0, tl_y1 + 32, "Elapsed Time After First Message Flushes Transcript to Disk (seconds)", size=10.2, weight="600", fill=SLATE_DARK, anchor="middle")

    # Track divider
    mid_tl_y = tl_y0 + tl_h / 2.0
    svg.line(t0_x, mid_tl_y, t60_x, mid_tl_y, stroke=SUBTLE_BG, stroke_width=1.2)

    # Blind spot callout centered inside the blind spot zone
    svg.rect(blind_x0 + 10, tl_y0 + 18, (t0_x - blind_x0) - 20, 72, fill=CARD_BG, stroke=AMBER_MID, stroke_width=1.1, rx=6)
    svg.text((blind_x0 + t0_x) / 2.0, tl_y0 + 36, "UI Dropdown Blind Spot", size=10.3, weight="700", fill=AMBER, anchor="middle")
    svg.text((blind_x0 + t0_x) / 2.0, tl_y0 + 52, "No local RPC exposes", size=9.3, weight="500", fill=SLATE_DARK, anchor="middle")
    svg.text((blind_x0 + t0_x) / 2.0, tl_y0 + 66, "transient dropdown state", size=9.3, weight="500", fill=SLATE_DARK, anchor="middle")
    svg.text((blind_x0 + t0_x) / 2.0, tl_y0 + 81, "until 1st message sent", size=9.3, weight="700", fill=NAVY, anchor="middle")

    # Track 1 (Top): Event-Driven Focus / Editor Trigger (~0.5s debounce)
    tr1_y = tl_y0 + 27.0
    svg.text(bx + 18, tr1_y - 3, "Event-Driven Trigger", size=10.6, weight="700", fill=TEAL)
    svg.text(bx + 18, tr1_y + 11, "Window Focus / Editor Switch", size=9.3, weight="500", fill=SLATE)

    # Bar at 0..0.5s (crisp narrow teal bar + clean pin + leader arrow)
    svg.rect(t0_x + 1, tr1_y - 10, 5.5, 20, fill=TEAL, rx=2.0)
    svg.circle(t0_x + 6.5, tr1_y, 3.8, fill=TEAL, stroke=CARD_BG, stroke_width=1.5)
    svg.line(t0_x + 11.5, tr1_y, sx(6.5), tr1_y, stroke=TEAL, stroke_width=1.3, marker_end="arrow-teal")
    svg.rect(sx(7.0), tr1_y - 16, 336, 32, fill=TEAL_LIGHT, stroke=TEAL_MID, stroke_width=1.1, rx=6)
    svg.text(sx(7.0) + 10, tr1_y - 2, "~0.5s Detection (500ms scheduleDebouncedTick)", size=10.2, weight="700", fill=TEAL)
    svg.text(sx(7.0) + 10, tr1_y + 11, "onDidChangeWindowState / onDidChangeActiveTextEditor -> instant sync", size=9.1, weight="500", fill=SLATE_DARK)

    # Track 2 (Bottom): Background Polling Loop (0-60s uniform)
    tr2_y = mid_tl_y + 27.0
    svg.text(bx + 18, tr2_y - 3, "Background Poll Loop", size=10.6, weight="700", fill=BLUE)
    svg.text(bx + 18, tr2_y + 11, "checkInterval = 60s (default)", size=9.3, weight="500", fill=SLATE)

    # Uniform 0..60s window band
    svg.rect(t0_x + 1, tr2_y - 13, (t60_x - t0_x) - 2, 26, fill="url(#poll-band)", stroke=BLUE_MID, stroke_width=1.2, rx=4)
    # Mean marker at 30s
    svg.line(sx(30), tr2_y - 13, sx(30), tr2_y + 13, stroke=BLUE, stroke_width=2.0, dash="3,2")
    svg.circle(sx(30), tr2_y, 4.0, fill=BLUE, stroke=CARD_BG, stroke_width=1.4)
    svg.text(sx(15), tr2_y + 3.8, "0 - 60s Uniform Polling Window", size=10.0, weight="700", fill=BLUE, anchor="middle")
    svg.badge(sx(30) + 8, tr2_y - 10, 96, 20, "Mean: 30s", bg=CARD_BG, fg=BLUE, stroke=BLUE_MID, size=9.4)
    svg.badge(t60_x - 104, tr2_y - 10, 96, 20, "Worst: 60s", bg=BLUE, fg=CARD_BG, stroke=BLUE, size=9.4)

    # First-message vertical marker label at top of t=0s line
    svg.badge(t0_x - 62, tl_y0 - 11, 124, 19, "t = 0s: 1st Prompt Sent", bg=NAVY, fg=CARD_BG, stroke=NAVY, size=8.9)

    # Footer
    svg.text(
        36,
        641,
        "Verified against v0.9.0: src/auto-resumer.ts (resolveActiveModelId, selectDeterministicDefaultModel, 16KB+64KB tail), src/core/transcript-resolver.ts (256KB tail), src/extension.ts (500ms / 60s).",
        size=9.4,
        weight="400",
        fill=SLATE,
    )

    return svg.render()


def main() -> None:
    out_dir = os.path.dirname(os.path.abspath(__file__))
    outputs = [
        ("01-dual-window-quota-polling.svg", build_graph_01()),
        ("02-overflow-fuse-and-stagger.svg", build_graph_02()),
        ("03-model-detection-latency.svg", build_graph_03()),
    ]

    for filename, content in outputs:
        if "foreignObject" in content:
            raise RuntimeError(f"Forbidden <foreignObject> detected in {filename}")
        # Validate well-formed XML
        ET.fromstring(content)
        out_path = os.path.join(out_dir, filename)
        with open(out_path, "w", encoding="utf-8") as fh:
            fh.write(content)
        print(f"Generated {filename} ({len(content):,} bytes, well-formed XML, 0 foreignObject)")


if __name__ == "__main__":
    main()
