/** 文献雷达日期控件：由兴趣档案 dialog 创建，向档案保存流程返回 YYYY-MM-DD 日期值。 */
import { createChevron } from '@/zotero/ui/chevron'
import { getUiLocale, uiText as t } from '@/zotero/ui-preferences'

const el = <K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className = '', text = '') => {
  const node = doc.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElementTagNameMap[K]
  node.className = className
  node.textContent = text
  return node
}

const dateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/** 将档案里的本地日历日期严格还原为日期对象；非法或自动进位的日期不当作选择结果。 */
function parseDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const date = new Date(`${value}T12:00:00`)
  return Number.isFinite(date.getTime()) && dateKey(date) === value ? date : undefined
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>()
/** 按插件界面语言格式化字段与日历日期，不暴露存储格式。 */
function formatDate(date: Date) {
  const locale = getUiLocale()
  let formatter = dateFormatters.get(locale)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric' })
    dateFormatters.set(locale, formatter)
  }
  return formatter.format(date)
}

/** 创建不依赖宿主原生控件外观的日历 SVG。 */
function calendarIcon(doc: Document) {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 20 20')
  svg.setAttribute('width', '18')
  svg.setAttribute('height', '18')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  const path = doc.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', 'M5.5 3.5v3m9-3v3M3.5 7h13m-12 9.5h11a1 1 0 0 0 1-1v-10a1 1 0 0 0-1-1h-11a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1Z')
  path.setAttribute('fill', 'none')
  path.setAttribute('stroke', 'currentColor')
  path.setAttribute('stroke-width', '1.5')
  path.setAttribute('stroke-linecap', 'round')
  path.setAttribute('stroke-linejoin', 'round')
  svg.append(path)
  return svg
}

/** 创建可键盘操作的自绘日历；按键读取标签和值，打开时关闭另一个日期选择器。 */
export function createDatePicker(doc: Document, dialog: HTMLDialogElement, label: string, initialValue: string, onOpen: (close: () => void) => void) {
  const root = el(doc, 'div', 'lt-date-field')
  const labelNode = el(doc, 'span', 'lt-date-label', label)
  const valueText = el(doc, 'span', 'lt-date-value')
  const trigger = el(doc, 'button', 'lt-date-trigger')
  trigger.type = 'button'
  trigger.append(calendarIcon(doc), valueText)
  const popupId = `lt-calendar-${Math.random().toString(36).slice(2)}`
  const monthId = `${popupId}-month`
  labelNode.id = `${popupId}-label`
  valueText.id = `${popupId}-value`
  const popup = el(doc, 'div', 'lt-calendar-popover')
  popup.id = popupId
  popup.hidden = true
  popup.setAttribute('role', 'dialog')
  popup.setAttribute('aria-labelledby', `${labelNode.id} ${monthId}`)

  const header = el(doc, 'div', 'lt-calendar-header')
  const previous = el(doc, 'button', 'lt-calendar-nav-button')
  previous.type = 'button'
  previous.setAttribute('aria-label', t('date-picker.previous-month'))
  const previousIcon = createChevron(doc, 'lt-calendar-nav-icon', 'down', 14)
  previousIcon.style.transform = 'rotate(90deg)'
  previous.append(previousIcon)
  const monthTitle = el(doc, 'strong', 'lt-calendar-month')
  monthTitle.id = monthId
  monthTitle.setAttribute('aria-live', 'polite')
  const next = el(doc, 'button', 'lt-calendar-nav-button')
  next.type = 'button'
  next.setAttribute('aria-label', t('date-picker.next-month'))
  const nextIcon = createChevron(doc, 'lt-calendar-nav-icon', 'down', 14)
  nextIcon.style.transform = 'rotate(-90deg)'
  next.append(nextIcon)
  header.append(previous, monthTitle, next)
  const grid = el(doc, 'div', 'lt-calendar-grid')
  grid.setAttribute('role', 'grid')
  const footer = el(doc, 'div', 'lt-calendar-footer')
  const today = el(doc, 'button', 'lt-calendar-text-button', t('date-picker.today'))
  today.type = 'button'
  const clear = el(doc, 'button', 'lt-calendar-text-button', t('date-picker.clear-date'))
  clear.type = 'button'
  footer.append(today, clear)
  popup.append(header, grid, footer)
  root.append(labelNode, trigger, popup)

  const initialSelection = parseDate(initialValue)
  let value = initialSelection ? initialValue : ''
  const initialDate = initialSelection ?? new Date()
  let focusedDate = new Date(initialDate.getFullYear(), initialDate.getMonth(), initialDate.getDate())
  let viewMonth = new Date(initialDate.getFullYear(), initialDate.getMonth(), 1)
  let opened = false

  const updateTrigger = () => {
    const date = parseDate(value)
    valueText.textContent = date ? formatDate(date) : t('date-picker.choose-a-date')
    trigger.setAttribute('aria-label', date ? `${label}: ${formatDate(date)}` : `${label}: ${t('date-picker.choose-a-date')}`)
  }

  const renderCalendar = (focusDay = false) => {
    const locale = getUiLocale()
    monthTitle.textContent = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }).format(viewMonth)
    const weekStartsMonday = locale === 'zh-CN'
    const dayName = new Intl.DateTimeFormat(locale, { weekday: locale === 'en-US' ? 'short' : 'narrow' })
    // 2023-01-01 was a Sunday. Use local dates like the keyboard focus calculation.
    const weekdays = Array.from({ length: 7 }, (_, i) => dayName.format(new Date(2023, 0, i + (weekStartsMonday ? 2 : 1))))
    const heading = el(doc, 'div', 'lt-calendar-week')
    heading.setAttribute('role', 'row')
    for (const day of weekdays) {
      const cell = el(doc, 'span', 'lt-calendar-weekday', day)
      cell.setAttribute('role', 'columnheader')
      heading.append(cell)
    }
    const rows: HTMLElement[] = []
    const firstWeekday = weekStartsMonday ? (viewMonth.getDay() + 6) % 7 : viewMonth.getDay()
    const start = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), 1 - firstWeekday)
    const targetKey = dateKey(focusedDate)
    for (let week = 0; week < 6; week++) {
      const row = el(doc, 'div', 'lt-calendar-week')
      row.setAttribute('role', 'row')
      for (let weekday = 0; weekday < 7; weekday++) {
        const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + week * 7 + weekday)
        const key = dateKey(date)
        const day = el(doc, 'button', 'lt-calendar-day', String(date.getDate()))
        day.type = 'button'
        day.dataset.date = key
        day.dataset.outsideMonth = String(date.getMonth() !== viewMonth.getMonth())
        day.setAttribute('role', 'gridcell')
        day.setAttribute('aria-label', formatDate(date))
        day.setAttribute('aria-selected', String(key === value))
        day.tabIndex = key === targetKey ? 0 : -1
        if (key === dateKey(new Date())) day.dataset.today = 'true'
        day.addEventListener('click', () => {
          value = key
          focusedDate = date
          updateTrigger()
          setOpen(false, true)
        })
        row.append(day)
      }
      rows.push(row)
    }
    grid.replaceChildren(heading, ...rows)
    if (focusDay) grid.querySelector<HTMLButtonElement>(`[data-date="${targetKey}"]`)?.focus({ preventScroll: true })
  }

  const setOpen = (nextOpen: boolean, restoreFocus = false) => {
    opened = nextOpen
    popup.hidden = !opened
    trigger.setAttribute('aria-expanded', String(opened))
    if (opened) renderCalendar()
    else if (restoreFocus) trigger.focus({ preventScroll: true })
  }
  const close = () => setOpen(false)

  trigger.setAttribute('aria-labelledby', `${labelNode.id} ${valueText.id}`)
  trigger.setAttribute('aria-haspopup', 'dialog')
  trigger.setAttribute('aria-controls', popupId)
  trigger.setAttribute('aria-expanded', 'false')
  trigger.addEventListener('click', () => {
    if (opened) setOpen(false)
    else {
      onOpen(close)
      const selected = parseDate(value)
      focusedDate = selected ?? new Date()
      viewMonth = new Date(focusedDate.getFullYear(), focusedDate.getMonth(), 1)
      setOpen(true)
      grid.querySelector<HTMLButtonElement>(`[data-date="${dateKey(focusedDate)}"]`)?.focus({ preventScroll: true })
    }
  })

  const changeMonth = (amount: number, focusNav?: HTMLElement) => {
    viewMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + amount, 1)
    const lastDay = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0).getDate()
    focusedDate = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), Math.min(focusedDate.getDate(), lastDay))
    renderCalendar(true)
    focusNav?.focus({ preventScroll: true })
  }
  previous.addEventListener('click', () => changeMonth(-1, previous))
  next.addEventListener('click', () => changeMonth(1, next))

  const moveFocus = (days: number) => {
    focusedDate = new Date(focusedDate.getFullYear(), focusedDate.getMonth(), focusedDate.getDate() + days)
    viewMonth = new Date(focusedDate.getFullYear(), focusedDate.getMonth(), 1)
    renderCalendar(true)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (!opened) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false, true)
      return
    }
    if (!grid.contains(event.target as Node)) return
    if (event.key === 'ArrowLeft') moveFocus(-1)
    else if (event.key === 'ArrowRight') moveFocus(1)
    else if (event.key === 'ArrowUp') moveFocus(-7)
    else if (event.key === 'ArrowDown') moveFocus(7)
    else if (event.key === 'Home') moveFocus(-(getUiLocale() === 'zh-CN' ? (focusedDate.getDay() + 6) % 7 : focusedDate.getDay()))
    else if (event.key === 'End') moveFocus(6 - (getUiLocale() === 'zh-CN' ? (focusedDate.getDay() + 6) % 7 : focusedDate.getDay()))
    else if (event.key === 'PageUp') changeMonth(event.shiftKey ? -12 : -1)
    else if (event.key === 'PageDown') changeMonth(event.shiftKey ? 12 : 1)
    else return
    event.preventDefault()
  }
  const onOutsidePointer = (event: Event) => {
    if (opened && !root.contains(event.target as Node)) setOpen(false)
  }
  dialog.addEventListener('keydown', onKeyDown, true)
  doc.addEventListener('pointerdown', onOutsidePointer, true)

  today.addEventListener('click', () => {
    value = dateKey(new Date())
    focusedDate = new Date()
    updateTrigger()
    setOpen(false, true)
  })
  clear.addEventListener('click', () => {
    value = ''
    updateTrigger()
    setOpen(false, true)
  })
  updateTrigger()

  return {
    element: root,
    getValue: () => value,
    close,
    destroy() {
      dialog.removeEventListener('keydown', onKeyDown, true)
      doc.removeEventListener('pointerdown', onOutsidePointer, true)
      root.remove()
    },
  }
}
