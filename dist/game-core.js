/* Wordramp v0.28.0 — deterministic gameplay and question adapter. */
(function(root){
  'use strict';
  const ARENAS=[
    {id:'boulevard',name:'Sunlit Boulevard',tag:'THE CITY RUN',length:7200,speed:21,checkpoints:12,spacing:34,color:'#ffd66b',description:'Wide streets. Warm skies. Your first green light.'},
    {id:'coast',name:'Coastal Overpass',tag:'THE BRIDGE RUN',length:8100,speed:24,checkpoints:14,spacing:29,color:'#62e5e1',description:'Ocean bridges, tunnel lights and moving traffic.'},
    {id:'storm',name:'Stormcrest Expressway',tag:'THE SUMMIT RUN',length:9000,speed:27,checkpoints:16,spacing:24,color:'#b4a3ff',description:'Mountain roads. Storm clouds. One final finish line.'}
  ];
  const DIFFICULTIES={relaxed:{label:'Relaxed',extra:45,penalty:3,spacing:1.3,focus:.17,clock:.38},challenge:{label:'Challenge',extra:26,penalty:5,spacing:.87,focus:.25,clock:.55}};
  const PEDESTRIAN_WALK_TIME=1.4,PEDESTRIAN_ENTRY_TIME=1.2,VEHICLE_GAP=7.2,TASK_VIEW_DISTANCE=500;
  const REGULAR_MAX_SPEED=1.55,MAX_SPEED=3.45,NITRO_COST=30,NITRO_DURATION=2.2,NITRO_MAX_STACKS=3;
  const FOCUS_ENTRY=.42,FOCUS_RETURN=1.35,FOCUS_FAST_RETURN=.25,CHOICE_FOCUS_DISTANCE=52;
  const DAMAGE_LIMIT=3,COLLISION_GRACE={relaxed:3,challenge:2},BREAKDOWN_DURATION=1.15,IMPACT_RECOVERY=4.25;
  const RIVAL_PROFILES={
    // Arrays are per arena; see createRace. Both modes get steadily harder
    // from Sunlit to Stormcrest for a driver who never boosts, and earned
    // Nitro wins every arena. Rival pace rises by arena; later arenas, with
    // more crossings and traffic, also need faster Nitro charge (fuelGain,
    // per correct answer), tighter weaving (6 m behind a slower car, not 16 m)
    // and shorter crosswalk waits, which otherwise made Stormcrest the easiest
    // arena. Challenge rivals read faster and charge Nitro faster than Relaxed.
    // Every ride's landing replaces one obstacle stretch per route choice;
    // Challenge rivals wait longer at crossings, and Stormcrest rivals (four
    // rides) charge Nitro a little slower, to match.
    relaxed:[{pace:[1.50,1.51,1.55],think:[1.05,.7,.35],readPace:[1.35,1.45,1.53],crossWait:[2.6,1.4,.9],throttle:5.5,accuracy:[.92,.93,.98],lookAhead:3.3,burst:2.8,push:.04,fuel:60,weave:[16,16,6],fuelGain:[10,10,11]},{pace:[1.50,1.51,1.55],think:[.9,.6,.3],readPace:[1.4,1.48,1.54],crossWait:[2.6,1.4,.9],throttle:6,accuracy:[.88,.9,.97],lookAhead:3.1,burst:2.9,push:.04,fuel:60,weave:[16,16,6],fuelGain:[10,10,11]}],
    challenge:[{pace:[1.505,1.495,1.55],think:.40,readPace:1.50,crossWait:[3.6,3.4,3.0],throttle:7,accuracy:.985,lookAhead:3.7,burst:[2.9,3.0,3.3],push:.06,fuel:60,weave:6,fuelGain:[11,13,16]},{pace:[1.505,1.495,1.55],think:.30,readPace:1.55,crossWait:[3.6,3.4,3.0],throttle:7,accuracy:.95,lookAhead:3.3,burst:[2.9,3.0,3.3],push:.08,fuel:60,weave:6,fuelGain:[11,13,16]}]
  };

  const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
  function random(seed){return function(){seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
  function shuffle(items,rng=Math.random){let a=items.slice();for(let i=a.length-1;i>0;i--){let j=Math.floor(rng()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
  function distinct(a){return [...new Set(a.map(x=>String(x).trim()))];}
  // Random distractors must be clearly wrong: skip one that contains the
  // answer as a whole word or vice versa (kapı → gate vs “school gate”).
  // The full shuffle keeps RNG use identical, so seeded courses do not move.
  const signWords=t=>' '+String(t).toLowerCase().replace(/[^a-z0-9çğıöşü' ]+/g,' ').trim()+' ';
  function clearDecoy(answer,decoy){const a=signWords(answer),w=signWords(decoy);return !w.includes(a)&&!a.includes(w);}
  function decoyPair(item,rng,keep=null){
    const pool=shuffle(item.decoys,rng),clear=pool.filter(d=>clearDecoy(item.answer,d)&&(!keep||keep(d)));
    return (clear.length>=2?clear:pool).slice(0,2);
  }
  // Picture signs: a reviewed Fluent Emoji stands in for the word (picture to
  // word) or for each answer (word to picture). Wrong answers must have their
  // own, clearly different picture, so no option can also match the image.
  // The mode depends only on the slot and the card, never on the course RNG.
  const emojiFor=word=>root.EMOJI_BANK?.words?.[String(word).toLowerCase()]||null;
  function pictureDistinct(answer,decoy){
    const bank=root.EMOJI_BANK,a=String(answer).toLowerCase(),d=String(decoy).toLowerCase(),group=bank?.groups||{};
    return !!emojiFor(d)&&emojiFor(d)!==emojiFor(a)&&(group[a]==null||group[a]!==group[d]);
  }
  // Each wrong answer also needs its own picture, distinct from the other one.
  function pictureKeep(answer){const seen=new Set();return d=>{const e=emojiFor(d);if(!pictureDistinct(answer,d)||seen.has(e))return false;seen.add(e);return true;};}
  function pictureMode(unit,item,kind,index){
    if(item.type!=='translation'||!emojiFor(item.answer))return null;
    if(new Set(item.decoys.filter(d=>clearDecoy(item.answer,d)&&pictureDistinct(item.answer,d)).map(emojiFor)).size<2)return null;
    if(kind==='light'&&index===4)return 'word';
    if(kind==='light'&&index===12&&/^g[56]u/.test(unit.id))return 'image';
    if(kind==='junction'&&index===14)return 'image';
    return null;
  }
  // Rides: the correct branch of each route choice leaves the road for a
  // raised ride beside it and lands back in its lane. Each arena's rides
  // build up through the race: Sunlit's Sky Coasters (gentle, classic,
  // finale), Coastal's Sea Jumps (hop, jump, double jump) and Stormcrest's
  // Cliff Plunges (drop, tunnel, plunge, finale). A layout gives, in ride metres (0..span):
  // heights above the road ([u, h] or [u, h, slope]); the sideways path;
  // course pace relative to the road ('w' marks the slow windows, solved so
  // every ride gains exactly COASTER_GAIN metres, like a shortcut); and the
  // visual elements coaster-track.js draws on top (loops, corkscrews, helix,
  // flight, tunnel, half-pipe). Heights stay flat where loops and corkscrews
  // sit; a centre-lane ride crosses lanes only above COASTER_CLEAR.
  const COASTER_CLEAR=3,COASTER_GAIN=18;
  const RIDE_LAYOUTS={
    gentle:{hint:'The right answer rides the Sky Coaster!',title:'SKY COASTER',tagline:'THE RIGHT ANSWER RIDES IT',span:260,out:17,
      heights:[[0,0],[10,0],[50,10],[60,10.5],[90,3.5],[110,5],[118,5],[154,4.2],[172,4.5],[196,4.2],[254,0],[260,0]],
      leave:[[0,0],[50,1]],leaveCentre:[[0,0],[30,0],[72,1]],back:[[0,1],[172,1],[196,0]],
      pace:[[0,1],[8,1],[26,2],[50,1.6],[62,1.3],[90,2],[112,'w'],[156,'w'],[176,1.4],[220,1.2],[260,1]],
      elements:[{kind:'helix',start:118,end:154,radius:12,bank:1}]},
    classic:{hint:'The right answer rides the Sky Coaster!',title:'SKY COASTER',tagline:'THE RIGHT ANSWER RIDES IT',span:340,out:17,
      heights:[[0,0],[10,0],[55,12],[66,13],[96,4],[140,4],[158,8],[172,7],[212,7],[220,7.5],[252,5],[272,4.5],[334,0],[340,0]],
      leave:[[0,0],[60,1]],leaveCentre:[[0,0],[34,0],[84,1]],back:[[0,1],[252,1],[276,0]],
      pace:[[0,1],[8,1],[26,2],[56,1.75],[68,1.3],[96,2],[114,'w'],[124,'w'],[142,1.6],[158,1.25],[172,1.5],[206,1.5],[226,'w'],[242,'w'],[260,1.4],[300,1.25],[340,1]],
      elements:[{kind:'loop',start:102,end:136,radius:9.5,shift:10,settle:26},{kind:'corkscrew',start:174,end:208},{kind:'helix',start:216,end:252,radius:14,bank:1.1}]},
    finale:{hint:'The right answer rides the Sky Coaster!',title:'SKY COASTER',tagline:'THE RIGHT ANSWER RIDES IT',span:370,out:17,
      heights:[[0,0],[10,0],[58,16],[70,17],[104,3.5],[150,3.5],[168,8],[180,7.5],[226,7.5],[234,8],[272,5.5],[292,5],[362,0],[370,0]],
      leave:[[0,0],[60,1]],leaveCentre:[[0,0],[34,0],[86,1]],back:[[0,1],[276,1],[300,0]],
      pace:[[0,1],[8,1],[26,2.1],[58,1.8],[72,1.3],[104,2.2],[124,'w'],[134,'w'],[158,1.7],[170,1.3],[184,1.6],[224,1.6],[246,'w'],[262,'w'],[282,1.4],[320,1.25],[370,1]],
      elements:[{kind:'loop',start:108,end:150,radius:9.5,shift:8,settle:34,count:2},{kind:'corkscrew',start:184,end:226,turns:2},{kind:'helix',start:236,end:272,radius:15,bank:1.15}]},
    seaHop:{hint:'The right answer flies the Sea Jump!',title:'SEA JUMP',tagline:'THE RIGHT ANSWER FLIES',span:280,out:20,
      heights:[[0,0],[10,0],[50,5,.22],[110,4.5,-.25],[134,3.2],[156,5.5],[178,3.6],[200,4.8],[220,4.2],[274,0],[280,0]],
      leave:[[0,0],[44,1]],leaveCentre:[[0,0],[42,0],[90,1]],back:[[0,1],[200,1],[222,0]],
      pace:[[0,1],[8,1],[28,2],[50,2],[70,'w'],[92,'w'],[112,1.8],[134,1.6],[156,1.3],[178,1.6],[200,1.3],[222,1.4],[250,1.2],[280,1]],
      elements:[{kind:'air',start:51,end:109}]},
    seaJump:{hint:'The right answer flies the Sea Jump!',title:'SEA JUMP',tagline:'THE RIGHT ANSWER FLIES',span:330,out:20,
      heights:[[0,0],[10,0],[62,7,.27],[150,6,-.33],[176,3.5],[200,6.5],[222,3.8],[244,6.2],[266,4],[322,0],[330,0]],
      leave:[[0,0],[50,1]],leaveCentre:[[0,0],[46,0],[100,1]],back:[[0,1],[246,1],[270,0]],
      pace:[[0,1],[8,1],[30,2.2],[62,2.2],[86,'w'],[124,'w'],[150,1.9],[176,1.6],[200,1.3],[222,1.6],[244,1.3],[266,1.5],[300,1.25],[330,1]],
      elements:[{kind:'air',start:63,end:149},{kind:'roll',start:88,end:128}]},
    seaFinale:{hint:'The right answer flies the Sea Jump!',title:'SEA JUMP',tagline:'THE RIGHT ANSWER FLIES',span:340,out:20,
      heights:[[0,0],[10,0],[48,7,.3],[118,8,-.2],[134,7.4],[150,9,.35],[238,6,-.35],[256,3.6],[270,4.5],[334,0],[340,0]],
      leave:[[0,0],[48,1]],leaveCentre:[[0,0],[42,0],[96,1]],back:[[0,1],[250,1],[268,0]],
      pace:[[0,1],[8,1],[28,2.1],[48,2.1],[68,'w'],[98,'w'],[118,1.9],[134,1.5],[150,2],[172,'w'],[216,'w'],[238,1.9],[256,1.6],[270,1.4],[300,1.25],[340,1]],
      elements:[{kind:'air',start:49,end:117},{kind:'roll',start:66,end:100},{kind:'air',start:151,end:237},{kind:'roll',start:170,end:218,turns:2}]},
    cliffDrop:{hint:'The right answer drops into the Cliff Plunge!',title:'CLIFF PLUNGE',tagline:'THE RIGHT ANSWER DROPS IN',span:260,out:18,
      heights:[[0,0],[10,0],[34,4],[70,10],[78,10.4],[104,3],[130,4],[150,4.5],[196,4.2],[254,0],[260,0]],
      leave:[[0,0],[36,1]],leaveCentre:[[0,0],[28,0],[60,1]],back:[[0,1],[170,1],[194,0]],
      pace:[[0,1],[8,1],[26,1.7],[38,1.2],[50,'w'],[66,'w'],[80,1.3],[104,2.2],[130,1.7],[160,1.5],[200,1.3],[230,1.15],[260,1]],
      elements:[]},
    cliffTunnel:{hint:'The right answer drops into the Cliff Plunge!',title:'CLIFF PLUNGE',tagline:'THE RIGHT ANSWER DROPS IN',span:300,out:18,
      heights:[[0,0],[10,0],[40,6],[86,14],[94,14.5],[124,2.8],[136,2.8],[176,3.5],[188,4],[230,4.2],[244,4],[298,0],[300,0]],
      leave:[[0,0],[40,1]],leaveCentre:[[0,0],[28,0],[64,1]],back:[[0,1],[230,1],[250,0]],
      pace:[[0,1],[8,1],[26,1.7],[40,1.2],[54,'w'],[84,'w'],[96,1.2],[124,2.4],[136,2.2],[172,2],[190,1.6],[230,1.4],[270,1.2],[300,1]],
      elements:[{kind:'tunnel',start:128,end:172}]},
    cliffPlunge:{hint:'The right answer drops into the Cliff Plunge!',title:'CLIFF PLUNGE',tagline:'THE RIGHT ANSWER DROPS IN',span:320,out:18,
      heights:[[0,0],[10,0],[40,6],[96,18],[104,18.5],[136,2.5],[150,2.5],[186,3.5],[196,4],[250,4],[262,4],[316,0],[320,0]],
      leave:[[0,0],[40,1]],leaveCentre:[[0,0],[28,0],[64,1]],back:[[0,1],[252,1],[274,0]],
      pace:[[0,1],[8,1],[26,1.7],[40,1.2],[54,'w'],[92,'w'],[104,1.2],[136,2.4],[150,2.2],[186,2],[200,1.6],[250,1.6],[270,1.4],[300,1.2],[320,1]],
      elements:[{kind:'tunnel',start:140,end:184},{kind:'halfpipe',start:196,end:252,swing:4.5,bank:1}]},
    cliffFinale:{hint:'The right answer drops into the Cliff Plunge!',title:'CLIFF PLUNGE',tagline:'THE RIGHT ANSWER DROPS IN',span:325,out:18,
      heights:[[0,0],[10,0],[40,7],[100,22],[108,22.5],[138,2.5],[150,2.5],[196,3.5],[204,4],[262,4],[270,4],[323,0],[325,0]],
      leave:[[0,0],[40,1]],leaveCentre:[[0,0],[28,0],[64,1]],back:[[0,1],[262,1],[282,0]],
      pace:[[0,1],[8,1],[26,1.7],[40,1.2],[56,'w'],[96,'w'],[108,1.2],[138,2.6],[150,2.3],[196,2.1],[210,1.7],[262,1.7],[282,1.4],[300,1.2],[325,1]],
      elements:[{kind:'tunnel',start:144,end:198},{kind:'corkscrew',start:152,end:192},{kind:'halfpipe',start:206,end:262,swing:5,bank:1.1,swerves:3}]}
  };
  for(const layout of Object.values(RIDE_LAYOUTS)){Object.values(layout).forEach(v=>Array.isArray(v)&&Object.freeze(v));Object.freeze(layout);}
  // Ride layouts by arena; each arena's rides build up through the race.
  const RIDE_ORDER=[['gentle','classic','finale'],['seaHop','seaJump','seaFinale'],['cliffDrop','cliffTunnel','cliffPlunge','cliffFinale']];
  const ease=t=>{t=clamp(t,0,1);return t*t*t*(10+t*(-15+6*t));};
  // Smooth keyframes; a point with a slope ([u, v, slope]) uses a cubic
  // Hermite segment, as for a jump's takeoff and landing.
  function keyframes(points,u){
    if(u<=points[0][0])return points[0][1];
    for(let i=1;i<points.length;i++)if(u<=points[i][0]){
      const [u0,v0,m0]=points[i-1],[u1,v1,m1]=points[i],t=(u-u0)/(u1-u0);
      if(m0==null&&m1==null)return v0+(v1-v0)*ease(t);
      const l=u1-u0,a=m0??0,b=m1??0;return (2*t**3-3*t*t+1)*v0+(t**3-2*t*t+t)*l*a+(-2*t**3+3*t*t)*v1+(t**3-t*t)*l*b;
    }
    return points.at(-1)[1];
  }
  const rideLayout=route=>RIDE_LAYOUTS[route?.layout]||null;
  const rideTitle=route=>rideLayout(route)?.title||'SHORTCUT';
  // Ride position in the layout's metres, so a shorter ride keeps its shape.
  const rideAt=(route,at)=>(at-route.start)*rideLayout(route).span/(route.end-route.start);
  function coasterHeight(route,at){return route?.coaster&&at>route.start&&at<route.end?keyframes(rideLayout(route).heights,rideAt(route,at)):0;}
  // Lateral offset from the route lane: out beside the road, then back into
  // the lane while still above the traffic. A centre-lane ride waits until it
  // is above the other branches before it swings out.
  function coasterLateral(route,u){
    const layout=rideLayout(route),out=route.side*layout.out-route.lane*3.35,leave=keyframes(route.lane?layout.leave:layout.leaveCentre,u);
    return out*leave*keyframes(layout.back,u)||0;
  }
  const coasterTables=new Map();
  function coasterTable(route){
    const layout=rideLayout(route),span=route.end-route.start,key=route.layout+':'+span;let table=coasterTables.get(key);if(table)return table;
    const steps=Math.ceil(span*2),pace=w=>layout.pace.map(([u,v])=>[u,v==='w'?w:v]);
    const ratios=w=>{const points=pace(w);return Array.from({length:steps+1},(_,i)=>1/keyframes(points,i*layout.span/steps));};
    const physical=w=>{const r=ratios(w);return r.reduce((a,b,i)=>a+(i===0||i===steps?b/2:b),0)*span/steps;};
    // Faster windows always shorten the ride, so bisection is safe.
    let lo=.15,hi=3;for(let i=0;i<60;i++){const mid=(lo+hi)/2;if(physical(mid)>span-COASTER_GAIN)lo=mid;else hi=mid;}
    table=ratios((lo+hi)/2);table.step=span/steps;table.window=(lo+hi)/2;coasterTables.set(key,table);return table;
  }
  function routeRatio(route,at){
    if(!route?.coaster)return route?.ratio??1;
    const table=coasterTable(route),x=clamp((at-route.start)/table.step,0,table.length-1),i=Math.min(table.length-2,Math.floor(x));
    return table[i]+(table[i+1]-table[i])*(x-i);
  }
  // Road-relative course speed on a ride (1 on the road).
  const coasterPace=(route,at)=>1/routeRatio(route,at);
  // Cars on the raised track and cars on the road never meet.
  function deckLevel(o,at=o.at){return o?.route?.coaster&&coasterHeight(o.route,at)>=COASTER_CLEAR?1:0;}
  function makeTasks(unit,difficulty,arenaIndex,rng){
    const count=ARENAS[arenaIndex].checkpoints,used=new Set(),usedWords=new Set();
    const takeWords=words=>{const key=w=>w.toLowerCase(),fresh=words.filter(w=>!usedWords.has(key(w))),seen=words.filter(w=>usedWords.has(key(w))),picked=[...shuffle(fresh,rng),...shuffle(seen,rng)].slice(0,2);picked.forEach(w=>usedWords.add(key(w)));return picked;};
    // prefer looks only at the first four of the shuffled draw: picture signs
    // become common without crowding out the cards that have no picture.
    const take=(arr,prefer=null)=>{let fresh=arr.filter(x=>!used.has(x.id)),list=shuffle(fresh.length?fresh:arr,rng),item=(prefer&&list.slice(0,4).find(prefer))||list[0];used.add(item.id);return item;};
    const tasks=[];
    for(let i=0;i<count;i++){
      let kind=['light','repair','junction','pedestrian'][i%4], t;
      if(kind==='repair'){
        const candidates=root.REPAIR_BANK?.[unit.id]||unit.sentences.filter(x=>x.blocks.length===3);
        if(!candidates.length)throw new Error('Missing three-block repair bank: '+unit.id);
        let item=take(candidates),order=shuffle([0,1,2],rng);
        if(order.every((x,j)=>x===j))order.push(order.shift());
        t={kind,id:item.id,sourceId:item.sourceId||item.id,prompt:'Connect the three blocks in sentence order.',blocks:item.blocks.slice(),order,answer:item.blocks.join(' '),tr:item.tr||'',attempts:0,chosen:[],connection:[],solved:false};
      }else if(kind==='pedestrian'){
        const pairs=(unit.categoryPairs||[unit.categories.slice(0,2).map(c=>c.id)]).map((ids,j)=>({id:unit.id+'-category-pair-'+j,ids}));
        const pair=take(pairs),[left,right]=pair.ids.map(id=>unit.categories.find(c=>c.id===id));
        const overlap=new Set(left.yes.map(x=>x.toLowerCase()));
        const rightWords=right.yes.filter(x=>!overlap.has(x.toLowerCase()));
        const people=shuffle([...takeWords(left.yes).map(word=>({word,side:0})),...takeWords(rightWords).map(word=>({word,side:1}))],rng).map((p,j)=>({...p,id:j,originSide:j%2?-1:1,sent:false,at:0,entryAt:0,tr:unit.translations.find(t=>t.en.toLowerCase()===p.word.toLowerCase())?.tr||''}));
        t={kind,sortDuration:{relaxed:28,challenge:20}[difficulty],id:unit.id+'-crosswalk-'+i,prompt:'Guide each visitor to the right category.',categoryIds:pair.ids.slice(),labels:[left.title,right.title],options:[left.title,right.title],people,personIndex:0,pedWait:0,answer:left.title+' / '+right.title,tr:'',attempts:0};
      }else{
        // Introduce short Q&A signs on the third light, alongside vocabulary
        // clues and translations. Units absent from the upload retain their
        // complete existing bank. Each sign keeps its identity while visible.
        let type=kind==='light'?['description','translation','question','translation'][Math.floor(i/4)%4]:i<12?'grammar':'translation';
        if(type==='question'&&!root.MATCH_BANK?.[unit.id]?.some(x=>x.type===type))type='description';
        const candidates=root.MATCH_BANK?.[unit.id]?.filter(x=>x.type===type);
        if(!candidates?.length)throw new Error('Missing reviewed match bank: '+unit.id);
        // The first light and the final route prefer a card that has a picture.
        const item=take(candidates,type==='translation'&&(i===4||i===14)?x=>!!pictureMode(unit,x,kind,i):null),picture=pictureMode(unit,item,kind,i),options=shuffle(item.options||[item.answer,...decoyPair(item,rng,picture?pictureKeep(item.answer):null)],rng);
        t={kind,type,id:item.id,prompt:item.prompt,answer:item.answer,options,correctIndex:options.indexOf(item.answer),tr:item.tr||'',attempts:0};
        // Answers stay English words, so scoring, reviews and results are unchanged.
        if(picture)Object.assign(t,{picture,image:emojiFor(item.answer),optionImages:picture==='image'?options.map(emojiFor):null,
          prompt:picture==='word'?'Which word matches the picture?':'Which picture shows “'+item.answer+'”?'});
      }
      t.at=220+i*(ARENAS[arenaIndex].length-440)/(count-1);
      if(t.kind==='pedestrian')t.rows=[{at:t.at+56,options:t.labels,answer:t.answer,correctIndex:null}];
      else if(t.kind==='repair')t.rows=[{at:t.at+12,options:t.order.map(j=>t.blocks[j]),answer:t.answer,correctIndex:null}];
      else t.rows=[{at:t.at,options:t.options,answer:t.answer,correctIndex:t.correctIndex}];
      t.rowIndex=0;t.endAt=t.rows.at(-1).at;t.success=null;t.completed=false;if(t.people){t.stopAt=t.at-16;t.exitEndAt=t.at+36;t.people.forEach((p,j)=>p.at=t.at+j*3);}tasks.push(t);
    }
    // Every route choice hides a ride behind the correct sign. A centre-lane
    // ride alternates sides; an outer lane rides on its own side.
    {let rides=0;tasks.forEach((t,i)=>{
      if(t.kind!=='junction')return;const room=(tasks[i+1]?.at??ARENAS[arenaIndex].length)-t.at-240,order=RIDE_ORDER[arenaIndex]||RIDE_ORDER[0],layout=order[Math.min(rides,order.length-1)];
      if(room>=200)t.coaster={layout,span:Math.min(RIDE_LAYOUTS[layout].span,room),side:t.correctIndex===1?(rides%2?-1:1):t.correctIndex-1};rides++;
    });}
    return tasks;
  }
  function createRace(unit,difficulty='relaxed',arenaIndex=0,seed=Date.now(),settings={}){
    difficulty=difficulty==='standard'?'challenge':DIFFICULTIES[difficulty]?difficulty:'relaxed';
    const rng=random(seed),arena=ARENAS[arenaIndex],diff=DIFFICULTIES[difficulty],tasks=makeTasks(unit,difficulty,arenaIndex,random(Math.floor(rng()*4294967296))),obstacles=[];
    // Language content draws from its own stream (one draw from the course
    // seed), so card choices and bank edits never move traffic or obstacles.
    // Sparse moving traffic; stationary driving challenges belong to the open
    // intervals between generous task approaches, never inside answer lanes.
    const patterns=[],speed=8+arenaIndex*2,reactionTime={relaxed:2.3,challenge:1.6}[difficulty];
    const patternSpacing=(difficulty==='relaxed'?[66,48,44]:[58,46,40])[arenaIndex];let escape=0;
    const types=['cones','barrier','crates','pothole','barrels','fallen_branch',...(arenaIndex>0?['tire_stack','road_panels']:[]),...(arenaIndex===2?['rockfall']:[])];
    // Plan every clear stretch first, then hand some of them a traffic group.
    const stretches=[];for(let i=0;i<=tasks.length;i++){const previous=tasks[i-1],next=tasks[i],start=previous?taskZone(previous).reach+80:60,end=next?taskZone(next).start-120:arena.length-60;if(end-start>=65)stretches.push({i,start,end});}
    // Civilian traffic arrives in short groups of 2-3 that make the driver
    // weave. Relaxed is lighter; each arena is busier than the last.
    const trafficTarget={relaxed:[6,12,18],challenge:[10,18,26]}[difficulty][arenaIndex],rowGap={relaxed:[48,44,40],challenge:[40,36,34]}[difficulty][arenaIndex];
    const groups=[];for(let left=trafficTarget;left>=2;){let size=left===4?2:left<=3?left:rng()<(difficulty==='relaxed'?.35:.55)?3:2;groups.push(size);left-=size;}
    const usable=stretches.slice(0,Math.max(1,stretches.length)),hosts=new Map();
    groups.slice(0,usable.length).forEach((size,k,list)=>hosts.set(usable[Math.floor(k*usable.length/list.length)].i,size));
    for(const {i,start,end}of stretches){
      const groupSize=hosts.get(i)||0,groupPair=groupSize===3||groupSize===2&&rng()<(difficulty==='relaxed'?.3:.55),groupRows=groupPair?groupSize-1:groupSize,reserve=groupSize?(groupRows-1)*rowGap+40:0,rowsEnd=end-reserve;
      let blocked=[];
      if(rowsEnd-start>=40){
      escape=shuffle([-1,0,1].filter(l=>Math.abs(l-escape)<=1),rng)[0];
      const span=rowsEnd-start-32,rows=1+Math.floor(Math.max(0,span)/patternSpacing);
      for(let k=0;k<rows;k++){
        // Two-row beats let a driver read the gap, settle and move again.
        // Adjacent gaps prevent a sudden left-to-right demand at full Nitro.
        const oldEscape=escape,turn=k>0&&k%2===0;
        if(turn)escape=shuffle([-1,0,1].filter(l=>Math.abs(l-escape)===1),rng)[0];
        blocked=shuffle([-1,0,1].filter(l=>l!==escape),rng);
        if(turn)blocked.sort((a,b)=>(b===oldEscape)-(a===oldEscape));
        const at=rows===1?rowsEnd-16:start+16+k*span/(rows-1),paired=k===0||turn||rng()<(difficulty==='relaxed'?[.35,.5,.6]:[.55,.68,.8])[arenaIndex];
        const pattern={id:patterns.length,sequenceId:i,entry:k===0,beatIndex:Math.floor(k/2),at,escapeLane:escape,turn,kind:paired?'pair':'single',obstacleIds:[]};patterns.push(pattern);
        for(let j=0;j<(paired?2:1);j++){
          const type=types[(i*3+k+arenaIndex+j*2)%types.length],id=obstacles.length,lane=blocked[j];
          obstacles.push({id,patternId:pattern.id,at,lane,lanePos:lane,type,speed:0,cruiseSpeed:0,passed:false,hit:false,halfLength:type==='pothole'?2:1.6,halfWidth:type==='rockfall'?1.3:1.2});pattern.obstacleIds.push(id);
        }
      }}
      if(groupSize){
        // Rows in a group are rowGap apart: at least 0.4 s of lane change at
        // maximum Nitro closing speed. No row ever blocks all three lanes, and
        // each open lane is reachable from the one before it.
        const anchor=Math.max(start+20,rowsEnd+28),open=shuffle([-1,0,1],rng)[0],side=[-1,0,1].filter(l=>l!==open),pair=groupPair;
        const cars=pair?[[side[0],0],[side[1],0],...(groupSize===3?[[shuffle([-1,0,1].filter(l=>Math.abs(l-open)<=1),rng)[0],rowGap]]:[])]:shuffle([-1,0,1],rng).slice(0,groupSize).map((lane,k)=>[lane,k*rowGap]);
        const groupId=groups.indexOf(groupSize),colour=Math.floor(rng()*5);
        for(const [lane,offset]of cars){const id=obstacles.length,partner=pair&&offset===0?cars.find(c=>c!==cars.find(x=>x[0]===lane&&x[1]===offset)&&c[1]===0):null;
          obstacles.push({id,patternId:-1,trafficGroup:i,at:anchor+offset,lane,lanePos:lane,type:'traffic',speed:0,cruiseSpeed:speed,waiting:false,braking:false,color:(colour+id)%5,passed:false,hit:false,moving:false,fromLane:lane,target:lane,changed:false,laneProgress:0,dormant:true,wakeAt:anchor-300,shoulderSide:lane===0&&partner?-Math.sign(partner[0]):null});}
      }
    }
    const initialTime=arena.length/arena.speed+diff.extra+tasks.filter(t=>t.kind==='pedestrian').length*6,raceFuel=clamp(Number(settings.fuel)||0,0,100);
    // Profile fields may be per-arena arrays; resolve them once for this race.
    const rivals=settings.rivals===false?[]:['Cobalt','Ember'].map((name,i)=>{const profile=Object.fromEntries(Object.entries(RIVAL_PROFILES[difficulty][i]).map(([k,v])=>[k,Array.isArray(v)?v[arenaIndex]??v.at(-1):v]));return {id:i,name,halfWidth:1.1,halfLength:2.3,color:i?0xe57b75:0x68bbd0,at:12+i*12,lane:i?1:-1,lanePos:i?1:-1,speed:arena.speed,profile,basePace:Math.min(REGULAR_MAX_SPEED,profile.pace+arenaIndex*.025),thinkTime:profile.think,nextTask:0,reading:null,route:null,braking:false,finishedAt:null,decisions:tasks.map(()=>rng()<profile.accuracy),fuel:Math.min(raceFuel,profile.fuel+arenaIndex*10),streak:0,nitro:0,nitroLevel:0,nitroActive:false,nitroUses:0,lastNitroAt:-Infinity,plannedLane:null,signalAt:0,nextLaneChangeAt:0,laneChanges:0};});
    const s= {unit,difficulty,arenaIndex,arena,diff,rng,tasks,obstacles,patterns,patternSpacing,reactionTime,rivals,distance:0,roadTravel:0,time:initialTime,initialTime,lane:0,taskIndex:0,task:null,status:'countdown',countdown:3,invulnerable:0,slow:0,boost:0,resolve:0,correct:0,collisions:0,damage:0,damageContacts:[],lastImpact:null,impactRecovery:0,breakdown:null,failureReason:null,review:(settings.reviews||[]).filter(i=>!i.recovered).map(i=>({...i})),notice:null,elapsed:0,steered:false,speedFactor:1,worldTimeScale:1,focusAmount:0,focusAuto:null,clockFactor:1,lastPass:null,detour:0,accelerating:false,accelerationHeld:false,yielding:null,followingTraffic:false,crosswalkQueue:null,exitTask:null,fuel:raceFuel,streak:0,bestStreak:0,nitro:0,nitroLevel:0,nitroActive:false,nitroHeld:false,nitroUses:0,lastNitroAt:-Infinity,answerEvents:[],pendingReview:[],route:null,routeHistory:[],taskRevision:0,learningRecovery:0,reviewLap:false};
    if(s.review.length){const replacement=alternateReview(unit,s.review[0],rng);if(replacement){s.tasks[0]=placeReview(replacement,s.tasks[0].at);s.review[0].scheduled=true;}s.pendingReview=s.review.slice(1);scheduleReview(s);}
    return s;
  }
  function currentRow(s){return s.task?.rows[s.task.rowIndex]||null;}
  function learningKey(t){return t.learningKey||(t.kind==='repair'?'sentence:'+(t.sourceId||t.id):t.type==='grammar'?'grammar:'+(t.sourceId||t.id):'word:'+t.answer.toLowerCase());}
  function recordAnswer(s,key,firstTry,answer){
    // Fair play (fair-play.js): a question that was on screen while the player left the game, or while the page
    // was translated, can still be answered right, but not first try.
    if(firstTry&&typeof window!=='undefined'&&window.FairPlay&&window.FairPlay.taint(s.task?s.task.id:key))firstTry=false;
    s.answerEvents.push({key,firstTry,answer});
    if(!firstTry){s.streak=0;return;}
    s.streak++;s.bestStreak=Math.max(s.bestStreak,s.streak);s.fuel=Math.min(100,s.fuel+10);
    if(s.streak%3===0){s.fuel=Math.min(100,s.fuel+5);s.streakFlash=s.elapsed;}
  }
  function canNitro(s){return !!s&&!focusCruise(s)&&['driving','resolving'].includes(s.status)&&s.fuel>=NITRO_COST&&(s.nitro<=0||(s.nitroLevel||1)<NITRO_MAX_STACKS)&&!s.yielding&&!exitAssist(s)&&s.slow<=0;}
  function canEngageNitro(s){return !!s&&!focusCruise(s)&&['driving','resolving'].includes(s.status)&&!s.yielding&&!exitAssist(s)&&s.slow<=0&&(s.nitro>0||canNitro(s));}
  function laneChoice(t){return ['light','junction'].includes(t?.kind);}
  function focusCruise(s){return !!s&&['task','resolving'].includes(s.status)&&(!!s.focusAuto||s.status==='task'&&!s.task?.completed&&!s.task?.focusDone&&(['repair','pedestrian'].includes(s.task?.kind)||laneChoice(s.task)&&s.distance>=s.task.at-CHOICE_FOCUS_DISTANCE));}
  function steeringLocked(s){return focusCruise(s)&&!laneChoice(s.task);}
  function repairCruise(s){return focusCruise(s)&&s.task?.kind==='repair';}
  function canShortenFocus(s){return focusCruise(s)&&(s.focusAuto?.returning!=null||s.status==='task'&&laneChoice(s.task)&&s.task.focusLane===s.lane);}
  function beginFocusCruise(s){
    if(s.focusAuto?.taskId===s.task.id)return s.focusAuto;
    const entrySpeed=clamp(s.speedFactor,0,MAX_SPEED);
    s.focusAuto={taskId:s.task.id,kind:s.task.kind,entrySpeed,lane:s.task.kind==='pedestrian'?0:s.lane,age:0,scale:Math.min(.18,(s.difficulty==='relaxed'?3.6:4.2)/Math.max(1,s.arena.speed*entrySpeed)),returning:null};
    s.accelerating=false;s.nitroHeld=false;s.nitroActive=false;return s.focusAuto;
  }
  function returnFocusCruise(s,auto){if(auto.returning!=null)return;auto.returning=0;auto.returnScale=s.worldTimeScale??1;auto.returnFocus=s.focusAmount||0;}
  function setNitroHeld(s,active){if(!s)return false;s.nitroHeld=!!active&&!focusCruise(s)&&['driving','task','resolving'].includes(s.status);if(!s.nitroHeld&&(!s.accelerating||s.accelerationUsesNitro===false))s.nitroActive=false;return s.nitroHeld;}
  function engageNitro(s){if(!canEngageNitro(s))return false;if(s.nitro<=0&&!activateNitro(s))return false;setNitroHeld(s,true);return true;}
  function addNitro(actor,time){const live=actor.nitro>0;actor.fuel-=NITRO_COST;actor.nitroLevel=live?Math.min(NITRO_MAX_STACKS,(actor.nitroLevel||1)+1):1;actor.nitro=Math.min(NITRO_DURATION*NITRO_MAX_STACKS,(live?actor.nitro:0)+NITRO_DURATION);actor.nitroUses++;actor.lastNitroAt=time;}
  function nitroSpeed(level=1){return Math.min(MAX_SPEED,2.65+Math.max(0,level-1)*.4);}
  function activateNitro(s){if(!canNitro(s))return false;addNitro(s,s.elapsed);s.notice={type:'nitro',text:s.nitroLevel===3?'MAX CHARGE · HOLD TO BOOST':s.nitroLevel===2?'DOUBLE CHARGE · HOLD TO BOOST':'NITRO LOADED · HOLD TO BOOST',level:s.nitroLevel};return true;}
  function makeRoute(s,t,index,shortcut,ground=false){
    // A ride's ratio is its fastest point (routeRatio varies along the ride).
    if(t.coaster&&shortcut&&!ground&&index===t.correctIndex){const span=t.coaster.span,route={id:t.id+'-route-exit',taskId:t.id,start:t.at,end:t.at+span,exitEndAt:t.at+span+36,lane:index-1,shortcut:true,coaster:true,layout:t.coaster.layout,side:t.coaster.side,extra:-COASTER_GAIN,amplitude:0,startedAt:s.elapsed};route.ratio=Math.min(...coasterTable(route));return route;}
    const next=s.tasks.find(q=>q.at>t.at),span=Math.max(35,Math.min(90,(next?.at??s.arena.length)-t.at-70));
    // Beside a coaster, the centre detour sways away from the raised track.
    return {id:t.id+'-route-exit',taskId:t.id,start:t.at,end:t.at+span,exitEndAt:t.at+span+36,lane:index-1,shortcut,extra:shortcut?-18:32,ratio:(span+(shortcut?-18:32))/span,amplitude:(index-1)*(shortcut?5:11),...(t.coaster?{away:-t.coaster.side}:{}),startedAt:s.elapsed};
  }
  // The asphalt branches of a route choice. A Sky Coaster lifts off above
  // the ordinary shortcut branch, so the road itself never changes.
  function groundRoutes(s,t){return [0,1,2].map(i=>makeRoute(s,t,i,i===t.correctIndex,true));}
  function routeOffset(route,at){
    if(!route||at<route.start||at>route.end)return 0;
    if(route.coaster)return coasterLateral(route,rideAt(route,at));
    const p=clamp((at-route.start)/(route.end-route.start),0,1),envelope=Math.sin(p*Math.PI);
    return route.amplitude*envelope*envelope*envelope+(route.lane===0&&!route.shortcut?3*(route.away?route.away*envelope*envelope:Math.sin(p*Math.PI*2))*envelope*envelope:0);
  }
  function alternateReview(unit,item,rng){
    const reviewSource=root.MATCH_BANK[unit.id].find(x=>x.id===item.id.replace(/(?:-review)+$/,''));
    // An inverse translation review answers in Turkish. Repeating that miss
    // must still look up its original English learning item.
    let t,word=item.kind==='pedestrian'?item.prompt:item.type==='review'&&reviewSource?.type==='translation'?reviewSource.answer:item.answer;
    const reviewedClues={g6u7d5:'Choose the waste container marked for recycling paper, cans and bottles.',g6u10d4:'My mouth is dry and I need water. I feel ___.',g6u10d5:'It is midnight and I can barely keep my eyes open. I feel ___.',g7u3d1:'A writer tells the story of their own childhood and life. Which book is it?',g7u3d2:'A journalist writes a book about another person’s life. Which book is it?',g7u9d6:'Which waste container has a recycling symbol and collects paper and cans?',g8u8d4:'I am a basket used to collect clothes that need washing. What am I?'};
    if(item.kind==='repair'&&item.blocks){let order=shuffle([0,1,2],rng);if(order.every((v,i)=>v===i))order.push(order.shift());t={kind:'repair',blocks:item.blocks.slice(),order,answer:item.blocks.join(' '),prompt:item.tr?'Build the English sentence: '+item.tr:'Reconnect this sentence from its meaning.',tr:item.tr,chosen:[],connection:[],solved:false};}
    else if(item.type==='question'&&root.MATCH_BANK[unit.id].some(x=>x.type==='question'&&x.id===item.id.replace(/(?:-review)+$/,''))){
      const original=root.MATCH_BANK[unit.id].find(x=>x.id===item.id.replace(/(?:-review)+$/,''));if(!original?.reviewPrompt)return null;
      const options=shuffle(original.options,rng);
      t={kind:'light',type:'question',prompt:original.reviewPrompt,options,answer:original.answer,correctIndex:options.indexOf(original.answer),tr:original.tr};
    }
    else if(item.type==='grammar'){
      const original=root.MATCH_BANK[unit.id].find(x=>x.id===item.id.replace(/(?:-review)+$/,''));if(!original)return null;
      const sentence=original.prompt.replace(/^(GRAMMAR|PAST TENSE):\s*/,'').replace(/^\([^)]*\)\s*/,'');
      const options=shuffle(original.options.map(option=>sentence.replace(/_{2,}/,option)),rng),answer=sentence.replace(/_{2,}/,original.answer);
      t={kind:'light',type:'grammar',prompt:/^PAST TENSE:/.test(original.prompt)?'Choose the sentence in the past tense.':'Choose the correct English sentence.',options,answer,correctIndex:options.indexOf(answer),tr:item.tr};
    }else{
      const bank=root.MATCH_BANK[unit.id],alternative=bank.find(x=>x.answer.toLowerCase()===word.toLowerCase()&&x.prompt!==item.prompt&&x.type!=='grammar');
      if(alternative){const options=shuffle(alternative.options||[alternative.answer,...decoyPair(alternative,rng)],rng);t={kind:'light',type:alternative.type,prompt:alternative.prompt,options,answer:alternative.answer,correctIndex:options.indexOf(alternative.answer),tr:alternative.tr};}
      else{
        const category=unit.categories.find(c=>c.yes.some(w=>w.toLowerCase()===word.toLowerCase())),translation=unit.translations.find(w=>w.en.toLowerCase()===word.toLowerCase()),picture=unit.pictures.find(w=>w.word.toLowerCase()===word.toLowerCase());
        let prompt,decoys,answer=word;
        if(category){prompt='Which word belongs to '+category.title.toLowerCase()+'?';decoys=shuffle(category.no.filter(w=>!category.yes.includes(w)),rng).slice(0,2);}
        else if(picture){prompt='Object clue: '+picture.drawing.replace(new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'gi'),'this item');decoys=shuffle(unit.translations.filter(w=>w.en.toLowerCase()!==word.toLowerCase()).map(w=>w.en),rng).slice(0,2);}
        else if(translation){const card=bank.find(x=>x.type==='translation'&&x.answer.toLowerCase()===word.toLowerCase());prompt='What does “'+word+'” mean in Turkish?';answer=translation.tr;decoys=shuffle(distinct(unit.translations.filter(w=>w.tr!==answer&&(!card?.decoys||card.decoys.includes(w.en))).map(w=>w.tr)),rng).slice(0,2);}
        else {const original=bank.find(x=>x.id===item.id.replace(/(?:-review)+$/,'')),clue=original?.reviewPrompt||reviewedClues[original?.id];if(!original||!clue)return null;prompt=clue;decoys=original.options.filter(w=>w!==original.answer);}
        const options=shuffle([answer,...decoys],rng);t={kind:'light',type:'review',prompt,answer,options,correctIndex:options.indexOf(answer),tr:item.tr};
      }
    }
    return {...t,id:item.id+'-review',reviewOf:item.id,learningKey:item.learningKey||(item.kind==='pedestrian'?'word:'+word.toLowerCase():item.type==='grammar'?'grammar:'+item.id:'word:'+word.toLowerCase()),attempts:0,rowIndex:0,success:null,completed:false};
  }
  function placeReview(t,at){t.at=at;t.rows=[{at:at+(t.kind==='repair'?12:0),options:t.kind==='repair'?t.order.map(i=>t.blocks[i]):t.options,answer:t.answer,correctIndex:t.correctIndex??null}];t.endAt=t.rows[0].at;return t;}
  function scheduleReview(s){
    if(s.reviewLap||!s.pendingReview.length)return;
    // Only replace gates beyond the shared 3D visibility range, plus a margin.
    const index=s.tasks.findIndex((t,i)=>i>s.taskIndex&&t.kind==='light'&&!t.reviewOf&&t.at-s.distance>TASK_VIEW_DISTANCE+40);
    if(index<0)return;const item=s.pendingReview.shift(),t=alternateReview(s.unit,item,s.rng);
    if(t){s.tasks[index]=placeReview(t,s.tasks[index].at);s.taskRevision++;item.scheduled=true;}
  }
  function createReviewLap(unit,items,difficulty='relaxed',seed=Date.now(),settings={}){
    const s=createRace(unit,difficulty,0,seed,{...settings,rivals:false});s.reviewLap=true;s.tasks=[...new Map(items.filter(i=>!i.recovered).map(i=>[i.learningKey||i.id,i])).values()].slice(0,6).map(i=>alternateReview(unit,i,s.rng)).filter(Boolean).map((t,i)=>placeReview(t,120+i*145));
    s.review=items.filter(i=>!i.recovered).map(i=>({...i}));s.arena={...s.arena,id:'review',name:'Review Loop',length:(s.tasks.at(-1)?.endAt??120)+100,checkpoints:s.tasks.length};s.obstacles=[];s.patterns=[];s.rivals=[];s.time=s.initialTime=s.arena.length/s.arena.speed+45+s.tasks.length*15;return s;
  }
  function raceFailed(s){return !!s&&(['failed','breakdown'].includes(s.status)||!!s.failureReason||!!s.breakdown||(s.damage||0)>=DAMAGE_LIMIT);}
  function raceSucceeded(s){return !!s&&s.status==='finished'&&!raceFailed(s)&&s.distance>=s.arena.length;}
  function raceOrder(s){const dnf=raceFailed(s),racers=[{id:'player',name:'YOU',at:s.distance,finishedAt:dnf?null:s.finishedAt,dnf},...s.rivals];return racers.sort((a,b)=>!!a.dnf!==!!b.dnf?(a.dnf?1:-1):a.finishedAt!=null&&b.finishedAt!=null?a.finishedAt-b.finishedAt:a.finishedAt!=null?-1:b.finishedAt!=null?1:b.at-a.at||String(a.id).localeCompare(String(b.id)));}
  function taskZone(t){const end=t.kind==='junction'?t.at+150:t.kind==='pedestrian'?t.at+84:t.kind==='repair'?t.endAt+48:t.at+48;return {id:t.id,start:t.at-100,end,reach:t.coaster?Math.max(end,t.at+t.coaster.span+60):end,task:t};}
  // A Sky Coaster lands with a full-width shoulder, so a rival on the outer
  // passing track touches down on asphalt, as at a task apron.
  function landingZone(t){const at=t.at+t.coaster.span;return {id:t.id+'-landing',start:at-40,end:at+20,reach:at+20,task:t,landing:true};}
  function taskRoadZone(s,at){return s.tasks.map(taskZone).find(z=>at>=z.start-70&&at<=z.end+25);}
  const roadCache=new WeakMap();
  function roadCourse(s){
    let c=roadCache.get(s);if(c?.tasks===s.tasks&&c.revision===s.taskRevision)return c;
    c={tasks:s.tasks,revision:s.taskRevision,zones:[...s.tasks.map(taskZone),...s.tasks.filter(t=>t.coaster).map(landingZone)],forks:s.tasks.filter(t=>t.kind==='junction').map(t=>groundRoutes(s,t))};roadCache.set(s,c);return c;
  }
  const smoothRoad=t=>{t=clamp(t,0,1);return t*t*t*(10+t*(-15+6*t));};
  function apronWidth(s,at){let width=5.4;for(const z of roadCourse(s).zones)width=Math.max(width,5.4+6.15*Math.min(smoothRoad((at-z.start+70)/40),smoothRoad((z.end+80-at)/55)));return width;}
  // Cross sections are relative to the road centre, including the visible
  // three-way asphalt. Car bodies, rather than just lane targets, stay inside.
  function roadSpans(s,at){
    const routes=roadCourse(s).forks.find(rs=>at>=rs[0].start-30&&at<=rs[0].end+40);
    if(!routes){const width=apronWidth(s,at);return [[-width,width]];}
    const r=routes[0];let centers,half;
    if(at<r.start){centers=[-3.35,0,3.35];half=8.2-2.8*smoothRoad((at-r.start+30)/30);}
    else if(at>r.end){centers=[-3.35,0,3.35];half=5.4+2.8*smoothRoad((at-r.end)/40);}
    else{centers=routes.map(r=>r.lane*3.35+routeOffset(r,at));half=5.4;}
    const spans=centers.map(x=>[x-half,x+half]).sort((a,b)=>a[0]-b[0]),union=[];
    for(const span of spans){const last=union.at(-1);if(last&&span[0]<=last[1])last[1]=Math.max(last[1],span[1]);else union.push(span);}return union;
  }
  function vehicleOnRoad(s,body,at=body.at,lane=body.lanePos??body.lane){
    if(body.route?.coaster&&at>=body.route.start-2.3&&at<=body.route.end+2.3)return true;
    const centre=p=>courseCurve(s.arenaIndex,p)+routeOffset(body.route,p),slope=(centre(at+.1)-centre(at-.1))/.2;
    const x=lane*3.35+(body.passingOffset||0)+routeOffset(body.route,at),half=(body.halfWidth??1.25)+.42;
    return [-2.3,0,2.3].every(d=>{const edgeX=x+d*slope+courseCurve(s.arenaIndex,at)-courseCurve(s.arenaIndex,at+d);return roadSpans(s,at+d).some(([left,right])=>edgeX-half>=left&&edgeX+half<=right);});
  }
  function courseCurve(index,at){const amount=[3,7,9][index]||3;return Math.sin(at/145)*amount+Math.sin(at/320)*amount*.5;}
  function actorX(s,o,lane=o.lanePos??o.lane,at=o.at){return courseCurve(s.arenaIndex,at)+routeOffset(o.route,at)+(o.passingOffset||0)+lane*3.35;}
  function playerBody(s,physicalLane){return {id:'player',at:s.distance,lanePos:physicalLane,route:s.route,speed:s.arena.speed*s.speedFactor*(s.worldTimeScale??1),halfLength:2.3,halfWidth:1.25};}
  // A dormant traffic group is a ghost: not physical and not drawn until it wakes.
  function actors(s,physicalLane){return [...s.obstacles.filter(o=>!o.dormant),...s.rivals,playerBody(s,physicalLane)];}
  function sameRoadSpace(s,a,b){if(deckLevel(a,b.at)!==deckLevel(b))return false;const width=(a.halfWidth??1.25)+(b.halfWidth??1.25)+.2;return Math.abs(actorX(s,a,a.lanePos??a.lane,b.at)-actorX(s,b))<width;}
  // Held-input impacts use the true body width; braking assists keep a margin.
  function physicallyAligned(s,a,b){return deckLevel(a,b.at)===deckLevel(b)&&Math.abs(actorX(s,a,a.lanePos??a.lane,b.at)-actorX(s,b))<(a.halfWidth??1.25)+(b.halfWidth??1.25);}
  function openRoadDriving(s){return s.status==='driving'&&!s.route&&!learningPaceProtected(s)&&(s.accelerationHeld||s.accelerating||s.nitroHeld&&s.nitro>0);}
  function contactDistance(body,o){return (body.halfLength??2.3)+(o.halfLength??2.3)+.25;}
  function laneStepBlocker(s,body,from,to,physicalLane){
    const x0=actorX(s,body,from),x1=actorX(s,body,to),half=body.halfWidth??1.25;
    return actors(s,physicalLane).find(o=>{
      const length=body.id==='player'?(body.halfLength??2.3)+(o.halfLength??2.3)+.1:6;
      if(o===body||o.id==='player'&&body.id==='player'||Math.abs(o.at-body.at)>length||deckLevel(o)!==deckLevel(body))return false;
      // A rival half into an escape lane may finish its move ahead of a car
      // that is clear behind it and not closing; that car's own forward guard
      // keeps the gap. Holding it in place beside a rockfall froze both cars.
      if(body.id!=='player'&&o.at<body.at&&body.at-o.at>(body.halfLength??2.3)+(o.halfLength??2.3)+.3&&(o.speed||0)<=(body.speed||0)+1)return false;
      const ox=actorX(s,o),otherHalf=o.halfWidth??1.25,fromGap=x0-ox,toGap=x1-ox;
      // A car already inside the extra safety margin may steer away. The
      // complete movement must stay on the same side and increase separation.
      if(Math.abs(fromGap)>=half+otherHalf&&fromGap*toGap>0&&Math.abs(toGap)>Math.abs(fromGap)+1e-8)return false;
      return !(Math.max(x0,x1)+half+.2<ox-otherHalf||Math.min(x0,x1)-half-.2>ox+otherHalf);
    })||null;
  }
  function laneStepClear(s,body,from,to,physicalLane){
    return (body.id==='player'||vehicleOnRoad(s,body,body.at,to))&&!laneStepBlocker(s,body,from,to,physicalLane);
  }
  function guideRouteLane(s,physicalLane){
    if(!s.route||s.route.coaster)return;
    const centre=s.route.lane,body=playerBody(s,physicalLane);
    const near=s.rivals.filter(r=>r.route?.taskId===s.route.taskId&&Math.abs(r.at-s.distance)<18);
    const clearance=lane=>Math.min(Infinity,...near.map(r=>Math.abs(actorX(s,body,lane)-actorX(s,r))));
    let target=centre;
    if(near.length&&clearance(centre)<3.5){
      const options=[centre,clamp(centre-.3,-1,1),clamp(centre+.3,-1,1)].filter(l=>playerLaneClear(s,physicalLane,l)&&vehicleOnRoad(s,body,s.distance,l));
      if(options.length)target=options.sort((a,b)=>clearance(b)-clearance(a))[0];
    }
    // Make room within the selected branch; the answer and route never change.
    if(playerLaneClear(s,physicalLane,target))s.lane=target;
  }
  function safeForwardTravel(s,body,travel,physicalLane){
    if(travel<=0)return 0;const others=actors(s,physicalLane).filter(o=>o!==body&&!(o.id==='player'&&body.id==='player'));
    const clear=at=>(body.id==='player'||vehicleOnRoad(s,body,at))&&others.every(o=>{
      const length=body.id==='player'&&openRoadDriving(s)?contactDistance(body,o)-.001:Math.max(6,(body.halfLength??2.3)+(o.halfLength??2.3)+.65);
      if(Math.abs(o.at-at)>length)return true;
      // A contacted leader may leave the extra following margin. Requiring
      // a complete 6 m gap first locks small high-frame-rate steps in place.
      // Driving away from a body that is already behind can only increase
      // separation. A car that just changed lane beside an obstacle's tail
      // must never be pinned by it (that froze the race until timeout).
      if(o.at<body.at&&at>body.at||deckLevel(body,at)!==deckLevel(o))return true;
      // The player's path is physical: a car stopped 0.1 m beside the lane must
      // not hold the player back while it waits for the player to pass.
      return Math.abs(actorX(s,body,body.lanePos??body.lane,at)-actorX(s,o))>(body.halfWidth??1.25)+(o.halfWidth??1.25)+(body.id==='player'?0:.15);
    });
    let safe=0;const steps=Math.max(1,Math.ceil(travel/3));
    for(let step=1;step<=steps;step++){const distance=travel*step/steps;if(clear(body.at+distance)){safe=distance;continue;}let lo=safe,hi=distance;for(let i=0;i<16;i++){const mid=(lo+hi)/2;if(clear(body.at+mid))lo=mid;else hi=mid;}return lo;}return travel;
  }
  function playerLaneClear(s,from,to){return laneStepClear(s,playerBody(s,from),from,to,from);}
  function playerLaneBlocker(s,from,to){return laneStepBlocker(s,playerBody(s,from),from,to,from);}
  function mergingAcross(s,body,o){
    if(o.type!=='traffic'||deckLevel(body,o.at)!==deckLevel(o)||Math.abs(o.target)>1||!o.changed||!(o.laneProgress<1&&(o.laneProgress>0||o.yieldForPlayer!=null)))return false;
    // Reserve the remaining sweep of a committed merge. A following rival
    // must leave its gap before the merging car reaches the lane centre.
    const x=actorX(s,body,body.lanePos??body.lane,o.at),from=actorX(s,o),to=actorX(s,o,o.target),width=(body.halfWidth??1.25)+(o.halfWidth??1.25)+.2;
    return x>=Math.min(from,to)-width&&x<=Math.max(from,to)+width;
  }
  function forwardSpace(s,body,physicalLane){
    let limit=Infinity,ceiling=Infinity,blocker=null;
    const manualImpact=body.id==='player'&&openRoadDriving(s);
    for(const o of actors(s,physicalLane))if(o!==body&&!(o.id==='player'&&body.id==='player')&&o.at>body.at+.001&&(manualImpact?physicallyAligned(s,body,o):body.id==='player'?physicallyAligned(s,body,o)||mergingAcross(s,body,o):sameRoadSpace(s,body,o)||mergingAcross(s,body,o))){
      const impact=manualImpact,rear=o.at-(impact?contactDistance(body,o):Math.max(VEHICLE_GAP,(body.halfLength??2.3)+(o.halfLength??2.3)+.8)),gap=Math.max(0,rear-body.at);
      if(rear<limit){limit=rear;blocker=o;}
      // Open-road contacts are driving decisions. Brake assistance belongs
      // to crossings and task cruise, rather than the whole road.
      if(!impact)ceiling=Math.min(ceiling,(o.speed||0)+Math.sqrt(2*18*gap));
    }
    return {limit,ceiling,blocker};
  }
  function carCondition(s){const damage=clamp(s?.damage||0,0,DAMAGE_LIMIT);return {damage,remaining:DAMAGE_LIMIT-damage,critical:damage===DAMAGE_LIMIT-1,broken:damage===DAMAGE_LIMIT};}
  function stopInputs(s){s.accelerationHeld=false;s.accelerating=false;s.nitroHeld=false;s.nitroActive=false;}
  function contactBump(s,source=null){
    if(!s||s.status!=='driving'||s.route||learningPaceProtected(s))return false;
    // A contact remains latched until the two bodies separate. Protection
    // also latches a new scrape, so it cannot become a delayed extra strike.
    if(source){if(s.damageContacts.includes(source))return false;s.damageContacts.push(source);}
    if(s.invulnerable>0)return false;
    s.collisions++;s.damage=Math.min(DAMAGE_LIMIT,s.damage+1);
    s.lastImpact={at:s.elapsed,damage:s.damage};
    if(source){source.hit=true;source.hitAt=s.elapsed;}
    s.time=Math.max(0,s.time-s.diff.penalty);s.slow=3;s.impactRecovery=IMPACT_RECOVERY;s.invulnerable=COLLISION_GRACE[s.difficulty];s.nitroActive=false;
    s.speedFactor=Math.min(s.speedFactor,.55);
    if(s.damage===DAMAGE_LIMIT){
      s.status='breakdown';s.failureReason='breakdown';s.finishedAt=null;s.breakdown={age:0,entrySpeed:s.speedFactor,duration:BREAKDOWN_DURATION};s.worldTimeScale=1;s.focusAmount=0;stopInputs(s);
      s.notice={type:'breakdown',text:'Car broken down · three hits'};
    }else s.notice={type:'collision',text:s.damage===2?'Critical · one hit left':'Car damaged · two hits left'};
    return true;
  }
  function tickBreakdown(s,dt,physicalLane){
    const b=s.breakdown;b.age=Math.min(b.duration,b.age+dt);s.elapsed+=dt;
    s.speedFactor=b.entrySpeed*Math.pow(1-b.age/b.duration,3);
    const before=s.distance,travel=safeForwardTravel(s,playerBody(s,physicalLane),s.arena.speed*s.speedFactor*dt,physicalLane);
    // Coasting to a stop never turns a third strike into a finish-line win.
    s.distance=Math.min(s.arena.length-.001,s.distance+travel);s.roadTravel+=s.distance-before;
    updateTraffic(s,dt,before,physicalLane,false,dt);updateRivals(s,dt,physicalLane,null,dt);
    if(b.age>=b.duration){s.speedFactor=0;s.status='failed';}
  }
  function qClearanceEnd(q){return q.at+16.2+1e-6;}
  function vehicleClearingCrosswalk(s,body){return s.tasks.find(q=>q.kind==='pedestrian'&&q.activatedAt!=null&&body.at+2.2>q.at-12&&body.at-2.2<q.at+14);}
  // Mandatory English time is neutral even when a player holds the throttle.
  // Correct exits also cover the brief acceleration back to open-road pace.
  function learningPaceProtected(s){return !!s&&(!!s.yielding||!!exitAssist(s)||s.status==='task'||focusCruise(s)||s.learningRecovery>0||s.status==='resolving'&&s.task?.answeredRight&&!s.route);}
  function updateRivals(s,worldDt,physicalLane,protectedTravel=null,realDt=worldDt){
    const traffic=s.obstacles.filter(o=>!o.dormant);
    for(const r of s.rivals){
      // A vehicle already on the stripes clears before visitors can enter.
      const clearing=vehicleClearingCrosswalk(s,r),dt=clearing?realDt:worldDt;
      if(r.finishedAt!=null){r.nitroActive=false;const space=forwardSpace(s,r,physicalLane);r.speed+=(s.arena.speed-r.speed)*(1-Math.exp(-dt*2));r.at+=safeForwardTravel(s,r,Math.min(Math.max(0,space.limit-r.at),Math.max(0,r.speed)*dt),physicalLane);continue;}
      const profile=r.profile,t=s.tasks[r.nextTask],preparingFork=!r.route&&t?.kind==='junction'&&r.at<t.at&&r.at>t.at-220,forkIndex=preparingFork?(r.decisions[r.nextTask]?t.correctIndex:(t.correctIndex+1)%3):null,forkLane=preparingFork?forkIndex-1:null,forkSide=preparingFork?(Math.sign(forkLane)||-Math.sign(t.correctIndex-1)||(r.id?1:-1)):0;
      if(r.route&&r.at>=r.route.end)r.route=null;
      const playerRoute=s.route||s.mergeAssist,passSide=r.route?(r.route.coaster?r.route.side:r.route.lane||((playerRoute?.taskId===r.route.taskId&&playerRoute.lane)?-Math.sign(playerRoute.lane):r.id?1:-1)):0;
      const passing=(r.passingOffset||0)+((r.route?passSide*3.2:0)-(r.passingOffset||0))*(1-Math.exp(-dt*10));const oldPassing=r.passingOffset||0;r.passingOffset=passing;if(!laneStepClear(s,r,r.lanePos,r.lanePos,physicalLane))r.passingOffset=oldPassing;
      if(t&&!r.reading&&r.at>=t.at-(t.kind==='junction'?110:70))r.reading={task:t,startedAt:s.elapsed};
      const late=r.at>s.arena.length*.8,pace=Math.min(REGULAR_MAX_SPEED,r.basePace+(late?profile.push:0));
      let desired=s.arena.speed*pace,stopAt=Infinity,routeLane=null;
      if(r.reading){
        const q=r.reading.task,occupied=q.kind==='pedestrian'&&r.at<=q.stopAt&&crosswalkOccupied(s,q);
        const crossWait=profile.crossWait??3,wait=q.kind==='pedestrian'?Math.max(crossWait,profile.think*1.5):r.thinkTime;
        // During the player's protected learning time the phase is neutral: the
        // rival's own reading costs nothing extra beyond the shared pace cap.
        if(s.elapsed-r.reading.startedAt<wait&&(q.kind!=='pedestrian'||r.at<=q.stopAt)||occupied){if(protectedTravel===null||occupied)desired=s.arena.speed*profile.readPace;stopAt=q.kind==='pedestrian'?q.stopAt:q.at-4;}
        else {
          let right=r.decisions[r.nextTask]??true,index=right?q.correctIndex:(q.correctIndex+1)%3;
          if(q.kind==='junction')routeLane=index-1;
          if(r.at>=q.at){
            // A late blocked turn takes the reachable branch. Two drivers
            // must not cross through each other after the fork has begun.
            if(q.kind==='junction'&&!laneStepClear(s,r,r.lanePos,index-1,physicalLane)){
              index=Math.abs(r.lanePos)>.2?Math.sign(r.lanePos)+1:1;right=index===q.correctIndex;
            }
            if(right){const count=q.kind==='pedestrian'?4:1;for(let j=0;j<count;j++){r.streak++;r.fuel=Math.min(100,r.fuel+(profile.fuelGain??10)+(r.streak%3===0?5:0));}}else r.streak=0;
            if(q.kind==='junction'){r.route=makeRoute(s,q,index,right);r.lane=r.route.lane;r.plannedLane=null;}
            r.nextTask++;r.reading=null;
          }
        }
      }
      const crossings=s.tasks.filter(q=>crosswalkOccupied(s,q)&&r.at<=q.stopAt);
      for(const q of crossings)stopAt=Math.min(stopAt,q.stopAt);
      const bodies=[...traffic,...s.rivals.filter(q=>q!==r)];
      const playerNear=Math.abs(r.at-s.distance)<32;
      const footprint=(o,l)=>Math.abs((o.lanePos??o.lane)-l)<.9||o.changed&&o.laneProgress<1&&Math.abs(o.target-l)<.9;
      // Skilled drivers weave: a slower car already passed needs less room
      // behind than one ahead. Relaxed keeps the cautious 16 m both ways.
      const room=o=>o.at<r.at&&(o.speed||0)<r.speed-2?profile.weave??16:16;
      const clear=l=>bodies.every(o=>Math.abs(o.at-r.at)>room(o)||!footprint(o,l))&&(!playerNear||s.distance-r.at>18||Math.abs(l-physicalLane)>.9&&Math.abs(l-s.lane)>.9);
      // Evaluate the road ahead and relative closing speeds, rather than waiting
      // until a slow car is immediately in front. Preserve a clear player lane.
      const forecastSpeed=Math.max(r.speed,s.arena.speed*(r.fuel>=NITRO_COST||r.nitro>0?profile.burst:pace));
      const horizon=Math.max(55,forecastSpeed*profile.lookAhead),score=l=>{
        let seconds=profile.lookAhead+2;
        for(const o of bodies)if(o.at>r.at&&o.at-r.at<horizon&&footprint(o,l))seconds=Math.min(seconds,(o.at-r.at-10)/Math.max(1,forecastSpeed-(o.speed||0)));
        if(s.distance>r.at&&s.distance-r.at<horizon&&Math.abs(l-physicalLane)<.9)seconds=Math.min(seconds,(s.distance-r.at-12)/Math.max(1,forecastSpeed-s.arena.speed*s.speedFactor));
        return seconds-Math.abs(l-r.lanePos)*.28;
      };
      if(preparingFork)routeLane=r.lane+Math.sign((forkSide>0?1:-1)-r.lane);
      // Rivals clear to a shoulder well before the player's task begins; the
      // crosswalk task starts 150 m out, so its rule needs the longer lead.
      const shoulder=!r.route&&s.tasks.map(taskZone).find(z=>s.distance>=z.start-(z.task.kind==='pedestrian'?130:60)&&s.distance<=z.end&&r.at>=z.start-70&&r.at<=z.end+25);
      if(shoulder){
        const naturalSide=Math.sign(r.lanePos*3.35+(r.passingOffset||0))||(r.id?1:-1);
        let target=(preparingFork&&shoulder.task.kind==='junction'?forkSide:naturalSide)*2.05;
        // Side-by-side rivals must stagger before swapping fork shoulders.
        // Forcing both across each other's bodies can lock an entire approach.
        const peer=preparingFork&&s.rivals.find(o=>o!==r&&Math.abs(o.at-r.at)<14&&o.lanePos>Math.min(r.lanePos,target)&&o.lanePos<Math.max(r.lanePos,target));
        if(peer){target=naturalSide*2.05;if(r.id>peer.id)stopAt=Math.min(stopAt,r.at);}
        // A car overtaking on one side must leave the player room to leave.
        // Use the clear shoulder instead of trying to sweep across their body.
        if(!laneStepClear(s,r,r.lanePos,target,physicalLane)&&laneStepClear(s,r,r.lanePos,-target,physicalLane))target=-target;
        if(r.lane!==target)r.laneChanges++;r.lane=target;r.plannedLane=r.lane;
      }
      // A shoulder is temporary. The old adjacent-lane filter could not
      // reach lane 1 from 2.05, leaving cars outside the next narrow section.
      if(!r.route&&!shoulder&&Math.abs(r.lane)>1){r.lane=clamp(r.lane,-1,1);r.plannedLane=r.lane;r.laneChanges++;}
      if(!r.route&&!shoulder){
        const pattern=s.patterns.find(p=>p.at>r.at&&p.at-r.at<Math.max(160,horizon)&&s.obstacles.some(o=>o.patternId===p.id&&o.type!=='traffic'));
        const mergingPeer=pattern&&Math.abs(r.lanePos-pattern.escapeLane)>.3&&s.rivals.find(o=>o!==r&&Math.abs(o.at-r.at)<14&&(Math.abs(o.lanePos-pattern.escapeLane)<.3||(o.lane===pattern.escapeLane||o.plannedLane===pattern.escapeLane)&&o.id<r.id));
        // A rival already in the escape lane keeps it and follows the player
        // through; courtesy must not push it into the blocked lanes beside it.
        const holdEscape=pattern&&r.lane===pattern.escapeLane&&Math.abs(r.lanePos-pattern.escapeLane)<.3;
        const escapeLane=pattern&&(holdEscape||clear(pattern.escapeLane)&&laneStepClear(s,r,r.lanePos,pattern.escapeLane,physicalLane))?pattern.escapeLane:null;
        // Reserve a single-file opening before two cars squeeze into it.
        // One driver eases off and holds their side until the first is clear.
        if(mergingPeer){desired=Math.min(desired,s.arena.speed*.55);r.lane=[-1,0,1].filter(l=>l!==pattern.escapeLane).sort((a,b)=>Math.abs(a-r.lanePos)-Math.abs(b-r.lanePos))[0];r.plannedLane=null;}
        const options=[-1,0,1].filter(l=>Math.abs(l-r.lane)<=1&&clear(l)).sort((a,b)=>score(b)-score(a));let best=mergingPeer?r.lane:escapeLane??(routeLane!=null&&Math.abs(routeLane-r.lane)<=1&&clear(routeLane)?routeLane:options[0]);
        // A weaving driver plans across the centre when the only open lane
        // is two away, instead of closing up behind a two-car row.
        const through=profile.weave!=null&&!mergingPeer&&escapeLane==null&&routeLane==null&&Math.abs(r.lane)===1&&clear(0)&&clear(-r.lane)&&score(-r.lane)>Math.max(score(r.lane),score(0))+.9;if(through)best=0;
        if(best!=null&&best!==r.lane&&(through||escapeLane!=null||routeLane!=null||!clear(r.lane)||score(best)>score(r.lane)+.45)&&s.elapsed>=r.nextLaneChangeAt&&Math.abs(r.lane-r.lanePos)<.1){
          if(r.plannedLane!==best){r.plannedLane=best;r.signalAt=s.elapsed;}
          if(s.elapsed-r.signalAt>=(s.difficulty==='challenge'?.25:.4)&&clear(best)){r.lane=best;r.plannedLane=null;r.nextLaneChangeAt=s.elapsed+(s.difficulty==='challenge'?.45:1.1);r.laneChanges++;}
        }else if(r.plannedLane!=null&&(best===r.lane||best==null||!clear(r.plannedLane)))r.plannedLane=null;
      }
      // Task lanes must clear even if a nearby vehicle freezes world travel.
      const laneDt=shoulder&&(shoulder.task.kind==='pedestrian'||laneChoice(shoulder.task))?realDt:dt;
      const nextLane=r.lanePos+clamp((r.lane-r.lanePos)*(1-Math.exp(-laneDt*(shoulder?2.5:s.difficulty==='challenge'?8:4.5))),-1.8*laneDt,1.8*laneDt);if(laneStepClear(s,r,r.lanePos,nextLane,physicalLane))r.lanePos=nextLane;
      if(shoulder&&(Math.abs(r.lanePos)<1.85||preparingFork&&Math.sign(r.lanePos)!==forkSide)&&r.at<shoulder.start)stopAt=Math.min(stopAt,shoulder.start-12);
      let speedCeiling=Math.sqrt(2*22*Math.max(0,stopAt-r.at));
      const space=forwardSpace(s,r,physicalLane);stopAt=Math.min(stopAt,space.limit);speedCeiling=Math.min(speedCeiling,space.ceiling);
      const reserved=s.patterns.find(p=>s.obstacles.some(o=>o.patternId===p.id&&o.type!=='traffic')&&p.at>s.distance&&p.at-s.distance<s.arena.speed*Math.max(1.9,s.nitroActive?nitroSpeed(s.nitroLevel||1):s.speedFactor)*2.5+30);
      // Keep the approach gap readable before contact. After an impact the
      // courtesy window ends and rivals use their own clear racing lanes.
      // Courtesy applies to rivals behind or alongside the player, which could
      // otherwise cut into the gap the player is reading. Rivals already ahead
      // keep racing, and courtesy ends at the row so no slow car is parked in
      // the player's only escape lane.
      const yieldHazard=reserved&&s.impactRecovery<=0&&r.at-s.distance>-14&&r.at-s.distance<2&&r.at<reserved.at+2;
      if(yieldHazard)desired=Math.min(desired,s.arena.speed*Math.max(.3,s.speedFactor)*.35);
      const gap=Math.max(0,stopAt-r.at),clearRun=gap>Math.max(45,r.speed*1.4),catching=s.distance-r.at>-32;
      // Once the player is boosting after solving a task, rivals may answer
      // with their own fuel. The neutral-phase distance cap still applies.
      const canBoost=(protectedTravel===null||s.nitroActive)&&!yieldHazard&&!r.reading&&!crossings.length&&clearRun&&Math.abs(r.lane-r.lanePos)<.15;
      const strategic=catching||late||r.id===1&&t&&t.at-r.at>150;
      if(r.nitro<=0)r.nitroLevel=0;const stackLimit=s.difficulty==='challenge'||s.nitroActive&&s.nitroLevel>=2?2:1,stackNow=r.nitro>0&&r.nitroLevel<stackLimit&&s.elapsed-r.lastNitroAt>.55&&catching&&!r.route;if(canBoost&&strategic&&r.fuel>=NITRO_COST&&(r.nitro<=0||stackNow))addNitro(r,s.elapsed);
      r.nitroActive=r.nitro>0&&canBoost;
      if(r.nitroActive){desired=s.arena.speed*Math.min(MAX_SPEED,profile.burst+Math.max(0,(r.nitroLevel||1)-1)*.4);r.nitro=Math.max(0,r.nitro-dt);}
      desired=Math.min(desired,speedCeiling);
      const oldSpeed=r.speed;r.speed=Math.max(0,oldSpeed+(desired-oldSpeed)*(1-Math.exp(-dt*(desired<oldSpeed?8:profile.throttle))));
      const ratio=routeRatio(r.route,r.at);
      let travel=Math.min(gap,(oldSpeed+r.speed)*.5*dt/ratio);
      if(protectedTravel!==null){
        // Reading is a shared neutral phase: moving opponents cannot earn a
        // bigger lead while the player waits at an answer line. Never move a
        // car backwards or add catch-up distance; ordinary blocking still wins.
        // A car already on a crossing must first clear the pedestrians' path.
        const clearance=clearing;
        let allowance=clearance?Math.max(protectedTravel,qClearanceEnd(clearance)-r.at):protectedTravel;
        // A rival parked just ahead of a protected player must open the
        // following gap. Capping it at the player's (zero) travel while the
        // player waits behind it would freeze both cars until the clock ends.
        const lead=r.at-s.distance;
        if(lead>0&&lead<VEHICLE_GAP+3&&sameRoadSpace(s,playerBody(s,physicalLane),r))allowance=Math.max(allowance,s.distance+VEHICLE_GAP+3-r.at);
        travel=Math.min(travel,Math.max(0,allowance));
        if(dt>0)r.speed=Math.min(r.speed,travel*ratio/dt);
      }
      travel=safeForwardTravel(s,r,travel,physicalLane);if(dt>0)r.speed=Math.min(r.speed,travel*ratio/dt);r.at=Math.min(s.arena.length,r.at+travel);if(gap<.001)r.speed=0;
      r.braking=r.speed<oldSpeed-.05||r.speed<.5;
      if(r.at>=s.arena.length){r.finishedAt=s.elapsed;r.nitroActive=false;}
    }
  }
  function markLaneChoice(s){if(s.status==='task'&&laneChoice(s.task))s.task.focusLane=s.lane;}
  function move(s,delta){if(s.status==='task'&&s.task.kind==='pedestrian')return delta===0?true:sortPerson(s,delta<0?0:1);if(steeringLocked(s)||exitAssist(s)||s.route)return false;if(['driving','task','resolving'].includes(s.status)){s.lane=clamp(s.lane+delta,-1,1);s.steered=true;markLaneChoice(s);return true;}return false;}
  function choose(s,index){if(steeringLocked(s)||exitAssist(s)||s.route)return false;if(['driving','task','resolving'].includes(s.status)&&Number.isInteger(index)&&index>=0&&index<3){s.lane=index-1;s.steered=true;markLaneChoice(s);return true;}return false;}
  function setAccelerating(s,active,useLoadedNitro=true){if(!s)return false;s.accelerationHeld=!!active&&['driving','task','resolving'].includes(s.status);s.accelerationUsesNitro=!!useLoadedNitro;s.accelerating=s.accelerationHeld&&!focusCruise(s);if(!s.accelerating&&!s.nitroHeld)s.nitroActive=false;return s.accelerating;}
  function obstacleLane(s,o){return o.lanePos??o.lane;}
  function missed(s,t,detail){t.attempts++;s.streak=0;s.time=Math.max(0,s.time-1.5);const item=detail||{id:t.id,kind:t.kind,type:t.type,prompt:t.kind==='repair'?t.blocks.join(' '):t.prompt,answer:t.answer,tr:t.tr,blocks:t.blocks?.slice()};item.learningKey=detail?'word:'+item.prompt.toLowerCase():learningKey(t);if(!s.review.some(x=>x.id===item.id)){s.review.push(item);if(!t.reviewOf&&!s.reviewLap)s.pendingReview.push(item);}}
  // Bridge Builder: blocks are placed one at a time. The next block in
  // sentence order drops into the next gap slot (t.chosen grows); any other
  // block bounces back out (t.lastWrong for the scene), costing the usual
  // 1.5 s and first-try credit. Returns 'placed', 'solved', 'wrong' or false.
  function placeRepairBlock(s,id){
    const t=s.task;
    if(s.status!=='task'||t?.kind!=='repair'||t.solved||!Number.isInteger(id)||id<0||id>2||t.chosen.includes(id))return false;
    if(id!==t.chosen.length){missed(s,t);t.lastWrong={block:id,slot:t.chosen.length,at:s.elapsed,count:(t.lastWrong?.count||0)+1};s.notice={type:'wrong',kind:'repair',text:'Not that block yet · −1.5s'};return 'wrong';}
    t.chosen=[...t.chosen,id];t.placedAt=[...(t.placedAt||[]),s.elapsed];
    if(t.chosen.length<3)return 'placed';
    t.connection=[0,1,2];t.solved=true;finishTask(s,true,'SENTENCE CONNECTED · BRIDGE BUILT');return 'solved';
  }
  function connectRepair(s,order){
    const t=s.task;
    if(s.status!=='task'||t?.kind!=='repair'||t.solved||!Array.isArray(order)||order.length!==3||new Set(order).size!==3||order.some(x=>!Number.isInteger(x)||x<0||x>2))return false;
    if(!order.every((x,j)=>x===j)){missed(s,t);s.notice={type:'wrong',kind:'repair',text:'Try another connection order · −1.5s'};return false;}
    t.connection=order.slice();t.chosen=[0,1,2];t.solved=true;finishTask(s,true,'SENTENCE CONNECTED · BRIDGE BUILT');return true;
  }
  function finishTask(s,right,text){
    const t=s.task;
    if(t.kind==='repair'&&right||t.kind==='pedestrian'){const auto=beginFocusCruise(s);if(t.kind==='repair'||!crosswalkOccupied(s,t))returnFocusCruise(s,auto);}
    if(laneChoice(t)&&s.focusAuto)returnFocusCruise(s,s.focusAuto);
    s.learningRecovery=right?1.2:0;t.answeredRight=right;t.completed=true;t.completedAt=s.elapsed;t.completedDistance=s.distance;t.rowIndex=1;t.success=right&&t.attempts===0;
    if(t.kind!=='pedestrian')recordAnswer(s,learningKey(t),t.success,t.answer);
    if(right&&t.reviewOf)for(const item of s.review)if(item.id===t.reviewOf||item.learningKey===learningKey(t))item.recovered=true;
    if(t.success){s.correct++;if(t.kind==='junction')s.time+=3;if(t.kind==='light')s.boost=3.5;}
    if(!right){s.slow=2.5;s.detour=2.5;}
    if(t.kind==='pedestrian'){s.exitTask=t.id;s.lane=0;}
    if(t.kind==='junction'){const index=t.chosenIndex??t.correctIndex,takeShort=right;s.route=makeRoute(s,t,index,takeShort);s.routeHistory.push(s.route);text=takeShort?rideTitle(s.route)+' · −18m · +3s':'DETOUR · +32m · YOU CAN CATCH UP';s.lane=index-1;}
    s.taskIndex++;s.status='resolving';s.resolve=2;
    s.notice={type:right?'correct':'wrong',kind:t.kind,text:text||(right?(t.kind==='light'?'GREEN LIGHT · GO!':t.kind==='pedestrian'?'CROSSWALK CLEAR!':'FAST ROUTE · +3s'):'CORRECT ANSWER: '+t.answer)};
    scheduleReview(s);
  }
  function sortPerson(s,side){
    const t=s.task;if(s.status!=='task'||t?.kind!=='pedestrian'||!pedestrianReady(s,t)||t.pedWait>0||![0,1].includes(side))return false;
    const p=t.people[t.personIndex];if(!p||p.sent)return false;
    p.sent=true;p.sentAt=s.elapsed;p.selectedSide=side;p.correct=side===p.side;t.pedWait=t.personIndex===t.people.length-1?PEDESTRIAN_WALK_TIME:.85;
    recordAnswer(s,'word:'+p.word.toLowerCase(),p.correct,p.word);
    if(!p.correct)missed(s,t,{id:t.id+':'+p.id,kind:'pedestrian',prompt:p.word,answer:t.labels[p.side],tr:p.tr});
    s.notice={type:p.correct?'sorted':'wrong',text:p.correct?'TO THE '+(p.side===0?'LEFT':'RIGHT')+' SIDEWALK':p.word+' → '+t.labels[p.side]+' · −1.5s'};return true;
  }
  function passRow(s,physicalLane){
    const t=s.task,row=currentRow(s);
    if(t.kind==='pedestrian'){
      for(const p of t.people)if(!p.sent){missed(s,t,{id:t.id+':'+p.id,kind:'pedestrian',prompt:p.word,answer:t.labels[p.side],tr:p.tr});recordAnswer(s,'word:'+p.word.toLowerCase(),false,p.word);p.sent=true;p.sentAt=s.elapsed;p.selectedSide=p.side;p.correct=false;}
      finishTask(s,false,'VISITORS LEAVING · REVIEW AT THE FINISH');return;
    }
    const index=t.kind==='repair'?null:clamp(Math.round(physicalLane)+1,0,2),right=t.kind==='repair'?t.solved:index===row.correctIndex;
    t.chosenIndex=index;
    s.lastPass={taskId:t.id,rowIndex:0,index,correctIndex:row.correctIndex,right,options:row.options,at:row.at,life:1.5};
    if(!right)missed(s,t);if(t.kind==='repair')t.chosen=[0,1,2];finishTask(s,right);
  }
  function crosswalkOccupied(s,t){return t.kind==='pedestrian'&&t.activatedAt!=null&&t.people.some(p=>!p.sent||s.elapsed-p.sentAt<PEDESTRIAN_WALK_TIME-1e-8);}
  function trafficControlZones(s){return s.tasks.flatMap(t=>t.kind==='pedestrian'?[t]:t.kind==='junction'&&(t.enteredAt!=null||t.completed)?[{id:t.id+'-route-exit',kind:'merge',at:makeRoute(s,t,0,true).end,activatedAt:t.enteredAt??t.completedAt}]:[]);}
  function exitAssist(s){if(s.mergeAssist&&s.distance<s.mergeAssist.exitEndAt)return s.mergeAssist;const t=s.tasks.find(t=>t.id===s.exitTask);return t&&s.distance<t.exitEndAt?t:null;}
  function controlledTraffic(s,o){const t=trafficControlZones(s).find(t=>t.id===o.crosswalkRoute);return !!t&&t.activatedAt!=null&&s.distance<t.at+70;}
  function pedestrianReady(s,t=s.task){return t?.kind==='pedestrian'&&t.peopleEntryAt!=null&&s.elapsed-t.peopleEntryAt>=PEDESTRIAN_ENTRY_TIME-1e-8;}
  function crosswalkTimeLeft(s,t=s.task){return t?.kind==='pedestrian'?clamp(t.sortDuration-(s.elapsed-(t.sortStartedAt??s.elapsed)),0,t.sortDuration):0;}
  // Two civilians must not merge into each other in the same instant: the
  // car behind (or the higher id when level) waits for the other's sweep.
  function yieldsToSweep(s,o,lane){
    return s.obstacles.some(q=>q!==o&&q.type==='traffic'&&!q.dormant&&Math.abs(q.at-o.at)<6&&q.changed&&q.laneProgress<1&&(q.at>o.at||q.at===o.at&&q.id<o.id)&&lane>Math.min(q.lanePos,q.target)-.8&&lane<Math.max(q.lanePos,q.target)+.8);
  }
  function wakeClear(s,o){return ![...s.rivals,...s.obstacles.filter(q=>q!==o&&!q.dormant)].some(q=>Math.abs(q.at-o.at)<(q.halfLength??2.3)+2.3+3&&Math.abs(actorX(s,q)-actorX(s,o))<(q.halfWidth??1.25)+1.25+.4);}
  // Pick the task shoulder whose side is free of nearby civilians.
  function clearShoulder(s,o){
    const near=s.obstacles.filter(q=>q!==o&&q.type==='traffic'&&!q.dormant&&Math.abs(q.at-o.at)<10),right=near.some(q=>q.lanePos>.4),left=near.some(q=>q.lanePos<-.4);
    return right&&!left?-1:left&&!right?1:o.id%2?-1:1;
  }
  function updateTraffic(s,worldDt,prev,physicalLane,focus,realDt=worldDt){
    const crossings=s.tasks.filter(t=>crosswalkOccupied(s,t));
    for(const t of s.tasks)if(t.kind==='pedestrian'&&t.activatedAt!=null&&!crosswalkOccupied(s,t)&&t.clearedAt==null)t.clearedAt=s.elapsed;
    const cars=s.obstacles.filter(o=>o.type==='traffic').sort((a,b)=>b.at-a.at);
    for(const o of cars){
      // A group waits, parked out of sight in the fog, until the player is
      // about 300 m away, so the student meets it instead of chasing it.
      // It wakes only on a clear spot, so it never appears inside another car.
      if(o.dormant){if(s.distance>=o.wakeAt&&wakeClear(s,o))o.dormant=false;else{o.speed=0;o.waiting=false;o.braking=false;continue;}}
      const dt=vehicleClearingCrosswalk(s,o)?realDt:worldDt;
      const oldSpeed=o.speed,zone=taskRoadZone(s,o.at);
      if(o.route&&o.at>=o.route.end)o.route=null;
      if(zone&&o.clearTask!==zone.id){
        o.roadTarget??=Math.abs(o.lanePos)<=1?o.lanePos:Math.sign(o.lanePos);o.clearTask=zone.id;o.crosswalkRoute=zone.id;
        o.fromLane=o.lanePos;o.target=(Math.abs(o.lanePos)>.4?Math.sign(o.lanePos):o.shoulderSide||clearShoulder(s,o))*2.9;o.changed=true;o.laneProgress=0;o.routeChanging=true;o.signalAt=s.elapsed;
      }else if(!zone&&o.clearTask){
        // Rejoin on the near side; the remembered lane is used only if it is on
        // that side, then forgotten so a later zone cannot reuse a stale one.
        o.clearTask=null;o.crosswalkRoute=null;o.fromLane=o.lanePos;const side=Math.sign(o.lanePos)||1;o.target=o.roadTarget!=null&&Math.sign(o.roadTarget)!==-side?o.roadTarget:side;o.roadTarget=null;o.changed=true;o.laneProgress=0;o.routeChanging=true;o.signalAt=s.elapsed;
      }
      // Civilian queues pass through the central fork after the racers clear.
      // Rejoin before the fork narrows; shoulders are not separate roads.
      if(zone?.task?.kind==='junction'&&o.at>=zone.task.at-90&&o.forkTask!==zone.id){
        const q=zone.task,branch=q.coaster&&q.correctIndex===1?1-q.coaster.side:1;
        o.forkTask=zone.id;o.route={...makeRoute(s,q,branch,q.correctIndex===branch),ratio:1};
        o.fromLane=o.lanePos;o.target=branch-1;o.changed=true;o.laneProgress=0;o.routeChanging=true;o.signalAt=s.elapsed;
      }
      // A centre car whose chosen shoulder is now occupied beside it swaps
      // sides rather than parking in the lane the player must use.
      if(zone&&o.clearTask===zone.id&&Math.abs(o.target)>2&&Math.abs(o.lanePos)<.5&&!laneStepClear(s,o,o.lanePos,o.lanePos+Math.sign(o.target)*.3,physicalLane)&&laneStepClear(s,o,o.lanePos,o.lanePos-Math.sign(o.target)*.3,physicalLane)){o.fromLane=o.lanePos;o.target=-o.target;o.laneProgress=0;o.signalAt=s.elapsed;}
      const crossing=crossings.find(t=>o.at<=t.stopAt+1e-8),space=forwardSpace(s,o,physicalLane);
      const fork=s.tasks.find(t=>t.kind==='junction'&&o.at<=t.at-135+1e-7&&o.at>t.at-240&&(s.distance<t.at+150||s.rivals.some(r=>r.at<t.at+126)));
      // Civilians wait well before a cone sequence while racers pass. Parking
      // in its only opening would combine three individually safe lanes into
      // an unavoidable wall once the player's braking assist is removed.
      // Only cars that can still stop 50 m out wait. A car already closer is
      // committed and drives through the gap instead of parking in it.
      const raceOpening=!zone&&s.patterns.find(p=>p.entry!==false&&p.at-o.at>=50-1e-6&&p.at-o.at<120&&s.distance<p.at+60);
      const openingStop=raceOpening?Math.max(o.at,raceOpening.at-50):Infinity;
      const creep=o.yieldForPlayer!=null&&space.blocker?.cruiseSpeed===0?1:0;
      let limit=Math.min(fork?fork.at-135:Infinity,crossing?crossing.stopAt:Infinity,space.limit+creep,openingStop,zone&&Math.abs(o.lanePos)<2.7&&o.at<zone.start?zone.start-12:Infinity),gap=Math.max(0,limit-o.at);
      const desired=Math.min(o.cruiseSpeed,space.ceiling+creep*.8,Math.sqrt(2*8*Math.max(0,Math.min(crossing?crossing.stopAt:Infinity,openingStop)-o.at)));
      o.speed=Math.max(0,oldSpeed+clamp(desired-oldSpeed,-8*dt,3*dt));const travel=safeForwardTravel(s,o,Math.min(gap,(oldSpeed+o.speed)*.5*dt),physicalLane);o.at+=travel;if(dt>0)o.speed=Math.min(o.speed,travel/dt);if(gap<=travel+1e-8&&Number.isFinite(limit))o.speed=0;
      o.waiting=o.speed<.05&&Number.isFinite(limit);if(o.waiting&&crossing)o.waitedCrosswalk=crossing.id;o.braking=o.speed<o.cruiseSpeed-.15;
      if(o.moving&&!o.changed&&o.at-s.distance<120&&gap>20){o.changed=true;o.fromLane=o.lanePos;o.signalAt=s.elapsed;}
      // Clear a stopped side-by-side queue before it can trap the player.
      const queuePattern=!zone&&o.speed<1&&s.followingTraffic&&s.speedFactor<.2&&Math.abs(o.at-s.distance)<9?s.patterns.find(p=>p.at>o.at&&p.at-o.at<30&&s.obstacles.some(b=>b.patternId===p.id&&b.cruiseSpeed===0)):null;
      if(queuePattern&&!o.yieldReturn&&o.target!==queuePattern.escapeLane&&Math.abs(queuePattern.escapeLane-o.lanePos)<1.1&&Math.abs(queuePattern.escapeLane-physicalLane)>.8&&laneStepClear(s,o,o.lanePos,queuePattern.escapeLane,physicalLane)){o.yieldOriginLane=o.lanePos;o.fromLane=o.lanePos;o.target=queuePattern.escapeLane;o.changed=true;o.laneProgress=0;o.routeChanging=true;o.signalAt=s.elapsed;o.yieldForPlayer=queuePattern.id;}
      // If the player has moved alongside into the escape lane, yield back
      // to the original lane rather than complete a merge across their nose.
      if(o.yieldForPlayer!=null&&!o.yieldReturn&&Math.abs(o.at-s.distance)<6&&Math.abs(o.target-physicalLane)<.85&&laneStepClear(s,o,o.lanePos,o.yieldOriginLane,physicalLane)){o.fromLane=o.lanePos;o.target=o.yieldOriginLane;o.laneProgress=0;o.signalAt=s.elapsed-.65;o.yieldReturn=true;}
      if(o.yieldForPlayer!=null&&(!s.patterns.some(p=>p.id===o.yieldForPlayer&&s.distance<p.at+20))){o.yieldForPlayer=null;o.yieldReturn=false;}
      // Civilians read the next gap too. Excluding it could commit a car to
      // a newly blocked lane and lock a queue across all three lanes.
      const nextPattern=!zone&&s.patterns.find(p=>p.at>o.at&&p.at-o.at<110&&s.obstacles.some(b=>b.patternId===p.id&&b.type!=='traffic'));
      const nextGap=nextPattern?.escapeLane;
      // Gap moves start from the road itself; a car on a task shoulder first
      // rejoins its near lane instead of sweeping across the whole road.
      if(nextPattern&&o.target!==nextGap&&Math.abs(o.lanePos)<=1.05&&laneStepClear(s,o,o.lanePos,nextGap,physicalLane)){
        o.fromLane=o.lanePos;o.target=nextGap;o.changed=true;o.laneProgress=0;o.routeChanging=true;o.signalAt=s.elapsed;
      }else if(!nextPattern&&!zone&&!o.routeChanging&&!o.moving&&gap<55&&gap>16){
        const choices=[-1,0,1].filter(l=>Math.abs(l-o.lanePos)<1.1&&Math.abs(l-o.lanePos)>.3&&laneStepClear(s,o,o.lanePos,l,physicalLane));
        if(choices.length){o.fromLane=o.lanePos;o.target=choices[0];o.changed=true;o.laneProgress=0;o.routeChanging=true;o.signalAt=s.elapsed;}
      }
      const relative=Math.max(1,s.arena.speed*Math.max(1.9,s.nitroActive?nitroSpeed(s.nitroLevel||1):s.speedFactor)-o.speed),ahead=o.at-s.distance,signaled=s.elapsed-(o.signalAt??s.elapsed)>=.65;
      const gapMove=!!nextPattern&&o.target===nextGap;
      const room=zone||gapMove||o.yieldForPlayer!=null||o.laneProgress>0||ahead<-12||ahead/relative>=3;
      if(o.changed&&o.laneProgress>=1&&!zone){o.routeChanging=false;o.changed=false;o.moving=false;o.lane=o.target;}
      if(o.changed&&o.laneProgress<1&&signaled&&room&&(zone||gapMove||o.speed>1||o.laneProgress>0||o.yieldForPlayer!=null)&&(zone||o.laneProgress>0||laneStepClear(s,o,o.fromLane,o.target,physicalLane))){
        const laneDt=zone&&(zone.task.kind==='pedestrian'||laneChoice(zone.task))?realDt:dt;
        const progress=Math.min(1,o.laneProgress+laneDt/2.2),a=progress*progress*(3-2*progress),lane=o.fromLane+(o.target-o.fromLane)*a;
        if(laneStepClear(s,o,o.lanePos,lane,physicalLane)&&!yieldsToSweep(s,o,lane)){o.laneProgress=progress;o.lanePos=lane;}
      }
    }
    for(const o of s.obstacles)if(!o.passed&&o.at<=s.distance)o.passed=true;
  }
  function tick(s,dt,physicalLane=s.lane){
    dt=clamp(dt,0,.1);
    if(['paused','finished','failed'].includes(s.status))return;
    if(s.status==='breakdown'){tickBreakdown(s,dt,physicalLane);return;}
    if(s.status==='countdown'){s.countdown-=dt;if(s.countdown<=0)s.status='driving';return;}
    s.damageContacts=s.damageContacts.filter(o=>Math.abs(o.at-s.distance)<18);
    if(s.route&&s.distance>=s.route.end){s.route.endedAt=s.elapsed;s.mergeAssist=s.route.coaster?null:s.route;s.route=null;}
    for(const t of s.tasks)if(t.kind==='pedestrian'){
      if(t.activatedAt==null&&s.distance>=t.at-150)t.activatedAt=s.elapsed;
      // Traffic already on the stripes leaves before visitors step off the curb.
      if(t.activatedAt!=null&&t.peopleEntryAt==null&&![...s.obstacles.filter(o=>o.type==='traffic'&&!o.dormant),...s.rivals].some(o=>o.at+2.2>t.at-12&&o.at-2.2<t.at+14))t.peopleEntryAt=s.elapsed;
    }
    const pending=s.tasks[s.taskIndex];
    if(s.status==='driving'&&!s.route&&pending&&s.distance>=pending.at-(pending.kind==='pedestrian'?150:laneChoice(pending)?CHOICE_FOCUS_DISTANCE:70)){s.task=pending;s.status='task';pending.enteredAt=s.elapsed;if(pending.kind==='pedestrian'){pending.people[0].entryAt=s.elapsed;s.lane=0;}}
    if(s.status==='task'&&s.task.kind==='pedestrian'&&s.task.sortStartedAt==null&&s.task.peopleEntryAt!=null){const t=s.task;t.sortStartedAt=Math.max(t.enteredAt??s.elapsed,t.peopleEntryAt+PEDESTRIAN_ENTRY_TIME);t.people[0].entryAt=t.sortStartedAt;}
    if(s.status==='task'&&s.task.kind==='pedestrian'&&s.task.pedWait>0){const t=s.task;t.pedWait=Math.max(0,t.pedWait-dt);if(t.pedWait===0){t.personIndex++;if(t.personIndex>=t.people.length)finishTask(s,true);else t.people[t.personIndex].entryAt=s.elapsed;}}
    if(s.status==='task'&&s.task.kind==='pedestrian'&&s.task.people.some(p=>!p.sent)&&crosswalkTimeLeft(s)<=0)passRow(s,physicalLane);
    const row=currentRow(s),focus=s.status==='task',cruising=focusCruise(s);
    const auto=cruising?beginFocusCruise(s):null;
    if(auto){
      if(auto.kind==='pedestrian'&&s.task.completed&&auto.returning==null&&!crosswalkOccupied(s,s.task))returnFocusCruise(s,auto);
      s.accelerating=false;s.nitroHeld=false;s.nitroActive=false;if(!laneChoice(s.task))s.lane=auto.lane;
      // A deliberate sign tap or lane change can release the effect once the
      // car is aligned. This never grades the answer before its road line.
      if(laneChoice(s.task)&&auto.returning==null){auto.choiceSettle=s.task.focusLane===s.lane&&Math.abs(physicalLane-s.lane)<.15?(auto.choiceSettle||0)+dt:0;if((auto.age>=FOCUS_ENTRY||s.accelerationHeld)&&auto.choiceSettle>=.18)returnFocusCruise(s,auto);}
      if(auto.returning==null){auto.age+=dt;const p=smoothRoad(auto.age/FOCUS_ENTRY);s.worldTimeScale=1+(auto.scale-1)*p;s.focusAmount=p;s.speedFactor=auto.entrySpeed;}
      else{
        // Advance the same continuous fade faster only while a physical
        // accelerator stays held. Releasing it restores the gentle return.
        auto.returning+=dt*(s.accelerationHeld?FOCUS_RETURN/FOCUS_FAST_RETURN:1);
        const p=smoothRoad(auto.returning/FOCUS_RETURN);s.worldTimeScale=auto.returnScale+(1-auto.returnScale)*p;s.focusAmount=auto.returnFocus*(1-p);s.speedFactor=auto.entrySpeed+(Math.min(auto.entrySpeed,s.slow>0?.55:REGULAR_MAX_SPEED)-auto.entrySpeed)*p;
      }
    }else{s.worldTimeScale=1;s.focusAmount=0;}
    const approach=focus?clamp((row.at-s.distance-28)/42,0,1):1;
    const normalTarget=focus&&!laneChoice(s.task)?(s.task.solved?.55:s.diff.focus+(.6-s.diff.focus)*approach):s.slow>0?.55:s.boost>0?1.32:1;
    guideRouteLane(s,physicalLane);
    const crossing=s.tasks.find(t=>crosswalkOccupied(s,t)&&t.stopAt-s.distance<70&&s.distance<t.endAt+4);
    const assisted=exitAssist(s),queue=crossing||assisted;
    if(assisted)s.lane=0;
    s.yielding=crossing?.id||null;s.crosswalkQueue=queue?.id||null;s.followingTraffic=false;
    const protectedPhase=learningPaceProtected(s);
    let stopAt=Math.min(crossing?crossing.stopAt:Infinity,auto?.kind==='repair'&&auto.returning==null?s.task.at-8:Infinity),speedCeiling=Math.sqrt(2*18*Math.max(0,stopAt-s.distance));
    const body=playerBody(s,physicalLane),space=forwardSpace(s,body,physicalLane),manualDriving=openRoadDriving(s);
    if(!manualDriving){if(space.limit<stopAt){stopAt=space.limit;s.followingTraffic=stopAt-s.distance<45;}speedCeiling=Math.min(speedCeiling,space.ceiling);}
    if(s.nitro<=0)s.nitroLevel=0;
    if(focus&&!auto&&!laneChoice(s.task)&&s.speedFactor>REGULAR_MAX_SPEED)s.speedFactor=REGULAR_MAX_SPEED;
    // Only an intentional hold burns the stored charge. Stopped queues and
    // mandatory English time conserve it, even while a control stays held.
    const pinned=manualDriving&&space.limit-s.distance<.05&&s.speedFactor<.05;
    const nitroActive=!auto&&!pinned&&s.nitro>0&&(s.accelerating&&s.accelerationUsesNitro!==false||s.nitroHeld)&&!focus&&!crossing&&!assisted&&s.slow<=0&&speedCeiling>s.arena.speed*REGULAR_MAX_SPEED;
    s.nitroActive=nitroActive;
    const target=Math.min(nitroActive?nitroSpeed(s.nitroLevel||1):s.accelerating?(s.slow>0?.85:REGULAR_MAX_SPEED):normalTarget,speedCeiling/s.arena.speed);
    if(!auto)s.speedFactor+=(target-s.speedFactor)*(1-Math.exp(-dt*(nitroActive?(target>s.speedFactor?14:10):5)));
    s.clockFactor=focus||auto||s.yielding||assisted?s.diff.clock:1;s.time-=dt*s.clockFactor;s.elapsed+=dt;
    if(nitroActive)s.nitro=Math.max(0,s.nitro-dt);
    if(!focus&&!crossing&&!assisted)s.learningRecovery=Math.max(0,(s.learningRecovery||0)-dt);
    s.invulnerable=Math.max(0,s.invulnerable-dt);s.slow=Math.max(0,s.slow-dt);s.boost=Math.max(0,s.boost-dt);s.detour=Math.max(0,s.detour-dt);if(!protectedPhase)s.impactRecovery=Math.max(0,s.impactRecovery-dt);
    if(s.lastPass)s.lastPass.life=Math.max(0,s.lastPass.life-dt);
    if(s.time<=0){s.time=0;s.status='failed';s.failureReason='time';stopInputs(s);return;}
    const prev=s.distance,ratio=routeRatio(s.route,s.distance),nominal=s.arena.speed*s.speedFactor,worldDt=dt*s.worldTimeScale;
    // Resolve other vehicles first during manual driving. Their real travel
    // supplies the moving bumper position, without predictive jumps or early
    // player braking. Protected tasks keep their existing shared pace order.
    if(manualDriving){updateTraffic(s,worldDt,prev,physicalLane,false,dt);updateRivals(s,worldDt,physicalLane,null,dt);}
    const impactSpace=manualDriving?forwardSpace(s,body,physicalLane):null;
    if(impactSpace)stopAt=Math.min(stopAt,impactSpace.limit);
    const requested=(auto?Math.min(nominal*s.worldTimeScale,speedCeiling):nominal)*dt/ratio,travel=safeForwardTravel(s,body,requested,physicalLane);
    s.distance=Math.max(prev,Math.min(stopAt,s.distance+travel));
    if(travel<requested-1e-7){s.followingTraffic=true;if(!auto)s.speedFactor=dt>0?(s.distance-prev)*ratio/(s.arena.speed*dt):0;}
    s.roadTravel+=(s.distance-prev)*ratio;
    // Detect the actual swept bumper contact, before a later finish check.
    if(impactSpace?.blocker&&nominal-(impactSpace.blocker.speed||0)>1&&requested>0&&s.distance>=impactSpace.limit-.002)contactBump(s,impactSpace.blocker);
    if(auto&&nominal*dt>0)s.worldTimeScale=(s.distance-prev)*ratio/(nominal*dt);
    else if(Number.isFinite(stopAt)&&s.distance>=stopAt-1e-7)s.speedFactor=0;
    if(focus&&s.distance>=row.at)passRow(s,physicalLane);
    else if(s.status==='resolving'){s.resolve-=dt;if(s.resolve<=0&&!auto){s.task=null;s.status='driving';}}
    if(!manualDriving){updateTraffic(s,dt*s.worldTimeScale,prev,physicalLane,focus,dt);updateRivals(s,dt*s.worldTimeScale,physicalLane,protectedPhase?s.distance-prev:null,dt);}
    if(s.status==='breakdown')return;
    if(auto?.returning>=FOCUS_RETURN){s.task.focusDone=true;s.focusAuto=null;s.worldTimeScale=1;s.focusAmount=0;}
    if(s.time<=0){s.time=0;s.status='failed';s.failureReason='time';stopInputs(s);return;}
    if(s.distance>=s.arena.length&&!raceFailed(s)){s.distance=s.arena.length;s.status='finished';s.finishedAt=s.elapsed;stopInputs(s);}
  }
  // Choosing a sign steers the car; the answer is judged only at the road line.
  function answer(s,index){return choose(s,index);}
  function stars(s){if(!raceSucceeded(s))return 0;const accuracy=s.correct/s.tasks.length;return accuracy>=.9&&s.collisions<=2?3:accuracy>=.75?2:1;}
  function pause(s){if(!['finished','failed','paused'].includes(s.status)){s.previousStatus=s.status;s.status='paused';s.accelerationHeld=false;s.accelerating=false;s.nitroHeld=false;s.nitroActive=false;return true;}return false;}
  function resume(s){if(s.status==='paused')s.status=s.previousStatus;}
  root.RallyCore={ARENAS,emojiFor,pictureDistinct,DIFFICULTIES,RIVAL_PROFILES,PEDESTRIAN_WALK_TIME,PEDESTRIAN_ENTRY_TIME,VEHICLE_GAP,TASK_VIEW_DISTANCE,REGULAR_MAX_SPEED,MAX_SPEED,DAMAGE_LIMIT,COLLISION_GRACE,BREAKDOWN_DURATION,IMPACT_RECOVERY,carCondition,NITRO_COST,NITRO_DURATION,NITRO_MAX_STACKS,CHOICE_FOCUS_DISTANCE,nitroSpeed,taskZone,taskRoadZone,apronWidth,roadSpans,vehicleOnRoad,courseCurve,actorX,playerLaneClear,playerLaneBlocker,contactBump,learningPaceProtected,focusCruise,steeringLocked,repairCruise,canShortenFocus,canNitro,canEngageNitro,setNitroHeld,engageNitro,activateNitro,makeRoute,routeOffset,groundRoutes,routeRatio,coasterPace,coasterHeight,coasterLateral,RIDE_LAYOUTS,RIDE_ORDER,rideLayout,rideTitle,deckLevel,COASTER_CLEAR,COASTER_GAIN,raceOrder,raceFailed,raceSucceeded,alternateReview,createReviewLap,exitAssist,pedestrianReady,crosswalkOccupied,crosswalkTimeLeft,random,shuffle,createRace,makeTasks,tick,move,choose,setAccelerating,currentRow,connectRepair,placeRepairBlock,sortPerson,answer,stars,pause,resume,obstacleLane,clamp};
})(typeof window==='undefined'?globalThis:window);
