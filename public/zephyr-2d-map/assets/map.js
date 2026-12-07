(() => {
  const page = document.body;
  const routeMode = page.dataset.route || 'green';
  const svgNS = 'http://www.w3.org/2000/svg';
  const nodes = {
    gate:[1925,542], fc:[1865,542], pitchE:[1832,542], pitchNE:[1832,294],
    pitchN:[1658,294], pitchNW:[1462,294], artNE:[1446,294], pitchSW:[1462,760],
    pitchW:[1462,542], postFieldSouth:[1365,542], yogaRightSouth:[1446,542],
    yogaRightMid:[1446,446], yogaRightNorth:[1446,362], artWalk:[1047,362],
    artGardenNorth:[1047,378], bambooRightNorth:[1274,362], bambooRightMid:[1274,446],
    gnB:[1005,362], gnBCourt:[1005,344], thriftEast:[875,344], thriftEnt:[790,344],
    courtW:[532,344], simMid:[690,444], cementBridge:[790,444], liveMusicMid:[875,444],
    cementN:[532,444], cementE:[935,444], Dent:[1365,580], gsBC:[1095,542],
    Cent:[935,542], darkRoomEnt:[935,592], newDrop:[674,542], regRed:[560,542],
    oldRightAve:[532,542], simPathway:[480,542], oldFrontAve:[405,542], Aent:[532,290],
    Ain:[405,290], puppetStage:[405,435], Afront:[405,485], Ayard:[215,290],
    newCorner:[674,665], Gent:[654,665], southCorner:[674,760], s2:[935,760],
    s1:[1365,760], pitchSE:[1832,760]
  };
  const edges = [
    ['gate','fc'],['fc','pitchE'],['pitchE','pitchNE'],['pitchNE','pitchN'],
    ['pitchN','pitchNW'],['pitchNW','artNE'],['artNE','yogaRightNorth'],['pitchNW','pitchW'],
    ['pitchW','yogaRightSouth'],['yogaRightSouth','postFieldSouth'],['postFieldSouth','Dent'],
    ['postFieldSouth','gsBC'],['gsBC','Cent'],['Cent','darkRoomEnt'],['Cent','newDrop'],
    ['newDrop','regRed'],['regRed','oldRightAve'],['oldRightAve','simPathway'],
    ['simPathway','oldFrontAve'],['yogaRightNorth','yogaRightMid'],['yogaRightMid','yogaRightSouth'],
    ['yogaRightNorth','bambooRightNorth'],['bambooRightNorth','bambooRightMid'],
    ['bambooRightNorth','artWalk'],['artWalk','artGardenNorth'],['artWalk','gnB'],
    ['gnB','gnBCourt'],['gnBCourt','thriftEast'],['thriftEast','thriftEnt'],['thriftEnt','courtW'],
    ['courtW','Aent'],['Aent','Ain'],['Ain','Ayard'],['Ain','puppetStage'],
    ['puppetStage','Afront'],['Afront','oldFrontAve'],['Aent','cementN'],['cementN','oldRightAve'],
    ['cementN','simMid'],['simMid','cementBridge'],['cementBridge','liveMusicMid'],
    ['liveMusicMid','cementE'],['thriftEnt','cementBridge'],['thriftEast','liveMusicMid'],
    ['cementE','Cent'],['newDrop','newCorner'],['newCorner','Gent'],['newCorner','southCorner'],
    ['southCorner','s2'],['s2','s1'],['s1','pitchSW'],['pitchSW','pitchW'],
    ['pitchSW','pitchSE'],['pitchSE','pitchE']
  ];
  const blocked = new Set([
    'oldFrontAve->Afront','Afront->puppetStage','puppetStage->Ain','Ain->Aent','pitchSW->s1'
  ]);
  const places = {
    art:{name:'Art Gallery Walk',icon:'A',x:1446,y:446,node:'yogaRightMid',label:[1468,421]},
    thrift:{name:'Thrift Store',icon:'T',x:790,y:344,node:'thriftEnt',label:[812,332]},
    live:{name:'Live Music',icon:'♫',x:875,y:456,node:'liveMusicMid',label:[897,437]},
    simulation:{name:'Simulation Area',icon:'S',x:480,y:542,node:'simPathway',label:[332,584]},
    puppet:{name:'Puppet Show',icon:'P',x:405,y:435,node:'puppetStage',label:[427,425]},
    food:{name:'Food Court',icon:'F',x:405,y:290,node:'Ain',label:[245,263]},
    vr:{name:'VR Gate',icon:'V',x:935,y:592,node:'darkRoomEnt',label:[957,618]},
    stage:{name:'Stage Show',icon:'S',x:654,y:665,node:'Gent',label:[676,647]},
    mime:{name:'Mime Show',icon:'M',x:1659,y:527,node:'pitchE',label:[1681,509]},
    dispersal:{name:'Dispersal Area',icon:'D',x:1020,y:760,node:'s2',label:[1042,783]}
  };
  const groupSettings = {
    green:{start:'postFieldSouth',registration:{x:1365,y:518,label:[1195,570]},sequence:['art','thrift','live','simulation','puppet','food']},
    red:{start:'regRed',registration:{x:560,y:542,label:[577,575]},sequence:['live','simulation','puppet','food','thrift','art']},
    blue:{start:'postFieldSouth',registration:{x:1365,y:518,label:[1195,570]},sequence:['live','simulation','puppet','food','thrift','art']}
  };
  const settings = groupSettings[routeMode] || groupSettings.green;
  const adjacency = Object.fromEntries(Object.keys(nodes).map(id => [id, []]));
  for (const [a,b] of edges) {
    const distance = Math.hypot(nodes[a][0]-nodes[b][0], nodes[a][1]-nodes[b][1]);
    if (!blocked.has(a+'->'+b)) adjacency[a].push({to:b,distance});
    if (!blocked.has(b+'->'+a)) adjacency[b].push({to:a,distance});
  }
  function shortestPath(start,end) {
    if (!adjacency[start] || !adjacency[end]) return [];
    const distances = Object.fromEntries(Object.keys(nodes).map(id => [id,Infinity]));
    const previous = {};
    const visited = new Set();
    distances[start] = 0;
    while (true) {
      let current = null;
      let best = Infinity;
      for (const id of Object.keys(nodes)) {
        if (!visited.has(id) && distances[id] < best) { best = distances[id]; current = id; }
      }
      if (current === null || current === end) break;
      visited.add(current);
      for (const edge of adjacency[current]) {
        const next = distances[current] + edge.distance;
        if (next < distances[edge.to]) { distances[edge.to] = next; previous[edge.to] = current; }
      }
    }
    if (!Number.isFinite(distances[end])) return [];
    const result = [end];
    let cursor = end;
    while (cursor !== start) {
      cursor = previous[cursor];
      if (!cursor) return [];
      result.unshift(cursor);
    }
    return result;
  }
  function buildRoute() {
    const startPoint = settings.registration;
    const route = [[startPoint.x,startPoint.y]];
    let current = settings.start;
    for (const id of settings.sequence) {
      const place = places[id];
      const segment = shortestPath(current,place.node);
      for (const nodeId of segment) {
        const point = nodes[nodeId];
        const last = route[route.length-1];
        if (last[0] !== point[0] || last[1] !== point[1]) route.push(point);
      }
      const last = route[route.length-1];
      if (last[0] !== place.x || last[1] !== place.y) route.push([place.x,place.y]);
      current = place.node;
    }
    return route;
  }
  function pathData(points) {
    return points.map((p,i) => (i?'L':'M') + p[0] + ' ' + p[1]).join(' ');
  }
  function drawPlace(place, isRegistration=false) {
    const label = isRegistration ? 'Registration Desk' : place.name;
    const icon = isRegistration ? 'R' : place.icon;
    const x = isRegistration ? settings.registration.x : place.x;
    const y = isRegistration ? settings.registration.y : place.y;
    const labelX = isRegistration ? settings.registration.label[0] : place.label[0];
    const labelY = isRegistration ? settings.registration.label[1] : place.label[1];
    const labelWidth = Math.max(118, label.length*13+30);
    return `<g class="place-pin" transform="translate(${x} ${y})">
      <circle class="pin-halo" r="26"></circle><circle class="pin-core" r="17"></circle>
      <text class="pin-icon" y="1">${icon}</text>
      <g transform="translate(${labelX-x} ${labelY-y})">
        <rect class="pin-label-bg ${isRegistration?'registration-label-bg':''}" x="0" y="-28" width="${labelWidth}" height="38" rx="11"></rect>
        <text class="pin-label" x="13" y="-3">${label}</text>
      </g>
    </g>`;
  }
  const route = buildRoute();
  const routeString = pathData(route);
  const walkwayMarkup = edges.map(([a,b]) => {
    const p=nodes[a], q=nodes[b];
    return `<path class="walkway-outline" d="M ${p[0]} ${p[1]} L ${q[0]} ${q[1]}"></path><path class="walkway" d="M ${p[0]} ${p[1]} L ${q[0]} ${q[1]}"></path>`;
  }).join('');
  const svg = `
  <svg id="campusMap" class="map-canvas" viewBox="0 0 1980 900" role="img" aria-label="Top-down campus diagram with locations and the complete walking route">
    <defs>
      <filter id="softShadow" x="-30%" y="-30%" width="170%" height="180%"><feDropShadow dx="0" dy="4" stdDeviation="4" flood-color="#273b2b" flood-opacity=".14"/></filter>
      <filter id="routeGlow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="2" stdDeviation="5" flood-color="var(--route)" flood-opacity=".22"/></filter>
      <marker id="routeArrow" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M 1 1 L 11 6 L 1 11 z" class="route-arrow"></path></marker>
      <pattern id="mapGrid" width="42" height="42" patternUnits="userSpaceOnUse"><path d="M 42 0 L 0 0 0 42" fill="none" stroke="#e6ece5" stroke-width="1"/></pattern>
    </defs>
    <rect class="map-bg" width="1980" height="900"></rect>
    <rect width="1980" height="900" fill="url(#mapGrid)" opacity=".8"></rect>
    <path class="campus-boundary" d="M 15 145 H 1925 V 835 H 375 V 575 H 15 Z"></path>

    <rect class="zone zone-court" x="596" y="175" width="372" height="160" rx="22"></rect>
    <rect class="zone zone-cement" x="596" y="348" width="372" height="176" rx="20"></rect>
    <rect class="zone zone-garden" x="982" y="378" width="260" height="136" rx="20"></rect>
    <path d="M 1112 378 V 514" stroke="#b3cdb6" stroke-width="4" stroke-dasharray="8 8"></path>
    <rect class="zone zone-field" x="1522" y="336" width="274" height="382" rx="30"></rect>
    <rect class="zone zone-forecourt" x="1838" y="315" width="84" height="440" rx="18"></rect>

    <g class="buildings">
      <rect class="building building-red" x="55" y="175" width="460" height="310" rx="27"></rect>
      <rect x="135" y="255" width="300" height="150" rx="16" fill="#dce9d9" stroke="#b9cfb7" stroke-width="4"></rect>
      <path class="building-detail" d="M 135 330 H 435 M 285 255 V 405"></path>
      <text class="building-label" x="285" y="224">OLD ACADEMIC BLOCK</text>
      <rect class="building-roof" x="985" y="195" width="360" height="120" rx="20"></rect>
      <path class="building-detail" d="M 1105 195 V 315 M 1225 195 V 315"></path>
      <rect class="building-roof" x="720" y="600" width="475" height="110" rx="18"></rect>
      <path class="building-detail" d="M 840 600 V 710 M 960 600 V 710 M 1080 600 V 710"></path>
      <rect class="building-roof" x="1245" y="600" width="190" height="110" rx="18"></rect>
      <rect class="building" x="425" y="605" width="223" height="190" rx="20"></rect>
      <path class="building-detail" d="M 480 605 V 795 M 535 605 V 795 M 590 605 V 795"></path>
      <text class="building-label" x="536" y="690">STAGE SHOW</text>
      <rect class="building-roof" x="1316" y="396" width="104" height="112" rx="18"></rect>
      <path class="building-detail" d="M 1342 396 V 508 M 1368 396 V 508 M 1394 396 V 508"></path>
    </g>

    <g class="zone-labels">
      <text class="zone-label" x="782" y="211">THRIFT COURT</text>
      <text class="zone-label" x="1047" y="414">BAMBOO GARDEN</text>
      <text class="zone-label" x="1177" y="414">WET GARDEN</text>
      <text class="map-note" x="782" y="493" text-anchor="middle">OPEN CEMENT AREA</text>
      <text class="map-note" x="1660" y="735" text-anchor="middle">CAMPUS FIELD</text>
    </g>

    <g class="walkways">${walkwayMarkup}</g>
    <g class="active-route">
      <path class="route-outline" d="${routeString}"></path>
      <path class="route-line" d="${routeString}" marker-end="url(#routeArrow)"></path>
    </g>

    <g class="places">
      ${Object.entries(places).filter(([id])=>id!=='stage' && id!=='mime' && id!=='dispersal' && id!=='vr').map(([,p])=>drawPlace(p)).join('')}
      ${drawPlace(places.vr)}
      ${drawPlace(places.stage)}
      ${drawPlace(places.mime)}
      ${drawPlace(places.dispersal)}
      ${drawPlace({},true)}
    </g>
    <g transform="translate(92 215)" opacity=".78">
      <path d="M 0 31 V 0 M -9 10 L 0 0 L 9 10" fill="none" stroke="#75877a" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></path>
      <text class="north-mark" y="54">N</text>
    </g>
  </svg>`;
  const mount=document.getElementById('mapMount');
  mount.innerHTML=svg;

  const svgEl=document.getElementById('campusMap');
  const full={x:0,y:0,w:1980,h:900};
  let view={...full};
  function applyView(){svgEl.setAttribute('viewBox',`${view.x} ${view.y} ${view.w} ${view.h}`);}
  function zoom(factor){
    const cx=view.x+view.w/2, cy=view.y+view.h/2;
    const w=Math.max(720,Math.min(full.w,view.w/factor));
    const h=w*full.h/full.w;
    view={x:Math.max(0,Math.min(full.w-w,cx-w/2)),y:Math.max(0,Math.min(full.h-h,cy-h/2)),w,h};
    applyView();
  }
  document.getElementById('zoomIn').addEventListener('click',()=>zoom(1.25));
  document.getElementById('zoomOut').addEventListener('click',()=>zoom(.8));
  document.getElementById('zoomReset').addEventListener('click',()=>{view={...full};applyView();});
  let dragging=null;
  svgEl.addEventListener('pointerdown',event=>{
    if(event.target.closest('.place-pin')) return;
    dragging={x:event.clientX,y:event.clientY,view:{...view}};
    svgEl.classList.add('dragging');
    svgEl.setPointerCapture(event.pointerId);
  });
  svgEl.addEventListener('pointermove',event=>{
    if(!dragging) return;
    const rect=svgEl.getBoundingClientRect();
    const scale=view.w/rect.width;
    const dx=(event.clientX-dragging.x)*scale;
    const dy=(event.clientY-dragging.y)*scale;
    view.x=Math.max(0,Math.min(full.w-view.w,dragging.view.x-dx));
    view.y=Math.max(0,Math.min(full.h-view.h,dragging.view.y-dy));
    applyView();
  });
  const stopDrag=()=>{dragging=null;svgEl.classList.remove('dragging');};
  svgEl.addEventListener('pointerup',stopDrag);
  svgEl.addEventListener('pointercancel',stopDrag);
  svgEl.addEventListener('wheel',event=>{
    event.preventDefault();
    zoom(event.deltaY<0?1.12:.89);
  },{passive:false});
})();