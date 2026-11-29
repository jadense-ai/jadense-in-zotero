"""使用引擎真实的排版单元检查中文字号、邻栏和公式，输入全部为合成文段。"""
import unittest
from types import SimpleNamespace
import pymupdf
from babeldoc.format.pdf.document_il import il_version_1 as il
from chinese_typesetting import ChineseTypesetting


def paragraph(text, box, label='text', size=10):
    style = il.PdfStyle(font_id='F1', font_size=size)
    run = il.PdfSameStyleUnicodeCharacters(unicode=text, pdf_style=style)
    return il.PdfParagraph(unicode=text, pdf_style=style, xobj_id=0, debug_id=text, layout_label=label,
                           box=il.Box(*box), pdf_paragraph_composition=[il.PdfParagraphComposition(pdf_same_style_unicode_characters=run)])


def render(paragraphs, figures=()):
    engine = object.__new__(ChineseTypesetting)
    font = pymupdf.Font('cjk')
    engine.font_mapper = SimpleNamespace(fontid2font={}, base_font=font, map=lambda *args: font)
    engine.translation_config = SimpleNamespace(watermark_output_mode=None, progress_monitor=None, raise_if_cancelled=lambda: None)
    page = il.Page(pdf_font=[il.PdfFont(font_id='F1')], pdf_paragraph=paragraphs, pdf_figure=list(figures),
                   cropbox=il.Cropbox(box=il.Box(0, 0, 240, 240)), page_number=0)
    engine.typesetting_document(il.Document(page=[page]))
    return [[part.pdf_character for part in p.pdf_paragraph_composition] for p in paragraphs]


class ChineseLayoutTests(unittest.TestCase):
    def test_dense_paragraph_does_not_shrink_other_text_or_heading(self):
        wide = paragraph('实验结果', (10, 120, 110, 144))
        dense = paragraph('研究结果表明' * 20, (10, 10, 50, 49), 'table')
        heading = paragraph('方法', (5, 190, 150, 220), 'title', 16)
        body, tight, title = render([wide, dense, heading])
        self.assertEqual({c.pdf_style.font_size for c in body}, {10})
        self.assertEqual({c.pdf_style.font_size for c in title}, {16})
        self.assertLess(tight[0].pdf_style.font_size, 10)
        self.assertEqual(''.join(c.char_unicode for c in tight), dense.unicode)

    def test_adjacent_cells_keep_punctuation_and_text_within_cell(self):
        left = paragraph('实验结果。', (10, 10, 50, 23), 'table')
        right = paragraph('国', (51, 10, 64, 23), 'table')
        first, second = render([left, right])
        self.assertEqual(''.join(c.char_unicode for c in first), left.unicode)
        self.assertLessEqual(max(c.box.x2 for c in first), left.box.x2 + 0.01)
        self.assertGreaterEqual(second[0].box.x, right.box.x)
        # 两个独立灰度蒙版取真实墨迹交集，PDF 通用字体行框会高估重叠。
        def mask(chars):
            with pymupdf.open() as doc:
                page = doc.new_page(width=80, height=40)
                writer = pymupdf.TextWriter(page.rect)
                font = pymupdf.Font('cjk')
                for c in chars:
                    writer.append((c.box.x, 40 - c.box.y), c.char_unicode, font=font, fontsize=c.pdf_style.font_size)
                writer.write_text(page)
                pixels = page.get_pixmap(matrix=pymupdf.Matrix(6, 6), colorspace=pymupdf.csGRAY)
                return {i for i, v in enumerate(pixels.samples) if v < 128}
        left_ink, right_ink = mask(first), mask(second)
        self.assertTrue(left_ink and right_ink)
        self.assertFalse(left_ink & right_ink)

    def test_mixed_text_and_superscript_formula_leave_clearance_on_the_next_line(self):
        body = paragraph('参见Ref. ', (10, 60, 75, 120))
        style = il.PdfStyle(font_id='F1', font_size=7)
        glyph = il.PdfCharacter(char_unicode='2', pdf_character_id=2, pdf_style=style, box=il.Box(0, 0, 4, 7),
                                visual_bbox=il.VisualBbox(box=il.Box(0, 0, 4, 7)))
        formula = il.PdfFormula(box=glyph.box, pdf_character=[glyph], x_offset=0, y_offset=5, x_advance=0)
        body.pdf_paragraph_composition.append(il.PdfParagraphComposition(pdf_formula=formula))
        body.pdf_paragraph_composition.extend(paragraph('实验结果见附表。', (0, 0, 1, 1)).pdf_paragraph_composition)
        chars, = render([body])
        self.assertEqual(''.join(c.char_unicode for c in chars), '参见Ref. 2实验结果见附表。')
        exponent = next(c for c in chars if c.char_unicode == '2')
        self.assertEqual(exponent.pdf_style.font_size, 7)
        self.assertGreater(exponent.box.y, chars[0].box.y)
        self.assertLessEqual(max(c.box.y2 for c in chars if c.box.y < chars[0].box.y), chars[0].box.y)
        self.assertEqual(style.font_size, 7)

    def test_uses_available_space_before_next_paragraph(self):
        body = paragraph('学术' * 7, (10, 100, 83, 114))
        below = paragraph('下段', (10, 60, 83, 75))
        lines, _ = render([body, below])
        self.assertEqual({c.pdf_style.font_size for c in lines}, {10})
        self.assertGreaterEqual(min(c.box.y for c in lines), below.box.y2)
        self.assertGreater(len({c.box.y for c in lines}), 1)

    def test_chart_below_caption_blocks_expansion(self):
        caption = paragraph('图一：实验结果。' * 2, (10, 98, 70, 110), 'figure_caption')
        chart = il.PdfFigure(box=il.Box(0, 45, 93, 97))
        chars, = render([caption], [chart])
        self.assertLess(chars[0].pdf_style.font_size, 10)
        self.assertTrue(all(c.box.y >= chart.box.y2 for c in chars))
        self.assertEqual(''.join(c.char_unicode for c in chars), caption.unicode)
