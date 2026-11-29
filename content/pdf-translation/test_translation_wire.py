"""不依赖引擎与网络，跨语言协议使用同一输出夹具。"""
import json
import unittest
from pathlib import Path
from batch_adapter import parse_outputs, prompt


class TranslationWireTests(unittest.TestCase):
    def test_shared_outputs(self):
        cases = json.loads(Path(__file__).with_name('translation-wire-cases.json').read_text(encoding='utf8'))
        rows = [dict(id='1', text='First'), dict(id='2', text='Second')]
        for case in cases:
            with self.subTest(case=case['name']):
                self.assertEqual(parse_outputs(case['raw'], rows), case['expected'])

    def test_new_prompt_has_no_layout_contract(self):
        value = prompt([dict(id='1', text='First', label='left/top/12')], 'zh-CN', numbered=True)
        self.assertNotIn('left/top/12', value)
        self.assertNotIn('exactly', value)


if __name__ == '__main__':
    unittest.main()
