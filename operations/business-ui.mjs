import {money,paymentPeriod,receiptPeriod,dishEconomics,quotePipeline,demandOutlook,periodStart} from './business.mjs';
import {addDays} from './domain.mjs';
const e=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number=n=>Number(n).toLocaleString('en-US',{maximumFractionDigits:2});
const date=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
const row=(title,detail,value)=>'<div class="line business-row"><div><strong>'+e(title)+'</strong>'+(detail?'<small class="muted">'+e(detail)+'</small>':'')+'</div><strong>'+e(value)+'</strong></div>';
const details=(title,body)=>'<details class="bi-more disclosure"><summary>'+e(title)+'<span aria-hidden="true">›</span></summary><div class="disclosure-body">'+body+'</div></details>';
const labels={meal_prep:'Meal prep',catering:'Catering',mixed:'Mixed',other:'Other / unclassified'};
const tones={meal_prep:'rose',catering:'sage',mixed:'sand',other:'gray'};
const percent=(n,d)=>d>0?Math.max(0,Math.min(100,n/d*100)):0;
const mini=(label,value,detail,tone='')=>'<div class="bi-kpi '+tone+'"><span>'+e(label)+'</span><strong>'+e(value)+'</strong><small>'+e(detail)+'</small></div>';
const card=(name,sub,html,extra='')=>'<section class="card bi-card '+extra+'"><header class="bi-card-head"><h2>'+e(name)+'</h2><span>'+e(sub)+'</span></header>'+html+'</section>';
const empty=(title,sub)=>'<div class="bi-empty"><strong>'+e(title)+'</strong><span>'+e(sub)+'</span></div>';
const track=(n,d,tone='rose')=>'<div class="bi-track" role="img" aria-label="'+e(number(n)+' of '+number(d))+'"><i class="'+tone+'" style="width:'+percent(n,d).toFixed(2)+'%"></i></div>';
function compactMoney(c){
 const v=c/100;return new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',notation:Math.abs(v)>=1000?'compact':'standard',maximumFractionDigits:Math.abs(v)>=1000?1:Math.abs(v)<10?2:0}).format(v);
}
// Columns show signed amounts on a consistent zero baseline. Exact values remain available below.
function trend(daily,label,tone='rose'){
 const max=Math.max(0,...daily.map(r=>r.net)),min=Math.min(0,...daily.map(r=>r.net));
 const nice=n=>{if(n<=0)return 0;const magnitude=10**Math.floor(Math.log10(n));return Math.ceil(n/magnitude)*magnitude;};
 const hi=nice(max)||(!min?100:0),lo=-nice(-min),range=hi-lo||1,zero=hi/range*100;
 const ticks=hi>0&&lo<0?[hi,0,lo]:hi>0?[hi,hi/2,0]:[0,lo/2,lo];
 const axis=ticks.map(v=>'<span style="top:'+((hi-v)/range*100).toFixed(2)+'%">'+e(compactMoney(v))+'</span>').join('');
 const lines=ticks.map(v=>'<i class="'+(v===0?'baseline':'')+'" style="top:'+((hi-v)/range*100).toFixed(2)+'%"></i>').join('');
 const chart=daily.map(r=>{const h=Math.abs(r.net)/range*100,top=r.net>=0?zero-h:zero;return '<div class="bi-column" title="'+e(date(r.date)+' · '+money(r.net))+'"><i class="'+(r.net<0?'sand':tone)+'" style="top:'+top.toFixed(3)+'%;height:'+h.toFixed(3)+'%"></i></div>';}).join('');
 const mid=daily[Math.floor((daily.length-1)/2)];
 return '<div class="bi-chart" role="img" aria-label="'+e(label+'; exact daily values below')+'"><div class="bi-y-axis">'+axis+'</div><div class="bi-plot"><div class="bi-gridlines">'+lines+'</div><div class="bi-columns">'+chart+'</div><div class="bi-x-axis"><span>'+e(date(daily[0].date))+'</span><span>'+e(date(mid.date))+'</span><span>'+e(date(daily.at(-1).date))+'</span></div></div></div>'+details('Daily values',daily.map(r=>row(date(r.date),r.orders===undefined?'':r.orders+' orders',money(r.net))).join(''));
}
function orderMix(pay){
 if(!pay)return empty('Order mix unavailable','Load Shopify totals to see the breakdown.');
 if(!pay.orders)return empty('No orders in this period','Try a wider date range.');
 const entries=Object.entries(pay.byKind);
 return '<div class="bi-mix" role="img" aria-label="'+e(entries.map(([k,v])=>labels[k]+': '+v.orders+' orders').join(', '))+'">'+entries.filter(([,v])=>v.orders>0).map(([k,v])=>'<span class="'+tones[k]+'" style="width:'+percent(v.orders,pay.orders).toFixed(3)+'%"></span>').join('')+'</div><div class="bi-legend">'+entries.map(([k,v])=>'<div class="bi-legend-row"><span class="bi-dot '+tones[k]+'"></span><span>'+e(labels[k])+'</span><strong>'+number(v.orders)+'</strong><small>'+e(money(v.net))+'</small></div>').join('')+'</div><p class="bi-note">Bar shows order count; amounts are net payments. Mixed orders are counted once.</p>';
}
function ranked(items,measure,format,tone='rose'){
 const max=Math.max(1,...items.map(measure));
 return '<div class="bi-ranked">'+items.slice(0,3).map(x=>'<div><div class="bi-ranked-label"><span>'+e(x.title||x.name)+(x.variant?'<small>'+e(x.variant)+'</small>':'')+'</span><strong>'+e(format(measure(x)))+'</strong></div>'+track(measure(x),max,tone)+'</div>').join('')+'</div>';
}
export function renderBusinessInsights(state,today,days,financial,receipts,status={},demo=false){
 const pay=paymentPeriod(financial,today,days),spent=receiptPeriod(receipts,today,days),outlook=demandOutlook(state,today),quotes=quotePipeline(state,today),economics=dishEconomics(state,financial?.prices||[]),priced=economics.filter(r=>r.cost!==null),h=outlook.history,forecast=outlook.forecast;
 const receiptKnown=spent&&spent.count-spent.missing>0?spent.known:null;
 const receiptDaily=spent?Array.from({length:days},(_,i)=>{const d=addDays(periodStart(today,days),i);return {date:d,net:spent.daily.find(x=>x.date===d)?.cents??0};}):[];
 const portions=outlook.popular.reduce((n,x)=>n+x.total,0);
 const paymentIssue=status.paymentError||'Shopify totals not loaded';
 const receiptIssue=status.receiptError||'Confirmed receipts not loaded';
 const marginRows=economics.filter(x=>x.margin!==null).sort((a,b)=>b.margin-a.margin);
 const financeNote='Payments are received less refunded for orders created in this period, including taxes and shipping. Not accounting revenue or cash flow. External payments are not included.';
 const purchaseNote='Recorded confirmed receipts only. Totals may include tax, packaging and other purchases; unrecorded spending is unknown.';
 const economicsRows=economics.map(x=>'<div class="business-economics">'+row(x.title,x.variant||'',x.cost===null?'Cost needed':money(x.cost)+' / portion')+'<div class="split muted"><span>Current list price</span><span>'+money(x.price)+'</span></div><div class="split"><span>Food contribution</span><strong>'+money(x.contribution)+(x.margin!==null?' · '+x.margin.toFixed(0)+'%':'')+'</strong></div>'+(x.reason?'<p class="muted">'+e(x.reason)+'</p>':'')+'</div>').join('');
 return '<div class="bi-dashboard"><div class="bi-toolbar"><div><span class="bi-period">'+e(date(periodStart(today,days))+' – '+date(today))+'</span><small>'+(demo?'Sample data':'Pacific time')+'</small></div><div class="bi-controls"><div class="tabs business-tabs"><button data-insights-days="7" aria-pressed="'+(days===7)+'">7 days</button><button data-insights-days="30" aria-pressed="'+(days===30)+'">30 days</button></div><button class="quiet bi-refresh" data-insights-refresh '+(status.loading?'disabled':'')+'>'+(status.loading?'Loading…':financial||receipts?'Refresh':'Load totals')+'</button></div></div>'+
 '<div class="bi-kpi-grid">'+mini('Shopify net payments',money(pay?.net),pay?'After refunds · incl. tax & shipping':'Unavailable','hero')+mini('Shopify orders',pay?number(pay.orders):'—','Orders created')+mini('Recorded purchases',money(receiptKnown),spent?spent.count+' confirmed receipts'+(spent.missing?' · '+spent.missing+' missing total':''):'Receipts unavailable','sage')+mini('Average net / order',pay&&pay.orders?money(Math.round(pay.net/pay.orders)):'—','Including tax & shipping')+'</div>'+
 (status.loading?'<p class="bi-note" role="status">Refreshing financial totals…</p>':'')+
 '<div class="bi-chart-grid">'+card('Payment trend',days+' days',pay?'<div class="bi-chart-stat"><strong>'+money(pay.net)+'</strong><span>Net payments</span></div>'+trend(pay.daily,'Daily net payments'):'<div role="status">'+empty('No payment totals',paymentIssue)+'</div>','bi-payment')+
 card('Purchase trend',days+' days',receiptKnown!==null?'<div class="bi-chart-stat"><strong>'+money(receiptKnown)+'</strong><span>Recorded purchases</span></div>'+trend(receiptDaily,'Daily recorded receipt totals','sage'):empty('No recorded totals',spent?'No confirmed dated receipts with totals in this period.':receiptIssue),'bi-purchases')+'</div>'+
 '<div class="bi-chart-grid">'+card('Order mix','By order type',orderMix(pay))+
 card('Shopping spend','By store',spent&&spent.stores.length?ranked(spent.stores,x=>x.cents,money,'sage')+details('All stores',spent.stores.map(x=>row(x.name,'Recorded receipt total',money(x.cents))).join('')+(spent.undated?'<p class="bi-note">'+spent.undated+' undated receipts excluded.</p>':'')):empty('No store totals',spent?'No confirmed receipts with totals.':receiptIssue))+'</div>'+
 '<div class="bi-chart-grid">'+card('Menu performance','Last 8 delivery cycles','<div class="bi-chart-stat"><strong>'+number(portions)+'</strong><span>Recorded delivered portions</span></div>'+(outlook.popular.length?ranked(outlook.popular,x=>x.total,n=>number(n)) + details('All menu items',outlook.popular.map(x=>row(x.title,x.variant||'',number(x.total)+' portions')).join('')):empty('No delivery history','Complete recorded deliveries to see your top dishes.'))+'<p class="bi-note">'+h.observedWeeks+' of 8 weeks observed · missing weeks are not zero demand.</p>')+
 card('Dish economics','Current recipe costs','<div class="bi-chart-stat"><strong>'+priced.length+'<small> / '+economics.length+'</small></strong><span>Menu variants costed</span></div>'+track(priced.length,economics.length,'sage')+(marginRows.length?'<div class="bi-ranked-label bi-best"><span>Highest estimated food contribution %<small>'+e(marginRows[0].title)+(marginRows[0].variant?' · '+e(marginRows[0].variant):'')+'</small></span><strong>'+marginRows[0].margin.toFixed(0)+'%</strong></div>':'<p class="bi-note">Complete recipe costs and list prices to compare food contribution.</p>')+(economics.length?details('View dish costs',economicsRows+'<p class="bi-note">Current list prices (variants seen in last 30 days), less measured ingredients. Not actual selling prices or profit; excludes discounts, labor, overhead and fees.</p>'):''))+'</div>'+
 '<div class="bi-chart-grid">'+card('Catering pipeline','Next 14 days','<div class="bi-chart-stat"><strong>'+quotes.total+'</strong><span>Confirmed bookings</span></div>'+row('Saved pre-tax estimates',quotes.priced+' priced of '+quotes.total,quotes.priced?money(quotes.known):'—')+track(quotes.priced,quotes.total,'rose')+(quotes.rows.length?details('View bookings',quotes.rows.map(x=>row(x.label,date(x.date),money(x.revenue))).join('')):'')+'<p class="bi-note">Estimates only, not accepted or paid revenue.</p>')+
 card('Purchasing outlook','Historical baseline','<div class="bi-chart-stat"><strong>'+(forecast?forecast.items.length:'—')+'</strong><span>'+(forecast?'Ingredients to plan':'Insufficient history')+'</span></div>'+(forecast?'<p class="bi-note">Average demand across '+h.observedWeeks+' observed delivery weeks.</p>'+details('Ingredient forecast',forecast.items.map(x=>row(x.name,'Suggested review quantity',number(x.quantity)+' '+x.unit)).join('')+(forecast.unmapped.length?'<p class="note">'+forecast.unmapped.length+' dishes lack an approved recipe or yield. Outlook is incomplete.</p>':'')+'<p class="bi-note">No stock deduction or purchase recommendation.</p>'):'<p class="bi-note">At least two observed completed delivery weeks are needed.</p>'))+'</div>'+
 details('How figures are calculated','<p class="bi-note">'+e(financeNote)+'</p><p class="bi-note">'+e(purchaseNote)+'</p><p class="bi-note">Menu history, recipe coverage and catering pipeline have their own timeframes and do not change with the financial period.</p>')+'</div>';
}
