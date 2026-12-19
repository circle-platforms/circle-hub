// The conclusions of a check on a page, each a block of its own (the library's evidence) with its recorded fields folded under it.
import { ProducerKindSchema, VerdictSchema, uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import type { Claim } from '../../../contracts/src/claim.ts';
import { INTERFACE_LABELS, claimFields } from '../claims.ts';
import { asChild, definitions, fromDesign, html, type Html } from './html.ts';
import { fold, technical, technicalCode, tooltip } from './presentation.ts';
import { withoutNumbers } from './task-result.ts';
import { count } from './ui.ts';
import { h, icon as designIcon } from 'circle-design/markup';
import { Check, CircleDashed, Sparkles, X } from 'circle-design/icons';
import { evidenceClass, EVIDENCE_PARTS } from 'circle-design/components/evidence';
import { tagClass } from 'circle-design/components/tag';

const CLAIM_TERM_NOTES: Record<string, string> = { 性质与依据等级: '这条结论是什么性质、靠什么得出。“观察上的规则”指由规则直接根据观察到的事实得出；“主张上的规则”指由规则根据已有的主张得出。' };
const claimTerm = (label: string): string | Html => Object.hasOwn(CLAIM_TERM_NOTES, label) ? tooltip(label, CLAIM_TERM_NOTES[label]) : label;

/** Every field of a claim as recorded; a digest or a reference stands behind its own disclosure. */
const claimDefinitions = (claim: Claim, ruleWithdrawn: boolean): Html =>
  html`<div data-evidence>${definitions(claimFields(claim, ruleWithdrawn, INTERFACE_LABELS).map(([label, value]) => [claimTerm(label), /[a-f0-9]{32,}|(?:src|tree|rec):/.test(value) ? technicalCode(value) : value]))}</div>`;

/**
 * One conclusion (the library's evidence): its verdict (a check, an x or a dashed circle) and who produced it (sparkles for a
 * model), its statement as recorded, and every field folded under 查看主张. Equal conclusions are one block that says how
 * many they are. The recorded values are data (data-evidence); a digest or a reference stands behind its own disclosure.
 * lines: a program strings its conclusion together with ；, so each clause reads on a line of its own, without the Hub's numbers.
 */
function evidenceBlock(own: readonly Claim[], ruleWithdrawn: boolean, lines = false): Html {
  const [claim] = own, { verdict, rank, text } = claim.statement, passed = verdict === VerdictSchema.enum.pass, failed = verdict === VerdictSchema.enum.fail, model = claim.warrant.producer === ProducerKindSchema.enum.model;
  const fields = technical(html`${own.map((one) => claimDefinitions(one, ruleWithdrawn))}`, '查看主张');
  const said = h('span', { 'data-evidence': true }, lines ? clauses(withoutNumbers(text)).map((line, index) => [index === 0 ? null : h('br', null), line]) : text);
  // The library colours a passed and a failed claim; any other verdict keeps its neutral rule.
  return fromDesign(h('figure', { class: evidenceClass(), 'data-verdict': passed || failed ? verdict : undefined },
    h('figcaption', { class: EVIDENCE_PARTS.head },
      verdict === undefined ? null : h('span', { class: EVIDENCE_PARTS.verdict }, designIcon((passed ? Check : failed ? X : CircleDashed).inner, { size: 13 }), uiLabelOf('verdict', verdict)),
      rank ? h('span', { class: tagClass({ size: 'sm' }) }, rank) : null,
      h('span', { class: model ? EVIDENCE_PARTS.judge + ' is-model' : EVIDENCE_PARTS.judge }, model ? designIcon(Sparkles.inner, { size: 12 }) : null, uiLabelOf('producer_kind', claim.warrant.producer), own.length > 1 ? ` · ${count(own.length)} 条` : null)),
    text === '' ? null : h('div', { class: EVIDENCE_PARTS.why }, h('b', null, '陈述'), said),
    asChild(fields)));
}

export function claimBlock(claim: Claim): Html {
  return evidenceBlock([claim], false);
}

export function claimBlockAtRead(ruleWithdrawn:boolean):typeof claimBlock{
  return ruleWithdrawn?claim=>evidenceBlock([claim],true):claimBlock;
}

const isModel = (claim: Claim): boolean => claim.warrant.producer === ProducerKindSchema.enum.model;
/** What failed first, then what a model judged, then the rest, what passed last. */
const rankOf = (claim: Claim): number => claim.statement.verdict === VerdictSchema.enum.fail ? 0 : isModel(claim) ? 1 : claim.statement.verdict === VerdictSchema.enum.pass ? 3 : 2;

/** A program strings its conclusion together with ；: each clause reads better on a line of its own. One inside brackets stays. */
export const clauses = (text: string): string[] => text.split(/；(?![^（]*）)/).filter(Boolean);

const PASSED_SHOWN = 3;

/**
 * The conclusions of one check, what failed first. Those a program passed stand behind one line where they are many or
 * something else was said, for nobody asks why something passed. lines: the conclusions are the result itself (a run of facts):
 * nothing is folded.
 */
export function claimBlocks(claims: readonly Claim[], { ruleWithdrawn, lines = false }: { ruleWithdrawn: boolean; lines?: boolean }): Html {
  const quiet = (claim: Claim): boolean => !lines && !isModel(claim) && claim.statement.verdict === VerdictSchema.enum.pass;
  const blocks = (own: readonly Claim[]): Html[] => [...Map.groupBy([...own].sort((a, b) => rankOf(a) - rankOf(b)), ({ statement, warrant }) => JSON.stringify([statement.verdict, warrant.producer, statement.rank, statement.text])).values()].map((group) => evidenceBlock(group, ruleWithdrawn, lines));
  const said = claims.filter((claim) => !quiet(claim)), passed = claims.filter(quiet);
  if (passed.length === 0 || (said.length === 0 && passed.length <= PASSED_SHOWN)) return html`${blocks(claims)}`;
  return html`${blocks(said)}${fold(`${said.length === 0 ? '' : '另有 '}${count(passed.length)} 条通过的结论`, html`<div class="hub-stack">${blocks(passed)}</div>`, { compact: true })}`;
}
