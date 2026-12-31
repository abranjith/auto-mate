const KEY = 'automate-theme';

/** How the app looks: as the computer is set, or always light or dark. */
export type ThemeChoice = 'system' | 'light' | 'dark';

/** Read this browser's choice. @returns The choice, or `system` when there is none or storage is blocked. @example applyTheme(savedTheme()) */
export function savedTheme(): ThemeChoice {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch { /* Storage may be blocked; the computer's setting remains usable. */ }
  return 'system';
}

/** Show a theme. `system` sets nothing, so that theme.css follows the computer by itself. @param choice The theme. @example applyTheme('dark') */
export function applyTheme(choice: ThemeChoice): void {
  if (choice === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = choice;
}

/** Show a theme and remember it in this browser. @param choice The theme. @example chooseTheme('light') */
export function chooseTheme(choice: ThemeChoice): void {
  applyTheme(choice);
  try {
    if (choice === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch { /* The theme still changes for this session when storage is blocked. */ }
}
