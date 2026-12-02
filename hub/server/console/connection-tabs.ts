// The tabs of 连接, drawn by the page of the connections and by the page of the components, which is the last of them for an
// administrator: both draw this one strip, so the page of the components is no end of the way and neither can drift from the other.
import { uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import { segments } from './components.ts';
import { href, type Html } from './html.ts';
import { componentsPath, connectionsPath } from './routes.ts';

/** The lists of the connections page, in the order shown. */
export const CONNECTION_TABS = ['systems', 'packs', 'clients', 'environments'] as const;
export type ConnectionTab = typeof CONNECTION_TABS[number];
export const CONNECTION_TAB_LABEL: Record<ConnectionTab, string> = { systems: '业务系统', packs: uiLabelOf('pack_kind', 'system'), clients: '客户端', environments: '运行环境' };

/**
 * The strip an administrator sees on the connections: its four lists and, after them, the page of the components (decision 201).
 * A tab carries a number only where the page drawing it has read that list; the components, which the page of the components
 * lists itself, always do.
 */
export function adminConnectionTabs(current: ConnectionTab | 'components', counts: Partial<Record<ConnectionTab | 'components', number>>): Html {
  return segments('连接内容', [
    ...CONNECTION_TABS.map((key) => ({ href: href(connectionsPath(), key === 'systems' ? {} : { tab: key }), label: CONNECTION_TAB_LABEL[key], count: counts[key], current: key === current })),
    { href: componentsPath(), label: '组件', count: counts.components, current: current === 'components' },
  ], 'data-connection-tabs');
}
