/* global document */

class Color {
  constructor(...args) {
    if (Array.isArray(args[0])) {
      const [coords, space] = args
      if (space === "lab") this._lab = coords
      else this._rgb = coords
    } else if (typeof args[0] === "string") {
      const value = args[0]
      if (value[0] === "#" && value.length === 7) {
        this._hex = value
        this._rgb = Color.parseHex(value)
      } else if (value.startsWith("rgb(")) {
        this._rgb = Color.parseRGB(value)
      } else if (value.startsWith("rgba(")) {
        [this._rgb, this._alpha] = Color.parseRGBA(value)
      } else {
        throw new Error(`Unsupported color format: "${value}"`)
      }
    } else {
      this._rgb = [0, 0, 0]
    }
  }

  get hex() {
    this._hex ||= this.toHex()
    return this._hex
  }

  get rgb() {
    this._rgb ||= sRGB.fromLab(this._lab)
    return this._rgb
  }

  get lab() {
    this._lab ||= sRGB.toLab(this._rgb)
    return this._lab
  }

  get lightness() {
    return this.lab[0]
  }

  get chroma() {
    const [, a, b] = this.lab
    return Math.sqrt(a ** 2 + b ** 2)
  }

  get alpha() {
    return this._alpha ?? 1
  }

  deltaE(color) {
    return Math.sqrt(this.lab.reduce((total, value, index) => {
      const other = color.lab[index]
      return Number.isNaN(value) || Number.isNaN(other) ? total : total + (other - value) ** 2
    }, 0))
  }

  range(color) {
    const interpolate = (start, end, amount) => Number.isNaN(start) ? end : Number.isNaN(end) ? start : start + (end - start) * amount
    return amount => {
      const coords = this.lab.map((start, index) => interpolate(start, color.lab[index], amount))
      return new Color(coords, "lab")
    }
  }

  toHex(value = 1) {
    let hex = this.rgb.map(Color.componentToHex).join("")
    if (value !== 1) hex += Color.componentToHex(value)
    return `#${hex}`
  }

  static parseHex(value) {
    const rgba = []
    value.replace(/[a-f0-9]{2}/giu, component => {
      rgba.push(parseInt(component, 16) / 255)
      return component
    })
    return rgba.slice(0, 3)
  }

  static parseRGB(value) {
    return Color.parseRGBA(value.replace("rgb", "rgba"))[0]
  }

  static parseRGBA(value) {
    const rgba = value.slice(5, -1).split(",")
    return [rgba.slice(0, 3).map(component => parseInt(component, 10) / 255), parseFloat(rgba.pop())]
  }

  static componentToHex(value) {
    return Math.round(Math.min(Math.max(value * 255, 0), 255)).toString(16).padStart(2, "0")
  }
}

Color.white = new Color([1, 1, 1])

const Matrices = {
  lin_sRGB_to_XYZ: [
    [0.41239079926595934, 0.357584339383878, 0.1804807884018343],
    [0.21263900587151027, 0.715168678767756, 0.07219231536073371],
    [0.01933081871559182, 0.11919477979462598, 0.9505321522496607],
  ],
  XYZ_to_lin_sRGB: [
    [3.2409699419045226, -1.537383177570094, -0.4986107602930034],
    [-0.9692436362808796, 1.8759675015077202, 0.04155505740717559],
    [0.05563007969699366, -0.20397695888897652, 1.0569715142428786],
  ],
  D65_to_D50: [
    [1.0479298208405488, 0.022946793341019088, -0.05019222954313557],
    [0.029627815688159344, 0.990434484573249, -0.01707382502938514],
    [-0.009243058152591178, 0.015055144896577895, 0.7518742899580008],
  ],
  D50_to_D65: [
    [0.9554734527042182, -0.023098536874261423, 0.0632593086610217],
    [-0.028369706963208136, 1.0099954580058226, 0.021041398966943008],
    [0.012314001688319899, -0.020507696433477912, 1.3303659366080753],
  ],
  multiply(left, right) {
    let a = left, b = right
    const rows = a.length
    if (!Array.isArray(a[0])) a = [a]
    if (!Array.isArray(b[0])) b = b.map(value => [value])
    const columns = b[0].length
    const rightColumns = b[0].map((_, index) => b.map(row => row[index]))
    let product = a.map(row => rightColumns.map(column => Array.isArray(row)
      ? row.reduce((total, value, index) => total + value * (column[index] || 0), 0)
      : column.reduce((total, value) => total + value * row, 0)))
    if (rows === 1) product = product[0]
    if (columns === 1) return product.map(value => value[0])
    return product
  },
}

const sRGB = {
  toXYZ_M: Matrices.multiply(Matrices.D65_to_D50, Matrices.lin_sRGB_to_XYZ),
  fromXYZ_M: Matrices.multiply(Matrices.XYZ_to_lin_sRGB, Matrices.D50_to_D65),
  whites: { D50: [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585] },
  CIE_fracs: { epsilon: 216 / 24389, epsilon3: 24 / 116, kappa: 24389 / 27 },
  toLab(rgb) {
    return this.XYZtoLab(this.toXYZ(this.toLinear(rgb)))
  },
  toLinear(rgb) {
    return rgb.map(value => {
      const sign = value < 0 ? -1 : 1
      const absolute = Math.abs(value)
      return absolute < 0.04045 ? value / 12.92 : sign * ((absolute + 0.055) / 1.055) ** 2.4
    })
  },
  toXYZ(linear) {
    return Matrices.multiply(this.toXYZ_M, linear)
  },
  XYZtoLab(xyz) {
    const white = this.whites.D50
    const { kappa, epsilon } = this.CIE_fracs
    const normalized = xyz.map((value, index) => value / white[index])
    const f = normalized.map(value => value > epsilon ? Math.cbrt(value) : (kappa * value + 16) / 116)
    return [116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])]
  },
  fromLab(lab) {
    return this.toGamma(this.fromXYZ(this.LabToXYZ(lab)))
  },
  LabToXYZ(lab) {
    const white = this.whites.D50
    const { kappa, epsilon3 } = this.CIE_fracs
    const f = []
    f[1] = (lab[0] + 16) / 116
    f[0] = lab[1] / 500 + f[1]
    f[2] = f[1] - lab[2] / 200
    const xyz = [
      f[0] > epsilon3 ? f[0] ** 3 : (116 * f[0] - 16) / kappa,
      lab[0] > 8 ? ((lab[0] + 16) / 116) ** 3 : lab[0] / kappa,
      f[2] > epsilon3 ? f[2] ** 3 : (116 * f[2] - 16) / kappa,
    ]
    return xyz.map((value, index) => value * white[index])
  },
  fromXYZ(xyz) {
    return Matrices.multiply(this.fromXYZ_M, xyz)
  },
  toGamma(rgb) {
    return rgb.map(value => {
      const sign = value < 0 ? -1 : 1
      const absolute = Math.abs(value)
      return absolute > 0.0031308 ? sign * (1.055 * absolute ** (1 / 2.4) - 0.055) : 12.92 * value
    })
  },
}

export class PDFThemeBlender {
  constructor(ctx, theme) {
    this.ctx = ctx
    this.styleCache = new Map()
    this.background = new Color(theme.background)
    this.foreground = new Color(theme.foreground)
    this.gradient = this.background.range(this.foreground)
    this.dark = this.background.lightness < this.foreground.lightness
    this.forceInversion = Boolean(theme.invertImages)
    this.fullPageImageDetected = false
    this.origFill = ctx.fill.bind(ctx)
    this.origFillRect = ctx.fillRect.bind(ctx)
    this.origStroke = ctx.stroke.bind(ctx)
    this.origStrokeRect = ctx.strokeRect.bind(ctx)
    this.origFillText = ctx.fillText.bind(ctx)
    this.origDrawImage = ctx.drawImage.bind(ctx)
    this.origFillStyle = this.interceptStyleProperty("fillStyle")
    this.origStrokeStyle = this.interceptStyleProperty("strokeStyle")
    ctx.fill = (...args) => {
      this.origFill(...args)
      this.deleteCachedImage()
    }
    ctx.fillRect = (...args) => {
      this.origFillRect(...args)
      this.deleteCachedImage()
    }
    ctx.stroke = (...args) => {
      this.origStroke(...args)
      this.deleteCachedImage()
    }
    ctx.strokeRect = (...args) => {
      this.origStrokeRect(...args)
      this.deleteCachedImage()
    }
    ctx.fillText = (...args) => {
      if (typeof ctx.fillStyle !== "string") return this.origFillText(...args)
      ctx.save()
      this.updateTextStyle(args)
      const result = this.origFillText(...args)
      ctx.restore()
      return result
    }
    ctx.drawImage = (...args) => this.customDrawImage(args)
  }

  interceptStyleProperty(property) {
    const prototype = Object.getPrototypeOf(this.ctx)
    const descriptor = Object.getOwnPropertyDescriptor(prototype, property)
    const { get: originalGet, set: originalSet } = descriptor
    Object.defineProperty(this.ctx, property, {
      get: () => originalGet.call(this.ctx),
      set: value => {
        originalSet.call(this.ctx, value)
        const next = this.getCanvasStyle(originalGet.call(this.ctx))
        if (next !== undefined) originalSet.call(this.ctx, next)
      },
      configurable: true,
      enumerable: true,
    })
    return value => originalSet.call(this.ctx, value)
  }

  unwrap() {
    const prototype = Object.getPrototypeOf(this.ctx)
    for (const property of ["fillStyle", "strokeStyle"]) {
      const descriptor = Object.getOwnPropertyDescriptor(prototype, property)
      Object.defineProperty(this.ctx, property, {
        get: descriptor.get?.bind(this.ctx),
        set: descriptor.set?.bind(this.ctx),
        configurable: true,
        enumerable: true,
      })
    }
    for (const method of ["fill", "fillRect", "stroke", "strokeRect", "fillText", "drawImage"]) {
      this.ctx[method] = prototype[method]
    }
  }

  deleteCachedImage() {
    delete this.cachedImage
  }

  updateTextStyle(args) {
    const style = this.ctx.fillStyle
    if (!this.hasBackgrounds) return
    const background = this.getCanvasColor(args[0], args[1], args[2])
    const next = this.getCanvasStyle(style, background)
    if (next !== style) this.origFillStyle(next)
  }

  getCanvasStyle(style, background) {
    if (typeof style !== "string") return undefined
    let color
    try {
      color = new Color(style)
    } catch {
      return undefined
    }
    const key = color.hex + (background?.hex || "")
    let next = this.styleCache.get(key)
    if (!next) {
      next = background ? this.getTextStyle(color, background) : this.calcStyle(color)
      this.styleCache.set(key, next)
    }
    return next.toHex(color.alpha)
  }

  calcStyle(color) {
    if (color.chroma > 10) return this.dark ? this.adjustColorForVisibility(this.foreground, color.hex) : color
    return this.gradient(1 - color.lightness / Color.white.lightness)
  }

  getTextStyle(color, textBackground, minimumContrast = 30) {
    const difference = value => Math.abs(value.lightness - textBackground.lightness)
    if (this.background.deltaE(textBackground) > 2.3 && difference(color) < minimumContrast) {
      return [color, this.background, this.foreground].reduce((best, value) => difference(value) > difference(best) ? value : best)
    }
    return color
  }

  distinctColors(imageData, limit) {
    const colors = new Set()
    for (let index = 0; index < imageData.data.length; index += 4) {
      const key = (imageData.data[index] << 24 | imageData.data[index + 1] << 16 | imageData.data[index + 2] << 8 | 0xff) >>> 0
      colors.add(key)
      if (limit && colors.size >= limit) return colors.size
    }
    return colors.size
  }

  neutralRatio(imageData, deviation = 12, step = 16) {
    let neutral = 0, total = 0
    for (let index = 0; index < imageData.data.length; index += 4 * step) {
      if (imageData.data[index + 3] < 32) continue
      total++
      if (this.isColorNeutral(imageData.data[index], imageData.data[index + 1], imageData.data[index + 2], deviation)) neutral++
    }
    return total ? neutral / total : 0
  }

  averageLightness(imageData) {
    let luminance = 0
    for (let index = 0; index < imageData.data.length; index += 4) {
      let red = imageData.data[index], green = imageData.data[index + 1], blue = imageData.data[index + 2]
      if (imageData.data[index + 3] < 64) red = green = blue = 255
      luminance += 2126 * red + 7152 * green + 722 * blue >>> 0
    }
    return Math.round(luminance / (imageData.data.length >> 2) / 10000)
  }

  transformedBoundingBox(dx, dy, width, height) {
    const matrix = this.ctx.getTransform()
    const point = (x, y) => ({ x: matrix.a * x + matrix.c * y + matrix.e, y: matrix.b * x + matrix.d * y + matrix.f })
    const points = [point(dx, dy), point(dx + width, dy), point(dx, dy + height), point(dx + width, dy + height)]
    const xs = points.map(value => value.x), ys = points.map(value => value.y)
    return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
  }

  customDrawImage(args) {
    this.hasBackgrounds = true
    this.deleteCachedImage()
    const image = args[0]
    if (!image) return this.origDrawImage(...args)
    const [backgroundRed, backgroundGreen, backgroundBlue] = this.background.rgb.map(value => value * 255)
    const [foregroundRed, foregroundGreen, foregroundBlue] = this.foreground.rgb.map(value => value * 255)
    let sourceX, sourceY, sourceWidth, sourceHeight, destinationX, destinationY, destinationWidth, destinationHeight
    if (args.length === 3) {
      [destinationX, destinationY] = [args[1], args[2]]
      sourceWidth = image.naturalWidth || image.width
      sourceHeight = image.naturalHeight || image.height
      ;[sourceX, sourceY, destinationWidth, destinationHeight] = [0, 0, sourceWidth, sourceHeight]
    } else if (args.length === 5) {
      [destinationX, destinationY, destinationWidth, destinationHeight] = args.slice(1)
      sourceWidth = image.naturalWidth || image.width
      sourceHeight = image.naturalHeight || image.height
      ;[sourceX, sourceY] = [0, 0]
    } else if (args.length === 9) {
      [sourceX, sourceY, sourceWidth, sourceHeight, destinationX, destinationY, destinationWidth, destinationHeight] = args.slice(1)
    } else {
      return this.origDrawImage(...args)
    }
    const pageWidth = this.pageWidth || this.ctx.canvas.width
    const pageHeight = this.pageHeight || this.ctx.canvas.height
    const bounds = this.transformedBoundingBox(destinationX, destinationY, destinationWidth, destinationHeight)
    const entirePage = Math.abs(pageWidth * pageHeight - bounds.width * bounds.height) < pageWidth * pageHeight * 0.25
    const offscreen = document.createElement("canvas")
    offscreen.width = sourceWidth
    offscreen.height = sourceHeight
    const offscreenContext = offscreen.getContext("2d")
    offscreenContext.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, sourceWidth, sourceHeight)
    const imageData = offscreenContext.getImageData(0, 0, sourceWidth, sourceHeight)
    let type = "overlay"
    if (this.forceInversion) {
      type = "invert"
    } else if (entirePage) {
      const lightness = this.averageLightness(imageData)
      if (!this.fullPageImageDetected) {
        this.fullPageImageDetected = true
        if (this.dark && lightness >= 150) {
          type = "invert"
          this.forceInversion = true
        }
      }
      if (!this.dark && lightness >= 150 && this.neutralRatio(imageData) >= .9) type = "gradient"
    } else if (this.distinctColors(imageData, 3) <= 2) {
      type = "replace"
    }
    const data = imageData.data
    if (type === "gradient") {
      for (let index = 0; index < data.length; index += 4) {
        if (!data[index + 3] || !this.isColorNeutral(data[index], data[index + 1], data[index + 2], 12)) continue
        const brightness = (data[index] * .299 + data[index + 1] * .587 + data[index + 2] * .114) / 255
        data[index] = Math.round(backgroundRed + (foregroundRed - backgroundRed) * (1 - brightness))
        data[index + 1] = Math.round(backgroundGreen + (foregroundGreen - backgroundGreen) * (1 - brightness))
        data[index + 2] = Math.round(backgroundBlue + (foregroundBlue - backgroundBlue) * (1 - brightness))
      }
      offscreenContext.putImageData(imageData, 0, 0)
      this.drawTransformedImage(offscreen, args, sourceWidth, sourceHeight)
    } else if (type === "replace") {
      for (let index = 0; index < data.length; index += 4) {
        const red = data[index], green = data[index + 1], blue = data[index + 2]
        const average = (red + green + blue) / 3
        if (!this.isColorNeutral(red, green, blue, 1)) continue
        if (average > 200) [data[index], data[index + 1], data[index + 2]] = [backgroundRed, backgroundGreen, backgroundBlue]
        else if (average < 50) [data[index], data[index + 1], data[index + 2]] = [foregroundRed, foregroundGreen, foregroundBlue]
      }
      offscreenContext.putImageData(imageData, 0, 0)
      this.drawTransformedImage(offscreen, args, sourceWidth, sourceHeight)
    } else if (type === "invert") {
      for (let index = 0; index < data.length; index += 4) {
        const inverseRed = 255 - data[index], inverseGreen = 255 - data[index + 1], inverseBlue = 255 - data[index + 2]
        const brightness = (inverseRed * .299 + inverseGreen * .587 + inverseBlue * .114) / 255
        const factor = (brightness - .5) * 2
        let red = inverseRed, green = inverseGreen, blue = inverseBlue
        if (factor > 0) {
          red += factor * (foregroundRed - red)
          green += factor * (foregroundGreen - green)
          blue += factor * (foregroundBlue - blue)
        } else if (factor < 0) {
          const amount = -factor
          red += amount * (backgroundRed - red)
          green += amount * (backgroundGreen - green)
          blue += amount * (backgroundBlue - blue)
        }
        data[index] = Math.max(0, Math.min(255, Math.round(red)))
        data[index + 1] = Math.max(0, Math.min(255, Math.round(green)))
        data[index + 2] = Math.max(0, Math.min(255, Math.round(blue)))
      }
      offscreenContext.putImageData(imageData, 0, 0)
      this.drawTransformedImage(offscreen, args, sourceWidth, sourceHeight)
    } else {
      this.ctx.globalCompositeOperation = "source-over"
      this.ctx.globalAlpha = entirePage ? 1 : .8
      this.origDrawImage(...args)
    }
  }

  drawTransformedImage(image, args, sourceWidth, sourceHeight) {
    if (args.length === 3) this.origDrawImage(image, args[1], args[2])
    else if (args.length === 5) this.origDrawImage(image, args[1], args[2], args[3], args[4])
    else this.origDrawImage(image, 0, 0, sourceWidth, sourceHeight, ...args.slice(5))
  }

  isColorNeutral(red, green, blue, deviation) {
    return Math.abs(red - green) < deviation && Math.abs(red - blue) < deviation && Math.abs(green - blue) < deviation
  }

  getCanvasColor(text, x, y) {
    if (!this.cachedImage) this.cachedImage = this.ctx.getImageData(0, 0, this.ctx.canvas.width, this.ctx.canvas.height)
    const metrics = this.ctx.measureText(text)
    const transform = this.ctx.getTransform()
    const point = transform.transformPoint({ x: x + metrics.width / 2, y: y - (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2 })
    const canvasX = Math.round(point.x), canvasY = Math.round(point.y)
    if (canvasX < 0 || canvasY < 0 || canvasX >= this.ctx.canvas.width || canvasY >= this.ctx.canvas.height) return new Color([0, 0, 0])
    const index = (canvasY * this.ctx.canvas.width + canvasX) * 4
    return new Color(this.cachedImage.data.slice(index, index + 3).map(value => value / 255))
  }

  adjustColorForVisibility(background, color) {
    const base = new Color(background), source = new Color(color)
    const [, originalA, originalB] = source.lab
    const chroma = Math.sqrt(originalA ** 2 + originalB ** 2)
    const hue = chroma > 0 ? Math.atan2(originalB, originalA) : 0
    const lightness = base.lightness < 50 ? 50 + (100 - base.lightness) * .3 : 25 + base.lightness * .3
    const targetChroma = Math.max(chroma * 1.2, 20)
    return new Color([lightness, Math.cos(hue) * targetChroma, Math.sin(hue) * targetChroma], "lab")
  }
}
