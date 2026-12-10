/** 验证消息格式与特权窗口的展示安全边界；流式 DOM 复用由 installed-XPI smoke 覆盖。 */
import { describe, expect, it, vi } from "vitest"
import katex from "katex"
import { renderChatMarkdown } from "./markdown"

describe("chat Markdown", () => {
  it("renders OCR-spaced citations and keeps currency, escaped dollars, code and incomplete formulas inert", () => {
    const citations = ['1-3', '3,4', '5-14', '15,16', '16', '17', '18', '19']
    const html = renderChatMarkdown(citations.map(value => `spectra $ ^{${value}} $ .`).join(' '))
    expect(html.match(/<math /g)).toHaveLength(citations.length)
    expect(html).not.toContain('$')
    expect(renderChatMarkdown('Energy $ E = mc^2 $ and \\( x_i \\).')).toContain('<msup>')
    expect(renderChatMarkdown('streaming $ ^{1-3}')).not.toContain('<math')
    expect(renderChatMarkdown('streaming $ ^{1-3} $')).toContain('<math')
    for (const text of ['Costs $5 and $10.', 'Costs $ 5 and $ 10.', '`$ ^{1-3} $`', '```latex\n$ ^{1-3} $\n```', '\\$ ^{1-3} \\$', 'unfinished $ ^{1-3}']) {
      expect(renderChatMarkdown(text)).not.toContain('<math')
    }
  })

  it("renders reading structure, streaming prefixes, unfinished fences and empty messages", () => {
    const html = renderChatMarkdown([
      "# 文献阅读", "", "**论点**与*证据*，~~旧结论~~。", "", "> 引用原文", "",
      "1. 检查方法", "   - 核对样本", "2. 比较结果", "",
      "```ts", 'const value = "<script>"', "```", "",
      "| 方法 | 得分 |", "| --- | ---: |", "| 基线 | 72 |", "| 改进 | 86 |",
      "", "行内 `a < b`", "下一行",
    ].join("\n"))
    for (const tag of ["h1", "strong", "em", "s", "blockquote", "ol", "ul", "li", "pre", "table", "thead", "tbody"]) {
      expect(html).toContain(`<${tag}>`)
    }
    expect(html).toContain('<code class="language-ts">')
    expect(html).toContain("&lt;script&gt;")
    expect(html).toContain("<code>a &lt; b</code><br />")
    expect(html).not.toContain("**论点**")
    const prefix = "## 回答\n\n**已完成的论点**\n\n"
    expect(renderChatMarkdown(`${prefix}下一段 *尚未完成`)).toContain("<strong>已完成的论点</strong>")
    expect(renderChatMarkdown(`${prefix}下一段 *已完成*`)).toContain("<em>已完成</em>")
    expect(renderChatMarkdown(`${prefix}\u0060\u0060\u0060js\nconst value = 1`)).toContain('<pre><code class="language-js">const value = 1')
    expect(renderChatMarkdown("")).toBe("")
  })

  it("renders inline/block formulas and keeps unsafe or malformed formula commands inert", () => {
    const html = renderChatMarkdown([
      "## 译文", "", "- **能量关系**：$E = mc^2$", "- 行内公式：$x_i = \\alpha + \\epsilon_i$", "- 括号公式：\\(a + b = c\\)",
      "", "$$", "\\int_0^1 x^2 \\, dx = \\frac{1}{3}", "$$",
      "", "\\[", "\\sum_{i=1}^{n} x_i", "\\]",
      "", "```latex", "\\operatorname{code_example}(x)", "```",
    ].join("\n"))
    expect(html).toContain('<span class="katex"><math')
    expect(html).toContain('<div class="katex-display"><span class="katex"><math')
    expect(html).toContain('<annotation encoding="application/x-tex">E = mc^2</annotation>')
    expect(html).toContain('<annotation encoding="application/x-tex">\\sum_{i=1}^{n} x_i</annotation>')
    expect(html).toContain('<code class="language-latex">\\operatorname{code_example}(x)')
    const bad = renderChatMarkdown('$\\href{javascript:alert(1)}{bad}$ and $\\frac{$')
    expect(bad).not.toContain("<a ")
    expect(bad).not.toContain("href=")
    expect(bad).toContain('class="jdx-math-error"')
  })

  it("escapes raw HTML instead of giving user/model text privileges in the chrome document", () => {
    const html = renderChatMarkdown('<script>alert(1)</script>\n<img src="file:///private" onerror="alert(1)"/>\n<svg onload="alert(1)"></svg>\n<iframe src="chrome://global/content/"></iframe>')
    expect(html).toContain("&lt;script&gt;")
    expect(html).not.toMatch(/<(script|img|svg|iframe)\b/)
  })

  it("keeps unsafe or local URLs inert without rejecting the message", () => {
    for (const url of [
      "javascript:alert(1)", "JaVaScRiPt:alert(1)", "javascript&#58;alert(1)", "javascript&colon;alert(1)",
      "data:text/html,hello", "file:///C:/private.txt", "chrome://global/content/", "resource://gre/modules/",
      "zotero://select/library/items/ABC", "//example.com/path", "../preferences.xhtml", "#local-window",
    ]) {
      const html = renderChatMarkdown(`**正常正文** [查看](${url})`)
      expect(html, url).toContain("<strong>正常正文</strong>")
      expect(html, url).not.toContain("<a ")
    }
  })

  it("keeps explicit web/email links, converts images to click-only links and avoids nested links", () => {
    const html = renderChatMarkdown('[论文](https://example.org/paper?q=a&b=c "标题")\nhttps://example.org\n[联系](mailto:author@example.org)\n![结果图](https://example.org/figure.png)')
    expect(html).toContain('href="https://example.org/paper?q=a&amp;b=c"')
    expect(html).toContain('href="mailto:author@example.org"')
    expect(html).toContain('target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer"')
    expect(html).toContain('href="https://example.org/figure.png"')
    expect(html).not.toContain("<img")
    const nested = renderChatMarkdown('[说明 ![结果图](https://example.org/figure.png)](https://example.org/paper)')
    expect(nested.match(/<a /g)).toHaveLength(1)
  })
})

it("reuses successful formula markup during streaming, but separates inline and block modes", () => {
  const render = vi.spyOn(katex, "renderToString")
  try {
    const formula = String.raw`\frac{Q_{931}}{17}`
    const first = renderChatMarkdown(`Inline $${formula}$.`)
    for (let frame = 0; frame < 120; frame += 1) {
      expect(renderChatMarkdown(`Inline $${formula}$. Frame ${frame}`).split("</math>")[0]).toBe(first.split("</math>")[0])
    }
    expect(render).toHaveBeenCalledTimes(1)
    expect(renderChatMarkdown(`$$${formula}$$`)).toContain('class="katex-display"')
    expect(render).toHaveBeenCalledTimes(2)
  } finally { render.mockRestore() }
})