// Light, dark, or whatever the device uses. A small script at the top of each page sets the theme before anything is
// drawn; this lets people choose, and follows the device while they have not. All documents share the choice.
import { make } from './dom.ts'
import { changeTheme } from './ink.ts'
import { isStill } from './motion.ts'

const KEY = 'theme' // the scripts in index.html and demo.html read it too
export const THEMES = { system: 'Auto', light: 'Light', dark: 'Dark' } as const
export type Theme = keyof typeof THEMES

const deviceIsDark = matchMedia('(prefers-color-scheme: dark)')

export function chosenTheme(): Theme {
  try {
    const kept = localStorage.getItem(KEY)
    return kept === 'light' || kept === 'dark' ? kept : 'system'
  } catch {
    return 'system' // storage is blocked
  }
}

const isDark = (theme: Theme): boolean => theme === 'dark' || (theme === 'system' && deviceIsDark.matches)

/** The last choice. The page changes a moment after a click, and by then there may be a newer one. */
let wanted = chosenTheme()
function apply(): void {
  document.documentElement.dataset.theme = isDark(wanted) ? 'dark' : 'light'
  // The title bar of the installed app, and the bar of some phone browsers, continue our own bar.
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--bar').trim())
  for (const button of document.querySelectorAll<HTMLElement>('.theme-picker button')) button.setAttribute('aria-pressed', String(button.dataset.choice === wanted))
}
function follow(): void {
  wanted = chosenTheme()
  apply()
}

export function chooseTheme(theme: Theme): void {
  try {
    if (theme === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, theme)
  } catch {
    // it still changes for now
  }
  const wasDark = isDark(wanted)
  wanted = theme
  if (!document.startViewTransition || isStill() || isDark(theme) === wasDark) apply()
  else changeTheme(apply, !wasDark)
}

/** Fills every `.theme-picker` on the page. */
export function themePickers(): void {
  for (const holder of document.querySelectorAll<HTMLElement>('.theme-picker')) {
    holder.setAttribute('role', 'group')
    holder.setAttribute('aria-label', 'Theme')
    holder.replaceChildren(
      ...(Object.keys(THEMES) as Theme[]).map((theme) => {
        const button = make('button', '', THEMES[theme])
        button.setAttribute('type', 'button')
        button.dataset.choice = theme
        button.addEventListener('click', () => chooseTheme(theme))
        return button
      }),
    )
  }
  follow()
  deviceIsDark.addEventListener('change', apply)
  addEventListener('storage', ({ key }) => key === KEY && follow()) // chosen in another tab
}
