// The aircraft ID is stable within a shift; spoken numbers are a presentation choice.
const RADIO_DIGITS=['zero','one','two','three','four','five','six','seven','eight','nine'];
const RADIO_TEENS=['ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const RADIO_TENS=['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
const radioDigitWords=n=>[...n].map(d=>RADIO_DIGITS[d]).join(' ');
const radioPair=s=>{
 const n=Number(s);
 if(n<10)return radioDigitWords(s); // Keep leading zero(es), e.g. "three zero five".
 if(n<20)return RADIO_TEENS[n-10];
 return RADIO_TENS[Math.floor(n/10)]+(n%10?' '+RADIO_DIGITS[n%10]:'');
};
export function sayCall(id){
 const [carrier,n]=id.split(' ');
 const name=carrier==='JETBLUE'?'JetBlue':carrier[0]+carrier.slice(1).toLowerCase();
 const spoken=n.length<=2?radioPair(n):n.length<=4?radioPair(n.slice(0,-2))+' '+radioPair(n.slice(-2)):radioDigitWords(n);
 return name+' '+spoken;
}
export function radioCallPattern(id){
 const [name,n]=id.toLowerCase().split(' ');
 // Only try grouped aliases immediately following the matching airline.
 const grouped=sayCall(id).split(' ').slice(1).join(' ');
 const digitWord=d=>({0:'(?:zero|oh|o)',1:'(?:one|won|wun)',2:'(?:two|too|to)',3:'(?:three|tree)',4:'(?:four|for)',5:'(?:five|fife)',8:'(?:eight|ate)',9:'(?:nine|niner)'})[d]||RADIO_DIGITS[d];
 const units=[...n].map(d=>'(?:'+d+'|'+digitWord(d)+')').join(' +');
 // ASR may mix grouped digits with words, e.g. "20 eighty three",
 // "two 17", or "2 one seven"; expand only the exact matching flight.
 const groups=n.length>2?[n.slice(0,-2),n.slice(-2)].map(g=>'(?:'+g+'|'+radioPair(g)+(g.length===1?'|'+digitWord(g):'')+')').join(' +'):'';
 const carriers={united:'(?:united|ual)',jetblue:'(?:jet *blue|jbu)',delta:'(?:delta|dal)',american:'(?:american|aal)',singapore:'(?:singapore(?: +airlines)?|sia)',airport:'(?:airport|ops)'};
 const carrier=carriers[name]||name;
 const separator='(?: +|(?=\\d))';
 const suffix='(?! +(?:[0-9]+|zero|oh|one|two|three|four|five|six|seven|eight|nine|niner)\\b)';
 const aliases=[...(groups?[groups]:[]),units,grouped,n];
 return new RegExp('\\b'+carrier+'(?: +flight)?'+separator+'(?:'+[...new Set(aliases)].join('|')+')\\b'+suffix,'gi');
}
const RADIO_DELIVERY={
 checkIn:'Flat, compact check-in. Keep the identification and position together without a pause.',
 readback:'Matter-of-fact, brisk and nearly level. Keep the instruction, runway and callsign together in one breath.',
 clarification:'Measured and direct. Briefly slow on the detail being checked, then return to the same pace.',
 unable:'Firm and level, not alarmed. Attach the callsign without a separate beat.',
 goAround:'Prompt and level, not a shout. Say the maneuver without an extra pause. Do not rush the callsign.',
};
export function radioPerformance(text,body){
 const style=/^(?:go|going) around\b/.test(body)?'goAround':
  /^(?:unable|already cleared|stopped on the runway|traffic no longer in sight)\b/.test(body)?'unable':
  /^(?:say again|confirm cleared)\b/.test(body)?'clarification':
  /^(?:visual |back on the visual |runway two seven inbound|at charlie request|clear of .* request|push complete|airborne ready|at parking|clear north side)/.test(body)?'checkIn':'readback';
 // Keep punctuation in captions/logs but don't ask the synthesizer to pause.
 const spoken=text.replace(/[,.;:]+(?=\s+\S)/g,'');
 return {text:spoken,style,direction:RADIO_DELIVERY[style]};
}
