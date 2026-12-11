// Charts are drawn by the Circle design library (circle-design/components/chart-parts) from the caller's observed values:
// the plot, a hit area per point with its values for readers, the readouts the console's script shows, and the same
// numbers as a table. This file gives the library the console's words, number format and series colours. Every figure is
// legible (PR #135): pointed at or reloading, its marks keep 3:1 against the ground.
import {chart as designChart,curve as designCurve,parts as designParts,pointText as designPointText,timeline as designTimeline,type ChartSeries} from 'circle-design/components/chart-parts';
import {stat as designStat} from 'circle-design/components/stat';
import {asChild,emptyBlock,fromDesign,html,type Html} from './html.ts';
import {count} from './numbers.ts';
import {tooltip} from './presentation.ts';

/**
 * One series of a chart. `unit` is what a value counts or measures, written after the number where a point is read alone
 * (a hover text, the tooltip: 启动任务：8 毫秒); `column` is the head of its column in the table (耗时（毫秒）). A series
 * without them is read by its label, as a legend names it.
 */
export interface Series {label:string;className?:string;unit?:string;column?:string}
export interface Point {label:string;values:readonly number[]}
const TABLE='以表格查看';
/** The console's colour names (s1–s4 the chart palette, fill-* the check results) as the library's series colours. */
const PART:Record<string,string>={'fill-pass':'pass','fill-fail':'fail','fill-judgment':'info','fill-incomplete':'warn','fill-unknown':'muted','fill-unchecked':'muted'};
const colour=(className?:string)=>className===undefined?undefined:/^s([1-4])$/.exec(className)?.[1]??PART[className]??className;
const toDesign=(series:readonly Series[]):ChartSeries[]=>series.map(s=>({name:s.label,s:colour(s.className),unit:s.unit,column:s.column}));
const heading=(title:string,note?:string)=>note?asChild(tooltip(title,note)):title;

/** A point read alone (issue 240): what it is, then each value with its unit; a title is never used as a unit. */
export const pointText=(point:Point,series:readonly Series[]):string=>designPointText(point,toDesign(series),count);

/** What a figure needs beyond its data. untitled: it is the body of a card whose head names it already (the library's
 *  untitled figure): its own title is read and not shown, and with nothing to draw it is the empty state in a card. */
export interface FigureOptions {untitled?:boolean}

/** Values never come from client calculations; hover targets point to server-rendered readouts and table rows. */
export function chart(title:string,points:readonly Point[],series:readonly Series[],mode:'bar'|'line'='bar',note?:string,axisLabel='日期',options:FigureOptions={}):Html{
 return fromDesign(designChart({kind:mode,title,heading:heading(title,note),level:3,tableLabel:TABLE,legible:true,untitled:options.untitled,axisLabel,format:count,points,series:toDesign(series),empty:asChild(emptyBlock('没有可绘制的记录',{card:options.untitled}))}));
}

/**
 * Rows compared by one value. `measure` says what the rows are (the head of the first column: 调用, 原因, 成员), what the
 * value is (the head of its column: 耗时（毫秒）, 条目数) and its unit where a row is read alone (毫秒, 个条目).
 */
export interface Measure {rows:string;column:string;unit:string}
export function comparisons(title:string,rows:readonly {label:string;value:number}[],note:string|undefined,measure:Measure,options:FigureOptions={}):Html{
 if(rows.length===1){
  if(!Number.isFinite(rows[0].value)||rows[0].value<0)throw new RangeError('Chart values must be finite non-negative observations');
  return fromDesign(designStat({label:heading(rows[0].label,note),value:count(rows[0].value),unit:measure.unit}));
 }
 return chart(title,rows.map(row=>({label:row.label,values:[row.value]})),[{label:measure.column,column:measure.column,unit:measure.unit}],'bar',note,measure.rows,options);
}

export function parts(rows:readonly {label:string;value:number;className:string}[],title:string,options:FigureOptions={}):Html{
 return fromDesign(designParts({title,level:3,tableLabel:TABLE,legible:true,untitled:options.untitled,format:count,head:['状态','数量'],rows:rows.map(row=>({name:row.label,value:row.value,s:colour(row.className)??'muted'}))}));
}

/** One line of a curve. A null value is an interval nobody has a reading for: the line breaks there, it is never drawn as 0. */
export interface CurveSeries {label:string;className?:string;values:readonly (number|null)[]}
export interface Curve {
 title:string;note?:string;
 /** One per point, for the read-out. */
 labels:readonly string[];
 series:readonly CurveSeries[];
 max:number;ticks:readonly number[];tick:(value:number)=>string;value:(value:number)=>string;
 /** The x axis: a point's index and its text. */
 xLabels:readonly (readonly [number,string])[];
 /** A moment on the curve: a vertical line with its name. */
 marks?:readonly {index:number;label:string;side?:'left'|'right';low?:boolean}[];
 /** A known value off the sampled line, such as the heap in a crash report. */
 points?:readonly {index:number;value:number;label:string}[];
 /** Points one read-out covers, so that a long curve stays a small page; it shows the largest of them, with `least` the smallest. */
 hoverEvery?:number;
 least?:boolean;
 table?:{head:readonly string[];rows:readonly (readonly unknown[])[]};
}

/** A line that may break, with the same read-outs and table as chart(). */
export function curve(input:Curve):Html{
 const table=input.table?{head:input.table.head,rows:input.table.rows.map(row=>row.map(cell=>typeof cell==='number'?count(cell):asChild(cell))),numeric:input.table.head.map((_,i)=>i).filter(i=>input.table!.rows.some(row=>typeof row[i]==='number'))}:undefined;
 // The console's note explains the title in its tooltip; it is not a visible note under it.
 const {note,...rest}=input;
 return fromDesign(designCurve({...rest,heading:heading(input.title,note),level:3,tableLabel:TABLE,legible:true,unknown:'未知',series:input.series.map(line=>({name:line.label,s:colour(line.className),values:line.values})),table,
  empty:asChild(emptyBlock({title:'此时段暂无可用样本',text:'观测值未知，不能据此判断为零或健康。'}))}));
}

export interface Span {label:string;detail?:string;start:number;end:number;point?:boolean;url?:string}
/** One temporal series: colour denotes the area's elapsed spans, never a mix of activity and result colours. */
export function timeline(title:string,spans:readonly Span[],note?:string):Html{
 const time=(epoch:number)=>new Date(epoch).toLocaleTimeString('zh-CN',{hour12:false});
 const description=(span:Span)=>span.label+'；'+(span.detail??'')+(span.point?'；记录时间点；耗时未记录':'');
 return fromDesign(designTimeline({title,heading:heading(title,note),level:3,tableLabel:TABLE,legible:true,time,empty:asChild(emptyBlock('没有可展示的执行记录')),
  spans:spans.map(span=>({...span,href:span.url})),
  describe:span=>description(span as Span),
  readout:span=>span.point?{value:new Date(span.start).toISOString(),name:'记录于',lines:['耗时未记录',span.detail??'']}:{value:`${count(span.end-span.start)} 毫秒`,name:'跨度',lines:[span.detail??'']},
  table:{head:['步骤','说明','记录类型','开始或记录时间','结束时间','跨度（毫秒）'],numeric:[5],rows:spans.map(span=>[span.url?asChild(html`<a href="${span.url}">${span.label}</a>`):span.label,span.detail??'',span.point?'记录时间点':'持续区间',new Date(span.start).toISOString(),span.point?'不适用':new Date(span.end).toISOString(),span.point?'未记录':count(span.end-span.start)])}}));
}
