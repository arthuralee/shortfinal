import hour from './data/sfo-busy-hour.json' with {type:'json'};
import assignments from './data/sfo-bank-assets.json' with {type:'json'};
import type {TrafficSeed} from './types.ts';

export const BANK_MODE='sfoHistorical';
export const BANK_START=hour.start-180;
export const BANK_DURATION=hour.end+180-BANK_START;
export const BANK_DATE=hour.date;
export const CHECK_IN=6.5*1852;
export const APPROACH_SPEED=64;
export type BankAsset={type:string;paint:string;variant?:string;model:string};
export type BankManifest=Record<string,BankAsset>;
export const bankAssets:BankManifest=assignments;

// Only a reviewed per-flight assignment can establish paint. A carrier code
// alone does not identify the brand on a regional aircraft.
export function bankModels(manifest:BankManifest):string[] | null{
 const models=new Map<string,string>();
 if(!manifest||Object.keys(manifest).length!==76||hour.operations.length!==76)return null;
 const token=/^[a-z0-9][a-z0-9_-]*$/i;
 for(const {flight,type} of hour.operations){
  const asset=manifest[flight];
  if(!asset||asset.type!==type||![asset.paint,asset.model,...(asset.variant===undefined?[]:[asset.variant])]
    .every(v=>typeof v==='string'&&token.test(v)))return null;
  const key=[type,asset.paint,asset.variant].join('/');
  if(models.has(asset.model)&&models.get(asset.model)!==key)return null;
  models.set(asset.model,key);
 }
 return [...models.keys()];
}

export const bankFlights=hour.operations.map(op=>{
 const id=op.carrier+' '+op.flight.slice(op.carrier.length);
 const {flight,operation,second,arrival,type,remote,runway}=op;
 const due=second-BANK_START-(arrival?CHECK_IN/APPROACH_SPEED:90);
 const seed:TrafficSeed=[id,runway,due];
 return {seed,strip:{
  flight,operation,second,arrival,type,assigned:runway,
  from:arrival?remote:'SFO',to:arrival?'SFO':remote,
  scheduledLocal:new Date(second*1000).toISOString().slice(11,16),scheduledOrder:second,
  airframe:/^(A3[358]|B7[4678])/.test(type)?'widebody':'narrow',color:'#76a5f7'
 }};
}).sort((a,b)=>a.seed[2]-b.seed[2]);
export const bankFleet=Object.fromEntries(bankFlights.map(({seed,strip})=>[seed[0],strip]));
