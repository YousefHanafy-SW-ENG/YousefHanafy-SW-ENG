import { mkdir, writeFile } from 'node:fs/promises'

const LOGIN = process.env.PROFILE_LOGIN ?? 'YousefHanafy-SW-ENG'
const TOKEN = process.env.GITHUB_TOKEN
const OUT = new URL('../assets/', import.meta.url)

const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif`
const LEVELS = ['NONE', 'FIRST_QUARTILE', 'SECOND_QUARTILE', 'THIRD_QUARTILE', 'FOURTH_QUARTILE']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const THEMES = {
  dark: {
    cells: ['#161b22', '#2d1f4e', '#4b2f8c', '#7a4ee0', '#b18cff'],
    dot: '#ff7a59',
    text: '#e6edf3',
    muted: '#8b949e',
    card: '#0d1117',
    border: '#30363d',
    accent: '#b18cff',
  },
  light: {
    cells: ['#ebedf0', '#e4d7ff', '#c4a7ff', '#9466f0', '#6a3cd4'],
    dot: '#f2552c',
    text: '#1f2328',
    muted: '#656d76',
    card: '#ffffff',
    border: '#d0d7de',
    accent: '#6a3cd4',
  },
}

const QUERY = `query($login: String!) {
  user(login: $login) {
    contributionsCollection {
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date weekday contributionCount contributionLevel } }
      }
    }
  }
}`

async function graphql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${TOKEN}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-contributions' },
    body: JSON.stringify({ query, variables }),
  })
  const body = await res.json()
  if (!res.ok || body.errors) throw new Error(JSON.stringify(body.errors ?? body))
  return body.data
}

async function fetchAllTime() {
  const { user } = await graphql('query($login: String!) { user(login: $login) { createdAt } }', { login: LOGIN })
  const firstYear = Number(user.createdAt.slice(0, 4))
  const thisYear = new Date().getUTCFullYear()
  let total = 0

  for (let year = firstYear; year <= thisYear; year++) {
    const data = await graphql(
      `query($login: String!, $from: DateTime!, $to: DateTime!) {
        user(login: $login) { contributionsCollection(from: $from, to: $to) { contributionCalendar { totalContributions } } }
      }`,
      { login: LOGIN, from: `${year}-01-01T00:00:00Z`, to: `${year}-12-31T23:59:59Z` },
    )
    total += data.user.contributionsCollection.contributionCalendar.totalContributions
  }

  return { total, since: firstYear }
}

async function fetchCalendar() {
  if (!TOKEN) throw new Error('GITHUB_TOKEN is not set')

  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${TOKEN}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-contributions' },
    body: JSON.stringify({ query: QUERY, variables: { login: LOGIN } }),
  })
  const body = await res.json()
  if (!res.ok || body.errors) throw new Error(JSON.stringify(body.errors ?? body))

  const calendar = body.data.user.contributionsCollection.contributionCalendar
  return {
    total: calendar.totalContributions,
    weeks: calendar.weeks.map(w =>
      w.contributionDays.map(d => ({
        date: d.date,
        weekday: d.weekday,
        count: d.contributionCount,
        level: Math.max(0, LEVELS.indexOf(d.contributionLevel)),
      })),
    ),
  }
}

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const fmt = n => n.toLocaleString('en-US')
const pct = n => `${n.toFixed(3)}%`

function shortDate(date) {
  const [, m, d] = date.split('-').map(Number)
  return `${MONTHS[m - 1]} ${d}`
}

function range(from, to) {
  if (!from) return 'No streak yet'
  return from === to ? shortDate(from) : `${shortDate(from)} – ${shortDate(to)}`
}

function stats(days) {
  let longest = { length: 0, from: null, to: null }
  let run = { length: 0, from: null }

  for (const day of days) {
    if (day.count > 0) {
      run = run.length === 0 ? { length: 1, from: day.date } : { length: run.length + 1, from: run.from }
      if (run.length > longest.length) longest = { length: run.length, from: run.from, to: day.date }
    } else {
      run = { length: 0, from: null }
    }
  }

  let end = days.length - 1
  if (end >= 0 && days[end].count === 0) end -= 1
  let start = end
  while (start >= 0 && days[start].count > 0) start -= 1
  const current =
    end >= 0 && end > start
      ? { length: end - start, from: days[start + 1].date, to: days[end].date }
      : { length: 0, from: null, to: null }

  const best = days.reduce((a, b) => (b.count > a.count ? b : a), days[0])
  const byWeekday = Array(7).fill(0)
  for (const day of days) byWeekday[day.weekday] += day.count
  const busiestWeekday = byWeekday.indexOf(Math.max(...byWeekday))
  const activeDays = days.filter(d => d.count > 0).length

  return { current, longest, best, busiestWeekday, activeDays }
}

function graphSvg({ total, weeks }, theme, firstDate, lastDate) {
  const t = THEMES[theme]
  const cell = 12
  const pitch = 16
  const left = 40
  const top = 58
  const cols = weeks.length
  const width = left + cols * pitch + 16
  const height = top + 7 * pitch + 40

  const steps = []
  weeks.forEach((week, c) => {
    const order = c % 2 === 0 ? week : [...week].reverse()
    for (const day of order) steps.push({ c, r: day.weekday })
  })
  const travel = 88
  const at = i => (i / Math.max(1, steps.length - 1)) * travel
  const stepIndex = new Map(steps.map((s, i) => [`${s.c}:${s.r}`, i]))

  const dotFrames = steps
    .map((s, i) => `${pct(at(i))}{transform:translate(${s.c * pitch}px,${s.r * pitch}px)}`)
    .join('')

  let css = `text{font-family:${FONT}}.c{animation:36s linear infinite}`
  css += `.s{fill:${t.dot};animation:m 36s linear infinite,f 36s linear infinite}`
  css += `@keyframes m{${dotFrames}100%{transform:translate(${steps.at(-1).c * pitch}px,${steps.at(-1).r * pitch}px)}}`
  css += `@keyframes f{0%{opacity:0}1%,${pct(travel)}{opacity:1}${pct(travel + 2)},100%{opacity:0}}`

  const rects = []
  weeks.forEach((week, c) => {
    for (const day of week) {
      const x = left + c * pitch
      const y = top + day.weekday * pitch
      const fill = t.cells[day.level]
      const title = `<title>${day.count} contribution${day.count === 1 ? '' : 's'} on ${shortDate(day.date)}</title>`

      if (day.level > 0) {
        const i = stepIndex.get(`${c}:${day.weekday}`)
        const eat = at(i)
        const name = `k${c}_${day.weekday}`
        css += `@keyframes ${name}{0%,${pct(eat)}{fill:${fill}}${pct(eat + 0.15)},94%{fill:${t.cells[0]}}98%,100%{fill:${fill}}}`
        rects.push(`<rect class="c" style="animation-name:${name}" x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.5" fill="${fill}">${title}</rect>`)
      } else {
        rects.push(`<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.5" fill="${fill}">${title}</rect>`)
      }
    }
  })
  css += `@media (prefers-reduced-motion:reduce){.c{animation:none}.s{display:none}}`

  const labels = []
  let lastMonth = -1
  weeks.forEach((week, c) => {
    const month = Number(week[0].date.split('-')[1]) - 1
    if (month === lastMonth) return
    lastMonth = month
    if (labels.length && c - labels.at(-1).c < 3) labels.pop()
    if (c < cols - 2) labels.push({ c, month })
  })
  const months = labels.map(
    ({ c, month }) => `<text x="${left + c * pitch}" y="${top - 10}" font-size="11" fill="${t.muted}">${MONTHS[month]}</text>`,
  )

  const dayLabels = [
    [1, 'Mon'],
    [3, 'Wed'],
    [5, 'Fri'],
  ].map(([r, label]) => `<text x="${left - 8}" y="${top + r * pitch + 10}" font-size="11" fill="${t.muted}" text-anchor="end">${label}</text>`)

  const legendX = width - 16 - 5 * pitch - 34
  const legendY = top + 7 * pitch + 18
  const legend = [
    `<text x="${legendX - 6}" y="${legendY + 10}" font-size="11" fill="${t.muted}" text-anchor="end">Less</text>`,
    ...t.cells.map((fill, i) => `<rect x="${legendX + i * pitch}" y="${legendY}" width="${cell}" height="${cell}" rx="2.5" fill="${fill}"/>`),
    `<text x="${legendX + 5 * pitch + 2}" y="${legendY + 10}" font-size="11" fill="${t.muted}">More</text>`,
  ]

  const title = `<text x="${left}" y="22" font-size="15" font-weight="600" fill="${t.text}">${fmt(total)} contributions in the last year</text>`
  const subtitle = `<text x="${width - 16}" y="22" font-size="11" fill="${t.muted}" text-anchor="end">${shortDate(firstDate)}, ${firstDate.slice(0, 4)} – ${shortDate(lastDate)}, ${lastDate.slice(0, 4)}</text>`
  const footnote = `<text x="${left}" y="${legendY + 10}" font-size="11" fill="${t.muted}">Updated daily</text>`
  const dot = `<rect class="s" x="${left}" y="${top}" width="${cell}" height="${cell}" rx="6" opacity="0"/>`

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${fmt(total)} GitHub contributions in the last year"><style>${css}</style>${title}${subtitle}${months.join('')}${dayLabels.join('')}${rects.join('')}${dot}${legend.join('')}${footnote}</svg>`
}

function statsSvg(total, allTime, s, theme, width) {
  const t = THEMES[theme]
  const gap = 12
  const cards = [
    { label: `Total contributions since ${allTime.since}`, value: fmt(allTime.total), note: `${fmt(total)} in the last year · ${s.activeDays} active days` },
    { label: 'Current streak', value: `${s.current.length} day${s.current.length === 1 ? '' : 's'}`, note: range(s.current.from, s.current.to) },
    { label: 'Longest streak', value: `${s.longest.length} day${s.longest.length === 1 ? '' : 's'}`, note: range(s.longest.from, s.longest.to) },
    { label: 'Busiest day', value: fmt(s.best.count), note: `${shortDate(s.best.date)} · most on ${WEEKDAYS[s.busiestWeekday]}s` },
  ]
  const cardWidth = (width - gap * (cards.length - 1)) / cards.length
  const height = 92

  const body = cards
    .map((card, i) => {
      const x = i * (cardWidth + gap)
      return [
        `<rect x="${x + 0.5}" y="0.5" width="${cardWidth - 1}" height="${height - 1}" rx="12" fill="${t.card}" stroke="${t.border}"/>`,
        `<text x="${x + 16}" y="26" font-size="12" fill="${t.muted}">${esc(card.label)}</text>`,
        `<text x="${x + 16}" y="56" font-size="26" font-weight="700" fill="${i === 0 ? t.accent : t.text}">${esc(card.value)}</text>`,
        `<text x="${x + 16}" y="78" font-size="11" fill="${t.muted}">${esc(card.note)}</text>`,
      ].join('')
    })
    .join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Contribution stats: ${fmt(allTime.total)} total since ${allTime.since}, current streak ${s.current.length} days, longest streak ${s.longest.length} days"><style>text{font-family:${FONT}}</style>${body}</svg>`
}

function shade(hex, factor) {
  const n = parseInt(hex.slice(1), 16)
  const ch = [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.max(0, Math.min(255, Math.round(v * factor))))
  return `#${ch.map(v => v.toString(16).padStart(2, '0')).join('')}`
}

function skylineSvg({ total, weeks }, theme, width) {
  const t = THEMES[theme]
  const cols = weeks.length
  const max = Math.max(1, ...weeks.flat().map(d => d.count))
  const maxHeight = 70
  const wx = (width - 120) / (cols + 7 * 0.9)
  const week = [wx, wx * 0.18]
  const day = [-wx * 0.9, wx * 0.42]
  const ox = 40 + 7 * wx * 0.9
  const oy = 52 + maxHeight
  const height = Math.ceil(oy + cols * week[1] + 7 * day[1] + 24)

  const project = (c, r, z) => [ox + c * week[0] + r * day[0], oy + c * week[1] + r * day[1] - z]
  const pts = list => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')

  const towers = []
  weeks.forEach((w, c) => {
    for (const d of w) towers.push({ c, r: d.weekday, day: d })
  })
  towers.sort((p, q) => p.r - q.r || p.c - q.c)

  const s = 0.8
  const shapes = towers
    .map(({ c, r, day: d }) => {
      const h = d.count === 0 ? 1.2 : 3 + Math.sqrt(d.count / max) * maxHeight
      const base = t.cells[d.level]
      const top = pts([project(c, r, h), project(c + s, r, h), project(c + s, r + s, h), project(c, r + s, h)])
      const front = pts([project(c, r + s, h), project(c + s, r + s, h), project(c + s, r + s, 0), project(c, r + s, 0)])
      const side = pts([project(c + s, r, h), project(c + s, r + s, h), project(c + s, r + s, 0), project(c + s, r, 0)])
      return `<g><title>${d.count} on ${shortDate(d.date)}</title><polygon points="${side}" fill="${shade(base, 0.6)}"/><polygon points="${front}" fill="${shade(base, 0.78)}"/><polygon points="${top}" fill="${base}"/></g>`
    })
    .join('')

  const title = `<text x="24" y="28" font-size="15" font-weight="600" fill="${t.text}">The year in 3D</text><text x="24" y="46" font-size="11" fill="${t.muted}">Each tower is one day · taller means more contributions</text>`

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="3D skyline of ${fmt(total)} contributions in the last year"><style>text{font-family:${FONT}}</style>${title}${shapes}</svg>`
}

const calendar = await fetchCalendar()
const allTime = await fetchAllTime()
const days = calendar.weeks.flat()
const summary = stats(days)
const firstDate = days[0].date
const lastDate = days.at(-1).date

await mkdir(OUT, { recursive: true })
for (const theme of Object.keys(THEMES)) {
  const graph = graphSvg(calendar, theme, firstDate, lastDate)
  const graphWidth = Number(/width="(\d+)"/.exec(graph)[1])
  await writeFile(new URL(`contributions-${theme}.svg`, OUT), graph)
  await writeFile(new URL(`stats-${theme}.svg`, OUT), statsSvg(calendar.total, allTime, summary, theme, graphWidth))
  await writeFile(new URL(`skyline-${theme}.svg`, OUT), skylineSvg(calendar, theme, graphWidth))
}

console.log(`${allTime.total} all time, ${calendar.total} in the last year, current streak ${summary.current.length}, longest ${summary.longest.length}`)
