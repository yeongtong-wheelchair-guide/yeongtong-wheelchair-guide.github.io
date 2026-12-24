const DATA_URL = "data/stations.json";
const ROUTE_URL = "https://valhalla1.openstreetmap.de/route";
const INITIAL_CENTER = [37.263,127.071];

let map, stations=[], current=null, currentMarker=null;
let markers=new Map(), routeLine=null;
let watchId=null;
let routeDestination=null;
let lastRouteOrigin=null;
let lastRouteAt=0;
let isRouting=false;
let headingStarted = false;
let smoothedHeading = null;

const el=id=>document.getElementById(id);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const valid=s=>Number.isFinite(s.lat)&&Number.isFinite(s.lon);

function kmDistance(a,b){
 const R=6371000,rad=x=>x*Math.PI/180;
 const dLat=rad(b.lat-a.lat),dLon=rad(b.lon-a.lon),la=rad(a.lat),lb=rad(b.lat);
 const h=Math.sin(dLat/2)**2+Math.cos(la)*Math.cos(lb)*Math.sin(dLon/2)**2;
 return 2*R*Math.asin(Math.sqrt(h));
}

function distanceText(m){return m<1000?`${Math.round(m)}m (직선거리)`:`${(m/1000).toFixed(1)}km (직선거리)`;}

function hoursText(obj){
 if(!obj||!obj.start||!obj.end)return "정보 없음";
 if(obj.start==="00:00"&&obj.end==="23:59")return "00:00~23:59";
 if(obj.start==="00:00"&&obj.end==="00:00")return "운영하지 않음";
 return `${obj.start}~${obj.end}`;
}

function initMap(){
  map=L.map("map",{
    rotate:true,
    touchRotate:true,
    rotateControl:{
      position:"bottomright",
      closeOnZeroBearing:false
    }
  }).setView(INITIAL_CENTER,13);
  L.tileLayer(
    "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    {
      maxZoom:19,
      attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }
  ).addTo(map);
  const locationControl=L.control({position:"topright"});
  locationControl.onAdd=function(){
    const button=L.DomUtil.create(
      "button",
      "map-location-btn"
    );
    button.type="button";
    button.title="내 현재 위치로 이동";
    button.setAttribute("aria-label","내 현재 위치로 이동");
    button.innerHTML="⌖";
    L.DomEvent.disableClickPropagation(button);
    L.DomEvent.on(button,"click",function(){
      if(!current){
        el("gps-status").textContent=
          "먼저 현재 위치 찾기를 눌러주세요.";
        return;
      }
      map.setView(
        [current.lat,current.lon],
        Math.max(map.getZoom(),16),
        {animate:true}
      );
    });
    return button;
  };
  locationControl.addTo(map);
}

function focusStation(s){
  if(!valid(s)) return;
  const mapElement = el("map");
  mapElement.scrollIntoView({
    behavior: "smooth",
    block: "start",
    inline: "nearest"
  });
  setTimeout(()=>{
    map.invalidateSize();
    map.setView([s.lat, s.lon], 17);
    markers.get(s.id)?.openPopup();
  }, 600);
}

function addMarkers(){
 for(const s of stations){
  if(!valid(s))continue;
  const marker=L.marker([s.lat,s.lon]).addTo(map);
  marker.bindPopup(`<b>${esc(s.name)}</b><br>${esc(s.installation)}<br>${esc(s.address)}`);
  markers.set(s.id,marker);
 }
}

function render(){
 const mode=el("sort").value;
 let list=[...stations];
 if(mode==="name"){
  list.sort((a,b)=>a.name.localeCompare(b.name,"ko"));
 }else if(current){
  list.sort((a,b)=>
   (valid(a)?kmDistance(current,a):Infinity)-
   (valid(b)?kmDistance(current,b):Infinity)
  );
 }
 el("count").textContent=`(${stations.length}개 설치 기록)`;
 const date=stations.map(s=>s.dataDate).filter(Boolean).sort().at(-1);
 el("updated").textContent=date?`제공 데이터 기준일: ${date}`:"";
 el("stations").innerHTML=list.map(s=>{
  const dist=current&&valid(s)
   ?distanceText(kmDistance(current,s))
   :(valid(s)?"현재 위치 확인 후 거리 표시":"좌표 없음");
  const photo=s.photo
   ?`<img class="photo station-photo" src="${esc(s.photo)}" alt="${esc(s.name)} 충전소 사진">`
   :`<div class="photo station-photo no-photo">사진 미등록</div>`;
  const weekday=hoursText(s.weekday);
  const saturday=hoursText(s.saturday);
  const holiday=hoursText(s.holiday);
  return `
   <article class="card station-card">
    <div class="station-top">
     ${photo}
     <div class="station-main">
      <h3>${esc(s.name)}</h3>
      <p class="station-installation">${esc(s.installation||"설치 위치 정보 없음")}</p>
      <span class="distance">${esc(dist)}</span>
     </div>
    </div>
    <div class="station-details">
     <div class="station-address">
      <span class="detail-label">주소</span>
      <span class="detail-value">${esc(s.address||"주소 정보 없음")}</span>
     </div>
     <div class="station-hours">
      <div class="hour-item">
       <span class="detail-label">평일</span>
       <strong>${esc(weekday)}</strong>
      </div>
      <div class="hour-item">
       <span class="detail-label">토요일</span>
       <strong>${esc(saturday)}</strong>
      </div>
      <div class="hour-item">
       <span class="detail-label">공휴일</span>
       <strong>${esc(holiday)}</strong>
      </div>
     </div>
     <div class="station-extra">
      <span>동시 충전 : <strong>${esc(s.simultaneousUse??"정보 없음")}대</strong></span>
      <span>휴대폰 충전 : <strong>${esc(s.phoneCharging??"정보 없음")}</strong></span>
      <span>공기 주입 : <strong>${esc(s.air??"정보 없음")}</strong></span>
      <span>문의 : <strong>${esc(s.phone||"정보 없음")}</strong></span>
     </div>
    </div>
    <div class="actions">
     <button data-action="map" data-id="${esc(s.id)}" ${valid(s)?"":"disabled"}>
      지도에서 보기
     </button>
     <button class="route" data-action="route" data-id="${esc(s.id)}" ${valid(s)?"":"disabled"}>
      경로 안내
     </button>
    </div>
   </article>
  `;
 }).join("");
}

function startDeviceHeading(){
  if(headingStarted) return;
  if(!window.DeviceOrientationEvent){
    console.log("방향 센서를 지원하지 않는 기기입니다.");
    return;
  }
  function handleHeading(event){
    let heading = null;
    if(event.type === "deviceorientationabsolute" &&
       Number.isFinite(event.alpha)){
      heading = (360 - event.alpha) % 360;
    }
    // iOS에서는 보정된 나침반 방향 우선
    else if(Number.isFinite(event.webkitCompassHeading)){
      heading = event.webkitCompassHeading;
    }
    else if(Number.isFinite(event.alpha)){
      heading = (360 - event.alpha) % 360;
    }
    if(heading === null) return;
    const screenAngle =
      window.screen?.orientation?.angle ??
      window.orientation ??
      0;
    heading = (heading + screenAngle) % 360;
    if(smoothedHeading === null){
      smoothedHeading = heading;
    }else{
      const difference =
        ((heading - smoothedHeading + 540) % 360) - 180;
      smoothedHeading =
        (smoothedHeading + difference * 0.25 + 360) % 360;
    }
    const arrow = document.querySelector(".user-heading-arrow");
    if(!arrow) return;
    arrow.style.transform = `rotate(${smoothedHeading}deg)`;
    arrow.style.opacity = "1";
  }
  function registerSensor(){
    window.removeEventListener("deviceorientation", handleHeading, true);
    window.removeEventListener("deviceorientationabsolute", handleHeading, true);
    if("ondeviceorientationabsolute" in window){
      window.addEventListener(
        "deviceorientationabsolute",
        handleHeading,
        true
      );
    }else{
      window.addEventListener(
        "deviceorientation",
        handleHeading,
        true
      );
    }
    headingStarted = true;
  }
  if(typeof DeviceOrientationEvent.requestPermission === "function"){
    DeviceOrientationEvent.requestPermission()
      .then(permission=>{
        if(permission === "granted"){
          registerSensor();
        }else{
          console.log("방향 센서 권한이 거부되었습니다.");
        }
      })
      .catch(error=>{
        console.log("방향 센서 오류:", error);
      });
  }else{
    registerSensor();
  }
}

function locate(){
  startDeviceHeading();
  if(!navigator.geolocation){
    el("gps-status").textContent="이 브라우저는 위치 기능을 지원하지 않습니다.";
    return;
  }
  if(watchId!==null){
    el("gps-status").textContent="실시간 위치 추적 중입니다.";
    return;
  }
  el("gps-status").textContent="실시간 위치 확인 중...";
  watchId=navigator.geolocation.watchPosition(pos=>{
    const previous=current;
    current={
      lat:pos.coords.latitude,
      lon:pos.coords.longitude
    };
    const latlng=[current.lat,current.lon];
    if(!currentMarker){
      currentMarker=L.marker(latlng,{
        icon:L.divIcon({
          className:"",
          html:`
            <div class="user-marker-wrap">
              <div class="user-heading-arrow"></div>
              <div class="user-marker"></div>
            </div>
          `,
          iconSize:[40,40],
          iconAnchor:[20,20]
        })
      }).addTo(map).bindPopup("현재 위치");
    }else{
      currentMarker.setLatLng(latlng);
    }
    el("gps-status").textContent=
      `실시간 위치 추적 중 · 정확도 약 ${Math.round(pos.coords.accuracy)}m`;
    render();
    if(routeDestination && routeLine && !isRouting &&
       pos.coords.accuracy<=35){
      const moved=lastRouteOrigin
        ? kmDistance(lastRouteOrigin,current)*1000
        : 0;
      const deviation=distanceFromRoute(current);
      const now=Date.now();
      if((moved>=35 || deviation>=30) &&
         now-lastRouteAt>=15000){
        showRoute(routeDestination);
      }
    }
  },err=>{
    el("gps-status").textContent=
      err.code===1
      ?"위치 권한이 거부되었습니다. 브라우저 설정에서 허용해 주세요."
      :err.code===3
      ?"위치 확인 시간이 초과되었습니다. GPS를 다시 확인해 주세요."
      :"현재 위치를 확인하지 못했습니다.";
  },{
    enableHighAccuracy:true,
    timeout:20000,
    maximumAge:3000
  });
}

function decodePolyline(str,precision=6){
 let i=0,lat=0,lon=0,out=[],factor=10**precision;
 while(i<str.length){
  let result=0,shift=0,b;
  do{b=str.charCodeAt(i++)-63;result|=(b&31)<<shift;shift+=5;}while(b>=32);
  lat+=(result&1)?~(result>>1):(result>>1);
  result=0;shift=0;
  do{b=str.charCodeAt(i++)-63;result|=(b&31)<<shift;shift+=5;}while(b>=32);
  lon+=(result&1)?~(result>>1):(result>>1);
  out.push([lat/factor,lon/factor]);
 }
 return out;
}

function distanceFromRoute(point){
  if(!routeLine) return Infinity;
  const points=routeLine.getLatLngs();
  if(points.length<2) return Infinity;
  const latScale=111320;
  const lonScale=111320*Math.cos(point.lat*Math.PI/180);
  const px=point.lon*lonScale;
  const py=point.lat*latScale;
  let minDistance=Infinity;
  for(let i=0;i<points.length-1;i++){
    const a=points[i];
    const b=points[i+1];
    const ax=a.lng*lonScale;
    const ay=a.lat*latScale;
    const bx=b.lng*lonScale;
    const by=b.lat*latScale;
    const dx=bx-ax;
    const dy=by-ay;
    const length=dx*dx+dy*dy;
    let t=length===0?0:
      ((px-ax)*dx+(py-ay)*dy)/length;
    t=Math.max(0,Math.min(1,t));
    const x=ax+t*dx;
    const y=ay+t*dy;
    const distance=Math.hypot(px-x,py-y);
    minDistance=Math.min(minDistance,distance);
  }
  return minDistance;
}

async function showRoute(s){
  if(!current){
    alert("먼저 현재 위치를 확인해 주세요.");
    return;
  }
  if(isRouting) return;
  const hasExistingRoute = !!routeLine;
  const savedZoom = map.getZoom();
  const savedCenter = map.getCenter();
  isRouting=true;
  routeDestination=s;
  lastRouteAt=Date.now();
  const origin={...current};
  el("route-toggle").disabled=false;
  el("route-title").textContent=`${s.name}까지 경로`;
  el("route-info").textContent="경로 계산 중...";
  el("instructions").innerHTML="";
  const request={
    locations:[
      {lat:origin.lat,lon:origin.lon},
      {lat:s.lat,lon:s.lon}
    ],
    costing:"pedestrian",
    costing_options:{
      pedestrian:{
        type:"wheelchair",
        walking_speed:3,
        max_grade:8,
        step_penalty:600
      }
    },
    units:"kilometers",
    shape_format:"polyline6",
    directions_options:{
      units:"kilometers",
      language:"ko-KR"
    }
  };
  try{
    const res=await fetch(
      `${ROUTE_URL}?json=${encodeURIComponent(JSON.stringify(request))}`
    );
    if(!res.ok) throw new Error("경로 서버 응답 오류");
    const json=await res.json();
    const trip=json.trip;
    const leg=trip?.legs?.[0];
    if(!leg?.shape) throw new Error("경로를 찾지 못했습니다.");
    const coords=decodePolyline(leg.shape);
    if(routeLine) map.removeLayer(routeLine);
    routeLine=L.polyline(coords,{
      color:"#1769d2",
      weight:7,
      opacity:.88
    }).addTo(map);
    lastRouteOrigin=origin;
    if(!hasExistingRoute){
      map.fitBounds(routeLine.getBounds(),{
        padding:[25,25]
      });
    }else{
      map.setView(savedCenter,savedZoom,{
        animate:false
      });
    }
    const dist=trip.summary?.length;
    const mins=Math.round((trip.summary?.time||0)/60);
    el("route-info").textContent=
      `경로 거리 약 ${Number(dist).toFixed(2)}km · 예상 ${mins}분 (참고값)`;
    el("instructions").innerHTML=
      (leg.maneuvers||[])
      .map(m=>`<li>${esc(m.instruction||"경로를 따라 이동하세요.")}</li>`)
      .join("") || "<li>지도에 표시된 선을 참고하세요.</li>";
  }catch(e){
    el("route-info").textContent=
      "자동 경로를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";
    el("instructions").innerHTML=
      `<li>${esc(e.message)}</li>`;
  }finally{
    isRouting=false;
  }
}

async function start(){
 initMap();
 el("gps-btn").addEventListener("click",locate);
 el("sort").addEventListener("change",render);
 el("route-toggle").addEventListener("click",()=>{
   const box=el("route-box");
   const isOpening=box.hidden;
   box.hidden=!isOpening;
   el("route-toggle").innerHTML=isOpening
     ? '<span>상세 경로 접기</span><span class="route-arrow">▲</span>'
     : '<span>상세 경로 열기</span><span class="route-arrow">▼</span>';
   el("route-toggle").setAttribute(
     "aria-expanded",
     String(isOpening)
   );
 });
 
 el("stations").addEventListener("click",e=>{
  const b=e.target.closest("button[data-action]");if(!b)return;
  const s=stations.find(x=>x.id===b.dataset.id);if(!s)return;
 if(b.dataset.action==="map"&&valid(s)){
   focusStation(s);
 }
 if(b.dataset.action==="route"&&valid(s)){
   if(!current){
     alert("우선 상단의 [현재 위치 찾기] 버튼을 눌러주세요.");
     return;
   }
   focusStation(s);
   showRoute(s);
 }
 });
 try{
  const res=await fetch(DATA_URL);if(!res.ok)throw new Error("충전소 데이터 파일을 불러오지 못했습니다.");
  stations=await res.json();addMarkers();render();
 }catch(e){el("count").textContent=e.message;}
}

start();

window.addEventListener("beforeunload", function (e) {
  e.preventDefault();
  e.returnValue = "";
});
