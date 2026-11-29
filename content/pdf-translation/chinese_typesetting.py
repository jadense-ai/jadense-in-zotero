"""中文译文逐段排版。沿用 BabelDOC 的字体映射、公式变换和 PDF 写入器。
SPDX-License-Identifier: AGPL-3.0-or-later
"""
from functools import lru_cache
from math import isfinite
from typing import NamedTuple

from babeldoc.format.pdf.document_il import il_version_1 as il
from babeldoc.format.pdf.document_il.midend.typesetting import Typesetting
from rtree.index import Index


@lru_cache(maxsize=32)
def font_face(source):
    """读取实际嵌入字体的设计单位，系统字体回退可能产生不同的字形边界。"""
    import freetype
    return freetype.Face(source) if isinstance(source, str) else freetype.Face.from_bytes(source.buffer)


@lru_cache(maxsize=8192)
def outline(source, glyph_id):
    """按字体文件缓存 em 度量，渐进快照可复用同一份轮廓。"""
    import freetype
    face = font_face(source)
    face.load_glyph(glyph_id, freetype.FT_LOAD_NO_SCALE | freetype.FT_LOAD_NO_HINTING)
    m = face.glyph.metrics
    return tuple(x / face.units_per_EM for x in (
        m.horiBearingX, m.horiBearingY - m.height, m.horiBearingX + m.width, m.horiBearingY))


def glyph_ink(font, character):
    """返回相对基线的可见边界；未能读取轮廓时采用字体度量。"""
    try:
        path = getattr(font, 'font_path', None)
        return outline(str(path) if path else font, font.has_glyph(ord(character)))
    except Exception:  # 部分字体驱动抛出自己的错误类型，测量失败仅回退该字形。
        return 0, font.descender, font.char_lengths(character, 1)[0], font.ascender


class Slot(NamedTuple):
    unit: object
    advance: float
    shift: float
    bottom: float
    top: float


def measure(unit):
    """同时保留步进和墨迹外沿，公式的附属图形也随原公式定位。"""
    if unit.unicode:
        size = unit.font_size
        left, bottom, right, top = (v * size for v in glyph_ink(unit.font, unit.unicode))
    elif unit.formular:
        f = unit.formular
        boxes = [f.box] + [c.visual_bbox.box for c in f.pdf_character if c.visual_bbox and c.visual_bbox.box]
        boxes.extend(obj.box for obj in (*f.pdf_curve, *f.pdf_form) if obj.box)
        left = min(b.x for b in boxes) - f.box.x + (f.x_offset or 0)
        right = max(b.x2 for b in boxes) - f.box.x + (f.x_offset or 0)
        bottom = min(b.y for b in boxes) - f.box.y + (f.y_offset or 0)
        top = max(b.y2 for b in boxes) - f.box.y + (f.y_offset or 0)
    else:
        char = unit.char
        ink = char.visual_bbox.box if char.visual_bbox else char.box
        left, right = ink.x - char.box.x, ink.x2 - char.box.x
        bottom, top = ink.y - char.box.y, ink.y2 - char.box.y
    shift = max(0, -left)
    return Slot(unit, shift + max(right, unit.width), shift, bottom, top)


class PageSpace:
    """同页原始段框、图像、图表和线条共用索引。在重排前冻结边界。"""
    def __init__(self, page):
        self.bounds = page.cropbox and page.cropbox.box
        # 旋转 PDF 的段落仍使用未旋转坐标；部分 CropBox 是旋转后的反向对角点。
        if not self.bounds or self.bounds.x >= self.bounds.x2 or self.bounds.y >= self.bounds.y2:
            self.bounds = page.mediabox and page.mediabox.box
        self.index = Index()
        self.items = []
        obstacles = [*page.pdf_paragraph, *page.pdf_figure, *page.pdf_character,
                     *page.pdf_curve, *page.pdf_form, *page.pdf_rectangle]
        obstacles.extend(layout for layout in page.page_layout
                         if (layout.class_name or '').lower() in {'figure', 'table', 'isolate_formula'})
        for obj in obstacles:
            b = obj.box
            if b and all(v is not None and isfinite(v) for v in (b.x, b.y, b.x2, b.y2)) and b.x <= b.x2 and b.y <= b.y2:
                self.reserve(obj, b)

    def reserve(self, obj, b):
        self.index.insert(len(self.items), (b.x, b.y, b.x2, b.y2))
        self.items.append((obj, b))

    def available(self, paragraph, size):
        """只向同栏下方借空间；表格、图注和不确定类型沿用自己的段框。"""
        b, p = paragraph.box, self.bounds or paragraph.box
        left, right = max(p.x, b.x), min(p.x2, b.x2)
        top, bottom = min(p.y2, b.y2), max(p.y, b.y)
        if right <= left or top <= bottom:
            return None
        body = (paragraph.layout_label or '').lower() in {'text', 'plain text', 'paragraph_hybrid'}
        floor = max(p.y, bottom - max(top - bottom, 2 * size)) if body else bottom
        hang = min(p.x2, right + size * 0.5) if body else right
        region = left, floor, hang, top
        for i in sorted(self.index.intersection(region)):
            obj, o = self.items[i]
            if obj is paragraph:
                continue
            x, y, x2, y2 = region
            # 表格、XObject 或背景外框可包含文字。借用空间仍受外框限制。
            if (isinstance(obj, (il.PageLayout, il.PdfRectangle, il.PdfFigure, il.PdfForm, il.PdfCurve))
                    and o.x <= left and o.x2 >= right and o.y <= bottom and o.y2 >= top):
                table = isinstance(obj, il.PageLayout) and obj.class_name.lower() == 'table'
                region = x, max(y, bottom if table else o.y), min(x2, right if table else o.x2), y2
                continue
            # 线条的几何厚度可能为零，留出微小间隙；只裁相交的可用区域。
            gap = 0.25
            if o.x2 + gap <= x or o.x - gap >= x2 or o.y2 + gap <= y or o.y - gap >= y2:
                continue
            candidates = [(x, y, min(x2, o.x - gap), y2), (max(x, o.x2 + gap), y, x2, y2),
                          (x, max(y, o.y2 + gap), x2, y2), (x, y, x2, min(y2, o.y - gap))]
            def score(rect):
                a, b0, c, d = rect
                original = max(0, min(right, c) - max(left, a)) * max(0, min(top, d) - max(bottom, b0))
                return original, max(0, c - a) * max(0, d - b0)
            region = max(candidates, key=score)
            if score(region)[0] <= 0:
                return None
        x, floor, hang, top = region
        box = il.Box(x, max(bottom, floor), min(right, hang), top)
        return box, floor, max(0, hang - box.x2)


def layout(slots, box, floor, hang, size, scale, indent):
    """只生成坐标；整段通过宽度与行间墨迹检查后才实例化字形和公式。"""
    width = (box.x2 - box.x) / scale
    placements = []
    start, ceiling, last_baseline = 0, box.y2, None
    while start < len(slots):
        x = size * 2 if start == 0 and indent else 0
        end, legal = start, start
        while end < len(slots):
            s = slots[end]
            if end > start:
                previous = slots[end - 1].unit
                if (previous.can_break_line or s.unit.can_break_line) and not (
                        s.unit.is_hung_punctuation or previous.is_cannot_appear_in_line_end_punctuation):
                    legal = end
            allowance = hang / scale if s.unit.is_hung_punctuation else 0
            if x + s.advance > width + allowance + 1e-6:
                if legal > start:
                    end = legal
                break
            x += s.advance
            end += 1
        if end == start:
            return None
        line = slots[start:end]
        ascent = max(s.top for s in line) * scale
        descent = min(s.bottom for s in line) * scale
        baseline = ceiling - ascent
        if last_baseline is not None:
            baseline = min(baseline, last_baseline - size * scale * 1.2)
        if baseline + descent < floor - 1e-6:
            return None
        x = box.x + (size * 2 * scale if start == 0 and indent else 0)
        for s in line:
            placements.append((s, x + s.shift * scale, baseline))
            x += s.advance * scale
        ceiling = baseline + descent - size * scale * 0.10
        last_baseline = baseline
        start = end
        while start < len(slots) and slots[start].unit.is_space:
            start += 1
    return placements


class ChineseTypesetting(Typesetting):
    """直接在每段寻找最大可用字号，原文和独立公式沿用上游透传。"""
    sources = None
    coverage = None

    def preprocess_document(self, document, pbar):
        for _ in document.page:
            pbar.advance()

    def render_page(self, page):
        self.space = PageSpace(page)
        super().render_page(page)

    def render_paragraph(self, paragraph, page, fonts):
        if not any(part.pdf_same_style_unicode_characters for part in paragraph.pdf_paragraph_composition):
            return super().render_paragraph(paragraph, page, fonts)
        units = self.create_typesetting_units(paragraph, fonts)
        slots = [measure(unit) for unit in units]
        size = (paragraph.pdf_style and paragraph.pdf_style.font_size) or next((u.font_size for u in units if u.font_size), 10)
        available = self.space.available(paragraph, size) if paragraph.box else None
        chosen = None
        if slots and available:
            box, floor, hang = available
            def trial(scale, lower):
                return layout(slots, box, lower, hang, size, scale, paragraph.first_line_indent)
            scale = 1.0
            chosen = trial(scale, box.y)
            if chosen is None and floor < box.y:
                chosen = trial(scale, floor)
            if chosen is None:
                low, high = 0., 1.
                for _ in range(12):
                    mid = (low + high) / 2
                    candidate = trial(mid, floor)
                    if candidate is None:
                        high = mid
                    else:
                        low, chosen = mid, candidate
                    if chosen and (high - low) * size < 0.05:
                        break
                scale = low
        if chosen is None:
            # 畸形/零面积段框只回退本段，保留对应原字符及译文缓存供再次排版。
            originals = (self.sources or {}).get(id(paragraph))
            if originals:
                paragraph.pdf_paragraph_composition = [c for p in originals for c in p.pdf_paragraph_composition]
                counts = self.coverage
                counts['translated'] -= 1
                counts['failed'] += 1
                counts['failedPages'] = sorted(set(counts['failedPages']) | {page.page_number})
                counts['failures']['layout_fit'] = counts['failures'].get('layout_fit', 0) + 1
            return super().render_paragraph(paragraph, page, fonts)
        compositions = []
        for slot, x, y in chosen:
            chars, curves, forms = slot.unit.relocate(x, y, scale).render()
            compositions.extend(il.PdfParagraphComposition(pdf_character=c) for c in chars)
            page.pdf_curve.extend(curves)
            page.pdf_form.extend(forms)
        paragraph.pdf_paragraph_composition = compositions
        paragraph.scale = scale
        self.space.reserve(None, il.Box(min(x - s.shift * scale for s, x, y in chosen),
                                        min(y + s.bottom * scale for s, x, y in chosen),
                                        max(x + (s.advance - s.shift) * scale for s, x, y in chosen),
                                        max(y + s.top * scale for s, x, y in chosen)))
        self._update_paragraph_render_order(paragraph)
