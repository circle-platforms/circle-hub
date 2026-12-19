// What the Hub says of a task stands on its page, on each of its items opened beside it, and on the pages of its requests and its
// process. Checks that are about what is said of a task, wherever it is said, read all of them through these helpers; checks about
// one ask for that one.
const TASK_VIEWS = ['tab=requests', 'tab=process'] as const;
const ITEMS_READ = 20;

/** Every view of a task as one text: the page, the items it links, the requests, the process. The first answer that is not 200 is returned as it is. */
export async function everyTaskTab<T extends { status: number; body: unknown }>(path: string, render: (path: string) => Promise<T>): Promise<{ status: number; body: string }> {
  const join = (query: string): string => path + (path.includes('?') ? '&' : '?') + query;
  const first = await render(path);
  if (first.status !== 200) return { status: first.status, body: String(first.body) };
  const items = [...new Set([...String(first.body).matchAll(/[?&](?:amp;)?item=(\d+)/g)].map((match) => match[1]))].slice(0, ITEMS_READ);
  const bodies = [String(first.body)];
  for (const query of [...items.map((item) => `item=${item}`), ...TASK_VIEWS]) {
    const view = await render(join(query));
    if (view.status !== 200) return { status: view.status, body: String(view.body) };
    bodies.push(String(view.body));
  }
  return { status: 200, body: bodies.join('\n') };
}
