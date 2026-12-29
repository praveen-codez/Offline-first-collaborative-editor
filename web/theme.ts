// Light, dark, or whatever the device uses. A small script at the top of each page sets the theme before anything is
// drawn; this lets people choose, and follows the device while they have not. All documents share the choice.
import { make } from './dom.ts'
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

function apply(theme: Theme): void {
  const dark = theme === 'dark' || (theme === 'system' && deviceIsDark.matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  for (const button of document.querySelectorAll<HTMLElement>('.theme-picker button')) button.setAttribute('aria-pressed', String(button.dataset.choice === theme))
}

export function chooseTheme(theme: Theme, button: HTMLElement): void {
  try {
    if (theme === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, theme)
  } catch {
    // it still changes for now
  }
  if (!document.startViewTransition || isStill()) return apply(theme)
  // The new colours open in a circle from the button. web/styles/base.css draws it.
  const { left, top, width, height } = button.getBoundingClientRect()
  document.documentElement.style.setProperty('--from-x', `${left + width / 2}px`)
  document.documentElement.style.setProperty('--from-y', `${top + height / 2}px`)
  document.startViewTransition(() => apply(theme))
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
        button.addEventListener('click', () => chooseTheme(theme, button))
        return button
      }),
    )
  }
  apply(chosenTheme())
  deviceIsDark.addEventListener('change', () => apply(chosenTheme()))
  addEventListener('storage', ({ key }) => key === KEY && apply(chosenTheme())) // chosen in another tab
}
