// Passages of a manual that speak of commands beneath whose headings they do not stand: what a command leaves off by default can be
// written with the command that turns it on, and nowhere at the first. Which passages these are is declared by the product
// (`also_describes` in the parameters of a manual producer), by the words of the manual themselves, and never read out of the prose.
import type {ProducedEntry} from '../../../../../contracts/src/product.ts';
import type {CommandCatalog} from '../cases-commands.ts';
import {isRecord} from '../util.ts';
import {exactNode} from './structure.ts';
import {stop} from './tree.ts';

/** `text`: words of the manual as they stand in one of its entries. `commands`: the commands of the tree that they speak of as well. `manual`: the manual whose entries are meant, by its name; without it those of each. */
export interface PassageDeclaration {text:string;commands:string[];manual?:string}

const sentence=(value:unknown):value is string=>typeof value==='string'&&value.trim()!==''&&value===value.trim();
export function passagesOf(value:unknown):PassageDeclaration[]{
 if(value===undefined||value===null)return [];
 if(!Array.isArray(value)||!value.every(row=>isRecord(row)&&Object.keys(row).every(key=>key==='text'||key==='commands'||key==='manual')&&sentence(row.text)&&(row.manual===undefined||sentence(row.manual))&&Array.isArray(row.commands)&&row.commands.length>0&&row.commands.every(sentence)))
  return stop('also_describes','also_describes 要写成 [{text, commands, manual?}]：text 是手册原文，commands 是命令树里的命令，manual 是手册名','包作者改正 product.json 里手册生产器的 also_describes 后重产，旧根不动');
 return value as PassageDeclaration[];
}

const nfc=(text:string):string=>text.normalize('NFC');
/**
 * Marks each entry that has a declared passage with it and with the commands it speaks of as well (`data.also_describes`), and says which part of the declaration this manual or this tree does not have. The entries stay where they are,
 * with their words and their fragments. Left out are definitions, which are no prose, and what a producer marks as reference only, which states nothing. The words are compared as the Hub stores them, in NFC.
 */
export function markPassages(entries:readonly ProducedEntry[],declared:readonly PassageDeclaration[],catalog:CommandCatalog|null):string[]{
 // A family without a manual of its own for this build has no entry to look in, and nothing to say of a declaration.
 if(!entries.length)return [];
 const warnings:string[]=[];
 for(const row of declared){
  const text=nfc(row.text),holding=entries.filter(entry=>(row.manual===undefined||entry.data.manual_name===row.manual)&&nfc(entry.statement).includes(text)),having=holding.filter(entry=>entry.kind!=='definition'&&entry.data.reference_only!==true);
  if(!having.length){warnings.push(`also_describes：${row.manual===undefined?'':`（${row.manual}）`}${holding.length?'只有定义或示例带着':'手册里没有哪一条完整带着'}这句原文“${text}”；下一步按这个版本的手册核对声明，原文要整句落在同一条里`);continue;}
  const known=row.commands.filter(command=>exactNode(catalog,command.split(' '))!==null),missing=row.commands.filter(command=>!known.includes(command));
  if(missing.length)warnings.push(`also_describes：命令树里没有 ${missing.join('、')}（原文“${text}”）；下一步按这个构建的命令树核对声明`);
  if(known.length)for(const entry of having)entry.data={...entry.data,also_describes:[...(entry.data.also_describes as PassageDeclaration[]|undefined??[]),{text,commands:[...new Set(known)]}]};
 }
 return warnings;
}
