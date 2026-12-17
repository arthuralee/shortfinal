export const DEP='UNITED 2083', ARR='JETBLUE 217', OPS='AIRPORT 4';
export const CROSSING=Object.freeze({x:370,south:70,north:-120,parkingX:495,parkingZ:-170});
export const AIRLINE_ARRIVAL='AMERICAN 305';
export const airport={runway:[-1000,1000],halfWidth:25,tw:135,apron:300,holds:[-720,-260,370,890]};
export const AIRCRAFT={
 [DEP]:{approach:54,rotation:63,takeoffAccel:3.7,brake:2.6,taxi:12,climb:8,exitSpeed:14,parking:-550},
 [ARR]:{approach:52,rotation:60,takeoffAccel:3.9,brake:2.4,taxi:11,climb:7,exitSpeed:14,parking:-470},
 'DELTA 639':{approach:49,rotation:58,takeoffAccel:4.4,brake:2.8,taxi:13,climb:9,exitSpeed:15,parking:-400},
 'AMERICAN 305':{approach:53,rotation:60,takeoffAccel:3.8,brake:2.5,taxi:10,climb:7,exitSpeed:14,parking:-340},
 [OPS]:{taxi:10,brake:3.1}
};
export const scenarios={
 evening:{title:'Evening Rush',short:'Standard traffic',brief:'One runway. Arrivals on final. Departures holding short. The frequency is yours.'},
 field:{title:'Field Check',short:'Airport vehicle crossing',brief:'Airport Four is holding at Charlie. Find a gap to get it across runway 27 without delaying the arrival.'},
 sequence:{title:'In Sequence',short:'Two arrivals and a crossing',brief:'Two arrivals on the visual. Sequence American behind JetBlue, or route an aircraft to North Parking across Charlie.'},
 late:{title:'Runway Not Clear',short:'Missed exit & re-sequence',brief:'A faster arrival and closely spaced traffic. Use the actual rollout and runway occupancy to sequence the next clearance.'}
};
export const EXIT={Bravo:-260,Delta:-720};
export const FINAL_X=740, GUARD_X=855, RUNWAY_END=-1000;

// The painted runway plus the simulation's clearance buffer.
export const insideRunwayEnvelope=p=>Math.abs(p.z)<48&&p.x>-1010&&p.x<1010&&p.y<9;
