// Charts are drawn by the Circle design library (circle-design/components/chart-parts) from the caller's observed values:
// the plot, a hit area per point with its values for readers, the readouts the console's script shows, and the same
// numbers as a table. This file gives the library the console's words, number format and series colours. Every figure is
// legible (PR #135): pointed at or reloading, its marks keep 3:1 against the ground.
import {chart as designChart,curve as designCurve,figureSwitch,parts as designParts,pointText as designPointText,timeline as designTimeline,type ChartSeries} from 'circle-design/components/chart-parts';
import {asChild,emptyBlock,fromDesign,html,type Html} from './html.ts';
import {count} from './numbers.ts';
import {tooltip} from './presentation.ts';
import {duration} from './ui.ts';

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
export interface FigureOptions {
 untitled?:boolean;
 /** The card's head carries viewSwitch(): the numbers stand in the plot's place when they are chosen. */
 switched?:boolean;
}

/** Two icons at the end of a card's head that change its figure (switched) to its numbers and back, without a script. */
export const viewSwitch=(name:string,title:string):Html=>fromDesign(figureSwitch({name,label:`${title}的显示方式`,chart:'图表',table:'表格'}));

/** Values never come from client calculations; hover targets point to server-rendered readouts and table rows. */
export function chart(title:string,points:readonly Point[],series:readonly Series[],mode:'bar'|'line'='bar',note?:string,axisLabel='日期',options:FigureOptions={}):Html{
 return fromDesign(designChart({kind:mode,title,heading:heading(title,note),level:3,tableLabel:TABLE,legible:true,untitled:options.untitled,switched:options.switched,axisLabel,format:count,points,series:toDesign(series),empty:asChild(emptyBlock('没有可绘制的记录',{card:options.untitled}))}));
}

export function parts(rows:readonly {label:string;value:number;className:string}[],title:string,options:FigureOptions={}):Html{
 return fromDesign(designParts({title,level:3,tableLabel:TABLE,legible:true,untitled:options.untitled,switched:options.switched,format:count,head:['状态','数量'],rows:rows.map(row=>({name:row.label,value:row.value,s:colour(row.className)??'muted',hollow:row.className==='fill-unknown'}))}));
}

/** One line of a curve. A null value is an interval nobody has a reading for: the line breaks there, it is never drawn as 0. */
export interface CurveSeries {label:string;className?:string;values:readonly (number|null)[]}
export interface Curve {
 title:string;note?:string;untitled?:boolean;switched?:boolean;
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

/** open: still going on; it is drawn to the right edge, which stands for now and not for a moment on the scale. */
export interface Span {label:string;detail?:string;start:number;end:number;point?:boolean;open?:boolean;url?:string}
/** One temporal series: colour denotes the area's elapsed spans, never a mix of activity and result colours. */
export function timeline(title:string,spans:readonly Span[],note?:string,options:FigureOptions={}):Html{
 const first=Math.min(...spans.map(span=>span.start)),last=Math.max(...spans.map(span=>span.end)),going=spans.some(span=>span.open);
 const oneDay=new Date(first).toDateString()===new Date(last).toDateString();
 const time=(epoch:number)=>going&&epoch===last?'至今':oneDay?new Date(epoch).toLocaleTimeString('zh-CN',{hour12:false}):new Date(epoch).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
 const description=(span:Span)=>span.label+'；'+(span.detail??'')+(span.point?'；记录时间点；耗时未记录':'');
 return fromDesign(designTimeline({title,heading:heading(title,note),level:3,tableLabel:TABLE,legible:true,untitled:options.untitled,switched:options.switched,time,empty:asChild(emptyBlock('没有可展示的执行记录')),
  spans:spans.map(span=>({...span,href:span.url})),
  describe:span=>description(span as Span),
  readout:span=>(span as Span).open?{value:'至今',name:'还在等待',lines:[span.detail??'']}:span.point?{value:new Date(span.start).toISOString(),name:'记录于',lines:['耗时未记录',span.detail??'']}:{value:duration(span.end-span.start),name:'跨度',lines:[span.detail??'']},
  table:{head:['步骤','说明','记录类型','开始或记录时间','结束时间','跨度（毫秒）'],numeric:[5],rows:spans.map(span=>[span.url?asChild(html`<a href="${span.url}">${span.label}</a>`):span.label,span.detail??'',span.open?'还在等待':span.point?'记录时间点':'持续区间',new Date(span.start).toISOString(),span.open?'至今':span.point?'不适用':new Date(span.end).toISOString(),span.open?'未结束':span.point?'未记录':count(span.end-span.start)])}}));
}

const TICKS = 2;
/** A count per day as one line, in a card whose head names it and carries viewSwitch(). */
export function dailyCurve(title: string, unit: string, days: readonly { label: string; value: number }[]): Html {
  const peak = Math.max(TICKS, ...days.map((day) => day.value)), power = 10 ** Math.floor(Math.log10(peak)), half = Math.ceil(peak / power / TICKS) * power, max = half * TICKS;
  const value = (n: number): string => `${count(n)} ${unit}`;
  return curve({
    title, untitled: true, switched: true, labels: days.map((day) => day.label), series: [{ label: title, values: days.map((day) => day.value) }], max, ticks: [0, half, max], tick: count, value,
    xLabels: [...new Set([0, Math.floor((days.length - 1) / 2), days.length - 1])].map((index) => [index, days[index].label] as const),
    table: { head: ['日期', title], rows: days.map((day) => [day.label, day.value]) },
  });
}
