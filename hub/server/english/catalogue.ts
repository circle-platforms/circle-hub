// The English of what the Hub writes in Chinese (decision 407). The Hub throws and stores Chinese sentences; here each has its English, by
// the sentence itself (contracts/src/sentences.ts says how a sentence is found). A record written before a sentence got its English is
// covered too. What the functions of a pack say has its English in the pack (tables/english.json) and is learned when the pack is read.
// Only the answers of the tools ask here (for-model.ts, tools.ts): nothing is decided on a sentence. tools/english-catalogue.ts reads the
// sources and names what has no entry.
import { CORE_VIOLATION_CODES, PROTOCOL_CODES } from '../../../contracts/generated/protocol.ts';
import { sentencesOf, type Catalogue, type InEnglish } from '../../../contracts/src/sentences.ts';
import { DISPATCH } from './dispatch.ts';
import { KNOWLEDGE } from './knowledge.ts';
import { RECORDS } from './records.ts';
import { RUNS } from './runs.ts';
import { SOURCES } from './sources.ts';
import { ZOD } from './zod.ts';

export const CATALOGUE: Catalogue = { ...SOURCES, ...RECORDS, ...KNOWLEDGE, ...DISPATCH, ...RUNS };

/** The registered texts of the codes, which a refusal may go on from. */
const REGISTERED: Catalogue = Object.fromEntries([...Object.values(PROTOCOL_CODES), ...Object.values(CORE_VIOLATION_CODES)].flatMap(({ when, fix, english }) => [[when, english.when], [fix, english.fix]]));

/** What the packs say, by pack: a version adds to what the earlier ones said, since their results are still read. */
const learned = new Map<string, Catalogue>();
let find: InEnglish | null = null;

export function learnEnglish(pack: string, sentences: Catalogue): void {
  const known = learned.get(pack);
  if (known !== undefined && Object.entries(sentences).every(([sentence, english]) => known[sentence] === english)) return;
  learned.set(pack, { ...known, ...sentences });
  find = null;
}

/** A text of the Hub or of a pack in English, or undefined when it is not one. */
export const inEnglish: InEnglish = (text, own) => {
  find ??= sentencesOf(Object.assign({}, ZOD, REGISTERED, ...learned.values(), CATALOGUE) as Catalogue);
  return find(text, own);
};
