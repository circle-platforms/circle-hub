// For the browser checks (testing-*-browser.ts): the expression that chooses a theme on any page of the console. The
// control stands on 设置 › 外观 and on the pages before sign-in only, so a check stores the choice the way the control
// does and tells the page's theme controller, which applies it as it applies a choice made in another tab.
import { THEME_KEY } from './theme.ts';

export const chooseTheme = (theme: string): string => `localStorage.setItem(${JSON.stringify(THEME_KEY)},${JSON.stringify(theme)});window.dispatchEvent(new StorageEvent('storage',{key:${JSON.stringify(THEME_KEY)}}));`;
