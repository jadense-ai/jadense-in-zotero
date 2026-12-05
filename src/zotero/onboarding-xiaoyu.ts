/** 小玉拟人角色插画：沿用发现前沿的翡翠玉球与灵动眼神，独立样式与唯一渐变 ID，兼容 XHTML 与深浅主题。 */
const SVG_NS = "http://www.w3.org/2000/svg"
let sequence = 0

function svgEl(doc: Document, tag: string, attrs: Record<string, string> = {}) {
  const node = doc.createElementNS(SVG_NS, tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  return node
}

function appendDefs(doc: Document, svg: SVGElement, prefix: string) {
  const defs = svgEl(doc, "defs")

  const jade = svgEl(doc, "radialGradient", { id: prefix + "-jade", cx: ".34", cy: ".26", r: ".83" })
  for (const [offset, color] of [["0", "#76f2be"], [".36", "#36dda0"], [".74", "#16cf8c"], ["1", "#18bc86"]]) {
    jade.append(svgEl(doc, "stop", { offset, "stop-color": color }))
  }

  const lower = svgEl(doc, "radialGradient", { id: prefix + "-lower", gradientUnits: "userSpaceOnUse", cx: "64", cy: "117", r: "55" })
  for (const [offset, color, opacity] of [["0", "#ffffff", ".38"], [".32", "#e6fff6", ".2"], [".72", "#ffffff", ".04"], ["1", "#ffffff", "0"]]) {
    lower.append(svgEl(doc, "stop", { offset, "stop-color": color, "stop-opacity": opacity }))
  }

  const rim = svgEl(doc, "linearGradient", { id: prefix + "-rim", gradientUnits: "userSpaceOnUse", x1: "64", y1: "14", x2: "64", y2: "110" })
  for (const [offset, color, opacity] of [["0", "#ffffff", "0"], [".4", "#edfff9", ".04"], [".72", "#ffffff", ".26"], ["1", "#ffffff", ".62"]]) {
    rim.append(svgEl(doc, "stop", { offset, "stop-color": color, "stop-opacity": opacity }))
  }

  const shine = svgEl(doc, "radialGradient", { id: prefix + "-shine" })
  shine.append(
    svgEl(doc, "stop", { offset: "0", "stop-color": "#ffffff", "stop-opacity": ".28" }),
    svgEl(doc, "stop", { offset: "1", "stop-color": "#ffffff", "stop-opacity": "0" }),
  )

  const rimSoft = svgEl(doc, "filter", { id: prefix + "-rim-soft", x: "-20%", y: "-20%", width: "140%", height: "140%" })
  rimSoft.append(svgEl(doc, "feGaussianBlur", { stdDeviation: "3" }))

  const surfaceSoft = svgEl(doc, "filter", { id: prefix + "-surface-soft", x: "-6%", y: "-6%", width: "112%", height: "112%" })
  surfaceSoft.append(svgEl(doc, "feGaussianBlur", { stdDeviation: ".45" }))

  defs.append(jade, lower, rim, shine, rimSoft, surfaceSoft)
  svg.append(defs)
}

function appendOrb(doc: Document, parent: Element, prefix: string, animate: boolean) {
  const bob = svgEl(doc, "g", animate ? { class: "jdx-xiaoyu-bob" } : {})
  const body = svgEl(doc, "g", animate ? { class: "jdx-xiaoyu-body" } : {})

  const sphere = svgEl(doc, "g", { filter: `url(#${prefix}-surface-soft)` })
  sphere.append(
    svgEl(doc, "circle", { cx: "64", cy: "62", r: "48", fill: `url(#${prefix}-jade)` }),
    svgEl(doc, "circle", { cx: "64", cy: "62", r: "48", fill: `url(#${prefix}-lower)` }),
  )
  body.append(
    sphere,
    svgEl(doc, "circle", {
      cx: "64", cy: "62", r: "46.5", fill: "none",
      stroke: `url(#${prefix}-rim)`, "stroke-width": "5", filter: `url(#${prefix}-rim-soft)`,
    }),
    svgEl(doc, "ellipse", {
      cx: "43", cy: "31", rx: "21", ry: "14",
      transform: "rotate(-24 43 31)", fill: `url(#${prefix}-shine)`,
    }),
  )

  const eyes = svgEl(doc, "g", { class: animate ? "jdx-xiaoyu-eyes" : "jdx-xiaoyu-eyes-still", fill: "#ffffff" })
  const blink = svgEl(doc, "g", animate ? { class: "jdx-xiaoyu-blink" } : {})
  blink.append(
    svgEl(doc, "rect", { x: "40", y: "42", width: "8", height: "20", rx: "4" }),
    svgEl(doc, "rect", { x: "61", y: "42", width: "8", height: "20", rx: "4" }),
  )
  eyes.append(blink)
  body.append(eyes)
  bob.append(body)
  parent.append(bob)
}

export function createXiaoyuPortrait(doc: Document, variant: "hero" | "compact"): SVGElement {
  const prefix = `jdx-xiaoyu-${++sequence}`
  if (variant === "compact") {
    const svg = svgEl(doc, "svg", {
      class: "jdx-xiaoyu-svg jdx-xiaoyu-svg-compact",
      viewBox: "10 8 112 108",
      width: "46",
      height: "44",
      "aria-hidden": "true",
      focusable: "false",
    })
    appendDefs(doc, svg, prefix)
    appendOrb(doc, svg, prefix, true)
    const star = svgEl(doc, "path", {
      class: "jdx-xiaoyu-star",
      d: "M108 16Q109.5 23 116 24.5Q109.5 26 108 33Q106.5 26 100 24.5Q106.5 23 108 16Z",
      fill: "#e5b85c",
    })
    svg.append(star)
    return svg
  }

  const svg = svgEl(doc, "svg", {
    class: "jdx-xiaoyu-svg jdx-xiaoyu-svg-hero",
    viewBox: "0 0 380 210",
    "aria-hidden": "true",
    focusable: "false",
  })
  appendDefs(doc, svg, prefix)

  // Soft jade aura behind Xiaoyu and surrounding paper notes.
  svg.append(svgEl(doc, "path", {
    class: "jdx-xiaoyu-aura",
    d: "M58 148C34 108 58 44 126 30C208 12 288 30 318 82C348 134 310 184 248 194C172 206 88 196 58 148Z",
  }))

  // Subtle ambient accents matching Xiaoyu's brand world.
  const mintStar = svgEl(doc, "g", { class: "jdx-xiaoyu-star jdx-xiaoyu-star-mint" })
  mintStar.append(svgEl(doc, "path", {
    d: "M76 46Q77.5 55 86 56.5Q77.5 58 76 67Q74.5 58 66 56.5Q74.5 55 76 46Z",
    fill: "var(--jdx-green)",
    opacity: ".52",
  }))
  const goldStar = svgEl(doc, "g", { class: "jdx-xiaoyu-star jdx-xiaoyu-star-gold" })
  goldStar.append(svgEl(doc, "path", {
    d: "M304 16Q306 28 317 30Q306 32 304 44Q302 32 291 30Q302 28 304 16Z",
    fill: "#e5b85c",
  }))
  svg.append(
    mintStar,
    goldStar,
    svgEl(doc, "circle", { cx: "312", cy: "162", r: "2.8", fill: "var(--jdx-green)", opacity: ".34" }),
    svgEl(doc, "circle", { cx: "50", cy: "152", r: "2.2", fill: "var(--jdx-green)", opacity: ".26" }),
    svgEl(doc, "rect", { x: "136", y: "22", width: "5", height: "11", rx: "2.5", transform: "rotate(-22 138 27)", fill: "var(--jdx-green)", opacity: ".26" }),
  )

  // Left floating academic paper sheet (with a tiny green highlight line).
  const leftAnchor = svgEl(doc, "g", { transform: "translate(38 82) rotate(-11 32 38)" })
  const leftSheet = svgEl(doc, "g", { class: "jdx-xiaoyu-paper jdx-xiaoyu-paper-left" })
  leftSheet.append(
    svgEl(doc, "path", { d: "M7 0h36l14 14v48q0 7-7 7H7q-7 0-7-7V7q0-7 7-7Z", class: "jdx-xiaoyu-sheet" }),
    svgEl(doc, "path", { d: "M43 0v10q0 4 4 4h10", class: "jdx-xiaoyu-fold" }),
    svgEl(doc, "rect", { x: "11", y: "25", width: "26", height: "5", rx: "2.5", fill: "var(--jdx-green)", opacity: ".32" }),
    svgEl(doc, "path", { d: "M12 39h31M12 49h21M12 58h29", class: "jdx-xiaoyu-lines" }),
  )
  leftAnchor.append(leftSheet)

  // Right floating academic paper sheet (with a tiny chart/figure cue).
  const rightAnchor = svgEl(doc, "g", { transform: "translate(284 56) rotate(10 30 36)" })
  const rightSheet = svgEl(doc, "g", { class: "jdx-xiaoyu-paper jdx-xiaoyu-paper-right" })
  rightSheet.append(
    svgEl(doc, "path", { d: "M7 0h32l14 14v46q0 7-7 7H7q-7 0-7-7V7q0-7 7-7Z", class: "jdx-xiaoyu-sheet" }),
    svgEl(doc, "path", { d: "M39 0v10q0 4 4 4h10", class: "jdx-xiaoyu-fold" }),
    svgEl(doc, "path", { d: "M11 28h27M11 38h18", class: "jdx-xiaoyu-lines" }),
    svgEl(doc, "rect", { x: "11", y: "48", width: "6", height: "10", rx: "2", fill: "var(--jdx-green)", opacity: ".55" }),
    svgEl(doc, "rect", { x: "20", y: "44", width: "6", height: "14", rx: "2", fill: "var(--jdx-green)", opacity: ".85" }),
    svgEl(doc, "rect", { x: "29", y: "50", width: "6", height: "8", rx: "2", fill: "var(--jdx-muted)", opacity: ".35" }),
  )
  rightAnchor.append(rightSheet)

  // Xiaoyu center orb.
  const center = svgEl(doc, "g", { transform: "translate(120 38) scale(1.08)" })
  appendOrb(doc, center, prefix, true)

  svg.append(leftAnchor, rightAnchor, center)
  return svg
}
