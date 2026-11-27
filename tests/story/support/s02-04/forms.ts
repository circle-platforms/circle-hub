// What a person finds on a console page: its forms, read from the markup the way a browser would send them, and a way to find
// one operation by the words on its controls instead of by its address and field names (the page may change both).
import { visibleText } from './browser.ts';

export interface PageForm {
  action: string;
  method: string;
  /** What is written inside the form: labels, tips, option and button texts. */
  inner: string;
  /** The line of heading just before the form. */
  heading: string;
  /** The values the browser would send as the page stands: hidden and typed fields, the selected option, the checked radio button. */
  fields: Record<string, string>;
  /** What can be chosen, by field name: the options of a select and the radio buttons, with the words a person reads on them. */
  choices: Record<string, { value: string; label: string }[]>;
  /** The submit buttons, with their words and the name and value they send. */
  buttons: { label: string; name?: string; value?: string }[];
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'" };
const decode = (text: string): string => text.replace(/&(?:amp|lt|gt|quot|#39|#x27);/g, (entity) => ENTITIES[entity] ?? entity);

function attributesOf(attributes: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [, name, quoted, single, bare] of attributes.matchAll(/([^\s=\/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    found.set(name.toLowerCase(), decode(quoted ?? single ?? bare ?? ''));
  }
  return found;
}

/** Every form of the page. */
export function formsOf(html: string): PageForm[] {
  const forms: PageForm[] = [];
  for (const match of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const at = match.index ?? 0;
    const attributes = attributesOf(match[1]);
    let rest = match[2];
    const fields: Record<string, string> = {};
    const choices: PageForm['choices'] = {};
    const buttons: PageForm['buttons'] = [];

    for (const select of match[2].matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)) {
      rest = rest.replace(select[0], ' ');
      const name = attributesOf(select[1]).get('name');
      if (name === undefined) continue;
      const options = [...select[2].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map((option) => {
        const optionAttributes = attributesOf(option[1]);
        const label = visibleText(option[2]);
        return { value: optionAttributes.get('value') ?? label, label, selected: optionAttributes.has('selected') };
      });
      choices[name] = options.map(({ value, label }) => ({ value, label }));
      const chosen = options.find((option) => option.selected) ?? options[0];
      if (chosen !== undefined) fields[name] = chosen.value;
    }

    const radioLabels = new Map<string, string>();
    for (const label of rest.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/gi)) {
      for (const radio of label[1].matchAll(/<input\b[^>]*>/gi)) radioLabels.set(radio[0], visibleText(label[1]));
    }
    for (const input of rest.matchAll(/<input\b([^>]*)>/gi)) {
      const inputAttributes = attributesOf(input[1]);
      const name = inputAttributes.get('name');
      const type = (inputAttributes.get('type') ?? 'text').toLowerCase();
      if (type === 'submit') {
        const value = inputAttributes.get('value') ?? '';
        buttons.push({ label: value, ...(name === undefined ? {} : { name, value }) });
      } else if (type === 'button' || type === 'image' || type === 'reset' || type === 'file' || name === undefined) {
        continue;
      } else if (type === 'radio') {
        const value = inputAttributes.get('value') ?? 'on';
        (choices[name] ??= []).push({ value, label: radioLabels.get(input[0]) ?? '' });
        if (inputAttributes.has('checked')) fields[name] = value;
      } else if (type === 'checkbox') {
        if (inputAttributes.has('checked')) fields[name] = inputAttributes.get('value') ?? 'on';
      } else {
        fields[name] = inputAttributes.get('value') ?? '';
      }
    }
    for (const button of rest.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
      const buttonAttributes = attributesOf(button[1]);
      if ((buttonAttributes.get('type') ?? 'submit').toLowerCase() !== 'submit') continue;
      const name = buttonAttributes.get('name');
      buttons.push({ label: visibleText(button[2]), ...(name === undefined ? {} : { name, value: buttonAttributes.get('value') ?? '' }) });
    }

    forms.push({
      action: attributes.get('action') ?? '',
      method: (attributes.get('method') ?? 'get').toLowerCase(),
      inner: visibleText(match[2]),
      heading: visibleText(html.slice(Math.max(0, at - 400), at)).slice(-60),
      fields,
      choices,
      buttons,
    });
  }
  return forms;
}

export type Role = 'admin' | 'user';

const IS_ADMIN = (label: string): boolean => /管理员/.test(label) && !/普通/.test(label);
const IS_MEMBER = (label: string): boolean => !/管理员/.test(label) && /成员|用户/.test(label);
const SAYS_ROLE = /角色/;
const CHANGES_TO_A_ROLE = /改为|改成|设为|设成|变为|变成|提升|降为|降级/;

/** An operation on the page that changes an account's role: the form, and what it sends to give the account a role. */
export interface RoleOperation {
  form: PageForm;
  /** The fields the form sends to make the account this role, or null when the form does not offer it. */
  fieldsFor(role: Role): Record<string, string> | null;
}

/** The forms that change a role, found by the words on their controls: "角色" in or just before the form, or buttons that say "改为管理员" and the like. */
export function roleOperations(html: string): RoleOperation[] {
  const found: RoleOperation[] = [];
  for (const form of formsOf(html)) {
    const verbs = form.buttons.some((button) => CHANGES_TO_A_ROLE.test(button.label) && (IS_ADMIN(button.label) || IS_MEMBER(button.label)));
    if (!SAYS_ROLE.test(form.inner) && !SAYS_ROLE.test(form.heading) && !verbs) continue;
    found.push({
      form,
      fieldsFor(role) {
        const wanted = role === 'admin' ? IS_ADMIN : IS_MEMBER;
        for (const [name, options] of Object.entries(form.choices)) {
          const option = options.find((candidate) => wanted(candidate.label));
          if (option !== undefined) return { ...form.fields, [name]: option.value };
        }
        const button = form.buttons.find((candidate) => wanted(candidate.label));
        if (button !== undefined) return { ...form.fields, ...(button.name === undefined ? {} : { [button.name]: button.value ?? '' }) };
        return null;
      },
    });
  }
  return found;
}

/** The operation that gives an account this role, or null when the page has none. */
export function roleOperation(html: string, role: Role): (RoleOperation & { fields: Record<string, string> }) | null {
  for (const operation of roleOperations(html)) {
    const fields = operation.fieldsFor(role);
    if (fields !== null) return { ...operation, fields };
  }
  return null;
}
