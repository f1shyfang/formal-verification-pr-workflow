/** Original quokka artwork; canvas lifecycle adapted from stackedlol/ascii-sharks (MIT). */
export const quokkaHTML = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Peanut — The agentic formal verification workflow</title>
<style>
:root{color-scheme:light;background:#faf6e9;color:#454d38;font-family:Georgia,'Times New Roman',serif}*{box-sizing:border-box}body{margin:0}::selection{background:#d9dfbd}main{position:relative;min-height:100svh;overflow:hidden}header{position:absolute;z-index:2;top:9%;left:8%;pointer-events:none}h1{font-size:clamp(42px,6vw,82px);font-weight:400;line-height:1.03;letter-spacing:-.035em;margin:0 0 22px;max-width:650px}h1 em{color:#6b7952;font-weight:400}header p{font:16px/1.7 system-ui;max-width:340px;color:#61664e;margin:0}canvas{display:block;width:100%;height:100svh;min-height:580px;touch-action:pan-y;cursor:crosshair}nav{position:absolute;z-index:3;bottom:38px;left:8%;right:8%;display:flex;justify-content:space-between;align-items:center;gap:18px;font:12px/1.5 system-ui}button{font:inherit;color:#454d38;background:#faf6e9;border:1px solid #939b7b;border-radius:24px;padding:10px 18px;cursor:pointer}button:hover{background:#e8ebd6}button:focus-visible,a:focus-visible{outline:3px solid #687c42;outline-offset:5px}a{color:inherit;text-underline-offset:4px}nav p{margin:0}.controls{display:flex;gap:10px;align-items:center}#status{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}@media(max-width:600px){header{top:8%;left:7%;right:7%}header p{font-size:14px;max-width:260px}nav{left:7%;right:7%;bottom:24px;align-items:flex-start;flex-direction:column;gap:14px}nav p{font-size:11px}h1{font-size:46px}}@media(max-height:500px){header{top:20px}h1{font-size:36px}header p{font-size:13px}canvas{min-height:480px}}
</style></head><body><main><header><h1><em>Peanut.</em></h1><p>The agentic formal verification workflow.</p></header><canvas aria-label="Animated ASCII quokkas wandering through a watercolor meadow. Click the meadow to gather them.">ASCII quokkas in a pale cream meadow.</canvas><p id="status" role="status"></p></main>
<script>
(() => {
const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d');
const meadow=document.createElement('canvas'),paint=meadow.getContext('2d');
let width=0,height=0,frame=0,last=0,time=0,paused=false,visible=true,target=null;
const quokkas=[{x:.23,y:.73,size:.88,phase:0},{x:.53,y:.79,size:1.08,phase:2},{x:.77,y:.66,size:.76,phase:4},{x:.87,y:.82,size:.60,phase:1}];
let seed=47;function random(){seed=(seed*1664525+1013904223)>>>0;return seed/4294967296}
function wash(){
 seed=47;meadow.width=Math.round(width*deviceScale());meadow.height=Math.round(height*deviceScale());paint.setTransform(deviceScale(),0,0,deviceScale(),0,0);paint.clearRect(0,0,width,height);
 // Layer translucent pigment strokes: a dry, irregular edge and a soft washed center.
 for(let i=0;i<2200;i++){
  const x=random()*width,y=height*(.52+random()*.37),spread=12+random()*70;
  const fade=Math.sin((y/height-.52)/.37*Math.PI);
  paint.fillStyle=['rgba(128,151,78,.018)','rgba(166,173,89,.023)','rgba(93,125,67,.016)','rgba(194,181,104,.02)'][i%4];
  paint.beginPath();paint.ellipse(x,y,spread,spread*.12*fade+1,random()*.12,0,Math.PI*2);paint.fill();
 }
 for(let i=0;i<1700;i++){
  const x=random()*width,y=height*(.55+random()*.32),h=3+random()*24;
  paint.strokeStyle=['rgba(102,128,65,.16)','rgba(135,150,77,.19)','rgba(169,167,93,.18)'][i%3];paint.lineWidth=.4+random()*1.4;
  paint.beginPath();paint.moveTo(x,y);paint.quadraticCurveTo(x-3,y-h*.6,x+(random()-.5)*15,y-h);paint.stroke();
 }
 // Sparse paper flecks preserve the pale cream surface.
 for(let i=0;i<width*height/140;i++){paint.fillStyle='rgba(103,91,53,.035)';paint.fillRect(random()*width,random()*height,1,1)}
}
function quokkaScale(q){return Math.min(width/1100,1.08)*q.size}
// Reserve the full portrait and tail in a separate wandering lane for each friend.
function lane(q,index){const scale=quokkaScale(q),gap=width*.012;return {left:(index*width/4+85*scale+gap)/width,right:((index+1)*width/4-110*scale-gap)/width}}
function deviceScale(){return Math.min(devicePixelRatio||1,2)}
function resize(){const r=canvas.getBoundingClientRect();width=r.width;height=r.height;canvas.width=Math.round(width*deviceScale());canvas.height=Math.round(height*deviceScale());ctx.setTransform(deviceScale(),0,0,deviceScale(),0,0);wash();quokkas.forEach((q,i)=>{const b=lane(q,i);q.x=Math.max(b.left,Math.min(b.right,q.x))});draw()}
function ellipse(x,y,cx,cy,rx,ry){return ((x-cx)/rx)**2+((y-cy)/ry)**2<1}
// A character-density portrait, with rounded ears, a broad muzzle, little paws and a long tail.
function quokka(q,index){
 const s=quokkaScale(q),cx=q.x*width,cy=Math.max(q.y*height,335+198*s);
 const hop=paused?0:Math.max(0,Math.sin(time*2.5+q.phase))*2;
 ctx.save();ctx.translate(cx,cy-hop);ctx.scale(s,s);
 ctx.fillStyle='rgba(74,92,40,.08)';ctx.beginPath();ctx.ellipse(0,4,82,8,0,0,Math.PI*2);ctx.fill();
 ctx.font='bold 10px ui-monospace, SFMono-Regular, Consolas, monospace';ctx.textAlign='center';ctx.textBaseline='middle';
 for(let row=0;row<34;row++){for(let col=0;col<39;col++){
  const x=(col-19)*5.6,y=(row-33)*6;
  const ear=ellipse(x,y,-33,-169,18,20)||ellipse(x,y,33,-169,18,20);
  const body=ellipse(x,y,0,-56,55,62),head=ellipse(x,y,0,-126,48,47);
  const feet=ellipse(x,y,-35,-2,24,8)||ellipse(x,y,32,-2,24,8);
  const tail=x>35&&x<104&&Math.abs(y-(-12+(x-40)*.16))<4;
  if(!(ear||body||head||feet||tail))continue;
  const muzzle=ellipse(x,y,0,-110,29,20),belly=ellipse(x,y,-5,-54,31,40);
  const innerEar=ellipse(x,y,-33,-170,10,12)||ellipse(x,y,33,-170,10,12);
  const noise=Math.abs(Math.sin(col*127.1+row*311.7+index)*43758.5)%1;
  let chars=muzzle||belly?' .:;!':' .:!itxf#';
  let density=.35+noise*.65;if(x>15)density+=.12;
  ctx.fillStyle=innerEar?'#8d7960':muzzle||belly?'#8c7a59':'#6a5b43';
  ctx.fillText(chars[Math.min(chars.length-1,Math.floor(density*chars.length))],x,y);
 }}
 // The face stays legible at small sizes, and blinks occasionally.
 const blink=!paused&&Math.sin(time*.7+q.phase)>.998;
 ctx.fillStyle='#423d2c';ctx.font='bold 16px ui-monospace,monospace';
 ctx.fillText(blink?'_':'o',-22,-132);ctx.fillText(blink?'_':'o',22,-132);
 ctx.font='bold 13px ui-monospace,monospace';ctx.fillText('w',0,-116);ctx.fillText('\\___/',0,-104);
 ctx.font='11px ui-monospace,monospace';ctx.fillText('))',-27,-58);ctx.fillText('((',27,-58);
 ctx.restore();
}
function draw(){ctx.clearRect(0,0,width,height);ctx.drawImage(meadow,0,0,width,height);[...quokkas].sort((a,b)=>a.y-b.y).forEach(quokka)}
function tick(now){frame=0;if(paused||!visible||document.hidden)return;const dt=Math.min((now-last)/1000,.05);last=now;time+=dt;
 quokkas.forEach((q,i)=>{const b=lane(q,i);const goal=target?Math.max(b.left,Math.min(b.right,target.x)):b.left+(b.right-b.left)*(.5+.45*Math.sin(time*.35+q.phase));q.x+=(goal-q.x)*dt*.65;q.x=Math.max(b.left,Math.min(b.right,q.x))});draw();frame=requestAnimationFrame(tick)}
function schedule(){cancelAnimationFrame(frame);frame=0;if(!paused&&visible&&!document.hidden){last=performance.now();frame=requestAnimationFrame(tick)}else draw()}
function gather(x){target={x:Math.max(.2,Math.min(.8,x))};if(paused){quokkas.forEach((q,i)=>{const b=lane(q,i);q.x=Math.max(b.left,Math.min(b.right,target.x))});draw()}document.querySelector('#status').textContent='The quokkas are gathering.'}
canvas.addEventListener('pointerdown',e=>gather((e.clientX-canvas.getBoundingClientRect().left)/width));
const observer=new ResizeObserver(resize);observer.observe(canvas);
const intersection=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;schedule()});intersection.observe(canvas);
document.addEventListener('visibilitychange',schedule);
window.addEventListener('pagehide',()=>{cancelAnimationFrame(frame);observer.disconnect();intersection.disconnect()});
resize();schedule();
})();
</script></body></html>`;
