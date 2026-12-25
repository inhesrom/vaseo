// PROTOTYPE, throwaway. Everything is drawn into a grid of character cells, as a terminal would.
const VARIANTS={A:'Flush',B:'Cards',C:'Focus'};
const SCREENS=['Agent','Split: agent + diff','Key popup (Space)','Jump to anything','Pull request','Terminal','New worktree','Phone'];
const q=new URLSearchParams(location.search);
let variant=VARIANTS[q.get('variant')]?q.get('variant'):'A';
let screen=Math.min(8,Math.max(1,+q.get('screen')||1));
let theme=THEMES.find(t=>t.name===q.get('theme'))||THEMES[0];
let tick=0;
const FONT='"JetBrains Mono","SF Mono",Menlo,Consolas,"DejaVu Sans Mono",monospace';
const SPIN='⣾⣽⣻⢿⡿⣟⣯⣷';

const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
const mix=(a,b,t)=>{const x=rgb(a),y=rgb(b);return '#'+x.map((v,i)=>Math.round(v+(y[i]-v)*t).toString(16).padStart(2,'0')).join('')};
function tokens(t){return {...t,term:mix(t.warning,t.error,.45),back:mix(t.panel,'#000000',t.dark?.35:.08),
  add:mix(t.bg,t.success,.16),del:mix(t.bg,t.error,.16),dim:mix(t.bg,t.panel,.75),accentBg:mix(t.bg,t.accent,.18),warnBg:mix(t.bg,t.warning,.13)}}

class Grid{
  constructor(w,h,bg){this.w=w;this.h=h;this.c=Array.from({length:w*h},()=>({ch:' ',fg:'#fff',bg,b:0,i:0}));this.clip=[0,0,w,h]}
  cell(x,y){const[a,b,w,h]=this.clip;return x>=a&&y>=b&&x<a+w&&y<b+h&&x<this.w&&y<this.h&&x>=0&&y>=0?this.c[y*this.w+x]:null}
  fill(x,y,w,h,bg){for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++){const c=this.cell(i,j);if(c){c.ch=' ';c.bg=bg}}}
  put(x,y,s,fg,bg,a=''){for(const ch of String(s)){const c=this.cell(x++,y);if(c){c.ch=ch;c.fg=fg;if(bg)c.bg=bg;c.b=a.includes('b');c.i=a.includes('i')}}return x}
  segs(x,y,list){for(const[s,fg,a,bg]of list)x=this.put(x,y,s,fg,bg,a);return x}
  right(x,y,list){return this.segs(x-list.reduce((n,l)=>n+[...l[0]].length,0),y,list)}
  within(r,fn){const o=this.clip;this.clip=[r.x,r.y,r.w,r.h];fn();this.clip=o}
}
const len=s=>[...s].length;
const cut=(s,n)=>len(s)<=n?s:[...s].slice(0,Math.max(0,n-1)).join('')+'…';
function wrap(s,w){const out=[];let l='';for(const word of s.split(' ')){if(l&&len(l)+1+len(word)>w){out.push(l);l=word}else l=l?l+' '+word:word}if(l)out.push(l);return out}
const spin=()=>SPIN[tick%SPIN.length];

// ---------- content shared by every arrangement ----------
const GROUPS=[['vaseo',[['work','vim-keys','2'],['ask','web-proof','1'],['done','themes',''],['idle','main','']]],
 ['dev-config',[['work','pi-harness','1'],['fail','zellij-bars',''],['idle','main','']]],
 ['fastfft',[['done','simd-pass','']]]];
const state=(T,s)=>({work:[spin(),T.info],ask:['▲',T.warning],done:['●',T.success],fail:['✗',T.error],idle:['○',T.subtle]})[s];
const TABS=[['work','claude'],['term','zsh'],['diff','changes'],['pr','PR 12']];
const tabGlyph=(T,k)=>k==='term'?['❯',T.term]:k==='diff'?['±',T.success]:k==='pr'?['◆',T.accent]:state(T,k);

function drawWorkspaces(g,T,r,bg){
  g.within(r,()=>{let y=r.y+1;
    for(const[name,ws]of GROUPS){g.put(r.x+2,y++,name,T.muted,null,'b');
      for(const[s,n,c]of ws){const sel=n==='vim-keys';if(sel){g.fill(r.x,y,r.w,1,T.element);g.put(r.x,y,'▌',T.accent)}
        const[gl,col]=state(T,s);g.put(r.x+2,y,gl,col);g.put(r.x+4,y,cut(n,r.w-9),sel?T.text:s==='idle'?T.subtle:T.muted,null,sel?'b':'');
        if(c)g.right(r.x+r.w-2,y,[[c,s==='ask'?T.warning:T.subtle]]);y++}
      y++}
    const b=r.y+r.h-4;if(b>y){g.put(r.x+2,b,'hosts',T.muted,null,'b');
      g.segs(r.x+2,b+1,[['● ',T.success],['mac-mini',T.text]]);g.right(r.x+r.w-2,b+1,[['3 ms',T.subtle]]);
      g.segs(r.x+2,b+2,[['● ',T.success],['mini-ryzen',T.muted]]);g.right(r.x+r.w-2,b+2,[['9 ms',T.subtle]])}
  })}

function composer(g,T,x,y,w,o={}){g.fill(x,y,w,4,T.element);for(let j=0;j<4;j++)g.put(x,y+j,'┃',o.insert?T.success:T.accent);
  if(o.insert){const e=g.put(x+3,y+1,cut('Now make Ctrl+D scroll half a page',w-6),T.text);g.put(e,y+1,' ',T.bg,T.text)}
  else g.put(x+3,y+1,cut('Reply to claude…',w-6),T.subtle);
  g.segs(x+3,y+2,w>40?[['opus',T.accent],[' · high · ',T.subtle],['plan',T.info]]:[['opus',T.accent],[' · plan',T.subtle]]);
  if(w>54)g.right(x+w-2,y+2,[['⏎',T.muted],[' send  ',T.subtle],['/',T.muted],[' commands',T.subtle]])}

function drawAgent(g,T,r,bg,o={}){
  const maxw=o.max||104,w=Math.min(r.w-4,maxw),x=r.x+Math.floor((r.w-w)/2),L=[];
  const add=(h,fn)=>L.push([h,fn]);
  const user=(txt,time)=>{const ls=wrap(txt,w-5);add(ls.length+2,y=>{g.fill(x,y,w,ls.length+2,T.raised);for(let j=0;j<ls.length+2;j++)g.put(x,y+j,'┃',T.info);
      ls.forEach((l,j)=>g.put(x+3,y+1+j,l,T.text));if(w>50)g.right(x+w-2,y,[[time,T.subtle]])});add(1,()=>{})};
  const line=(s,right)=>add(1,y=>{g.segs(x+1,y,s);if(right&&w>44)g.right(x+w-1,y,right)});
  const para=segsText=>{for(const l of wrap(segsText,w-2))add(1,y=>{let cx=x+1;l.split(/(`[^`]*`)/).forEach(p=>{cx=p[0]==='`'?g.put(cx,y,p.slice(1,-1),T.accent):g.put(cx,y,p,T.text)})})};
  const gap=()=>add(1,()=>{});
  user('The tab bar should show which agent is waiting for me.','13:47');
  line([['✓ ',T.success],['Edited ',T.muted],['src/ui/TabBar.tsx',T.text]],[['+18',T.success],[' −4',T.error]]);gap();
  para('Tabs now show a `▲` when an agent has a question or needs permission.');gap();
  user('Add vim modes. Start in normal, and make i focus the composer.','14:02');
  line([['  Thought for 6s',T.subtle,'i']]);
  line([['✓ ',T.success],['Read ',T.muted],['src/keyboard/dispatch.ts',T.text]],[['140 lines',T.subtle]]);
  line([['✓ ',T.success],['Searched ',T.muted],['"isTextKeySpec"',T.text]],[['3 matches',T.subtle]]);
  line([['✓ ',T.success],['Edited ',T.muted],['2 files',T.text]],[['+42',T.success],[' −7',T.error]]);gap();
  para('Every view now starts in Normal mode. `i` moves to the composer and `Esc` returns, and unmapped keys do nothing instead of typing.');gap();
  if(o.permission){add(o.narrow?6:5,y=>{const h=o.narrow?6:5;g.fill(x,y,w,h,T.warnBg);for(let j=0;j<h;j++)g.put(x,y+j,'┃',T.warning);
      g.segs(x+3,y+1,[['▲ ',T.warning],['claude wants to run',T.text]]);g.put(x+3,y+2,'bun test keyboard',T.accent,null,'b');
      const by=y+(o.narrow?4:3);let bx=g.put(x+3,by,' y Allow ',T.bg,T.success,'b');bx=g.put(bx+2,by,' n Deny ',T.text,T.element);if(w>46)g.put(bx+2,by,' a Always ',T.text,T.element)});gap()}
  else{line([[spin()+' ',T.info],['Running ',T.muted],['bun test keyboard',T.text]],[['0:14',T.subtle]]);gap()}
  let y=r.y+r.h-5;const top=r.y+1;
  g.within({x:r.x,y:top,w:r.w,h:Math.max(0,r.h-6)},()=>{for(const[h,fn]of L.reverse()){y-=h;fn(y);if(y<top)break}});
  g.within(r,()=>composer(g,T,x,r.y+r.h-5,w,o))}

const DIFF=[['@','@@ -12,9 +12,12 @@ export function dispatch'],[' ','const mode = useMode();'],['-','if (inComposer && !c.inComposer) {'],['-','  return false;'],['+','if (mode === "insert") {'],['+','  return c.inInsert ?? false;'],['+','}'],['+','if (mode === "terminal") {'],['+','  return c.id === "mode.leave";'],[' ','}'],[' ',''],[' ','const hit = c.keys.some((spec) =>'],[' ','  matchKey(k, spec));'],['@','@@ -48,4 +51,6 @@ export function runCommand'],[' ','const cmd = find(id);'],['+','pushCount(cmd, count);'],['+','clearPending();'],[' ','return cmd?.run(ctx);']];
function code(g,T,x,y,s,max){const kw=/^(const|if|return|export|function|false|true)$/;let cx=x;for(const p of cut(s,max).split(/("[^"]*"|\b\w+\b)/)){if(!p)continue;cx=g.put(cx,y,p,p[0]==='"'?T.success:kw.test(p)?T.accent:/^\w/.test(p)?T.text:T.muted)}}
function drawDiff(g,T,r,bg){g.within(r,()=>{let y=r.y+1;const x=r.x+2;
  g.segs(x,y,[['src/keyboard/',T.subtle],['dispatch.ts',T.text,'b']]);g.right(r.x+r.w-2,y,[['+9',T.success],[' −2',T.error]]);y+=1;
  g.segs(x,y,[['1 of 4',T.muted],['  vs main',T.subtle]]);y+=2;let o=12,n=12;
  DIFF.forEach(([k,s],i)=>{if(y>=r.y+r.h-1)return;if(k==='@'){g.fill(r.x,y,r.w,1,T.element);g.put(x,y,cut(s,r.w-4),T.info);o=n=i?51:12;y++;return}
    const b=k==='+'?T.add:k==='-'?T.del:null;if(b)g.fill(r.x,y,r.w,1,b);if(i===4)g.put(r.x,y,'▌',T.accent);
    g.put(x,y,String(k==='+'?n:o).padStart(3),T.subtle);g.put(x+4,y,k,k==='+'?T.success:T.error);code(g,T,x+6,y,s,r.w-9);if(k!=='+')o++;if(k!=='-')n++;y++});
  y++;if(y<r.y+r.h-5){g.put(x,y++,'Other files',T.muted,null,'b');for(const[a,f,p,m]of[['M','src/keyboard/keys.ts','+21','−3'],['A','src/keyboard/modes.ts','+58',''],['M','test/dispatch.test.ts','+34','−1']]){g.segs(x,y,[[a+' ',a==='A'?T.success:T.warning],[cut(f,r.w-16),T.muted]]);g.right(r.x+r.w-2,y++,[[p,T.success],[m?' '+m:'',T.error]])}}
})}
function drawPR(g,T,r){g.within(r,()=>{const w=Math.min(r.w-4,100),x=r.x+Math.floor((r.w-w)/2);let y=r.y+1;
  y++;g.segs(x,y++,[['Add vim modes and leader menu',T.text,'b'],['  #12',T.subtle]]);
  let cx=g.put(x,y,' Open ',T.bg,T.success,'b');g.segs(cx+2,y,[['vim-keys',T.accent],[' → main',T.muted]]);g.right(x+w,y,[['+122',T.success],[' −11',T.error]]);y+=3;
  const two=w>74,cw=two?Math.floor((w-4)/2):w;let y1=y;
  g.put(x,y1++,'Checks',T.muted,null,'b');for(const[s,n,t]of[['fail','test (macos)','1m 08s'],['work','test (ubuntu)','0m 41s'],['done','typecheck','0m 12s'],['done','lint','0m 09s']]){const[gl,c]=s==='done'?['✓',T.success]:state(T,s);if(s==='fail'){g.fill(x,y1,cw,1,T.element);g.put(x,y1,'▌',T.accent)}g.segs(x+2,y1,[[gl+' ',c],[n,T.text]]);g.right(x+cw-1,y1++,[[t,T.subtle]])}
  let x2=two?x+cw+4:x,y2=two?y:y1+1;g.put(x2,y2++,'Review',T.muted,null,'b');g.segs(x2+2,y2++,[['● ',T.warning],['Changes requested',T.text]]);g.segs(x2+2,y2++,[['✓ ',T.success],['No conflicts with main',T.text]]);
  y=Math.max(y1,y2)+2;g.put(x,y++,'Conversation',T.muted,null,'b');
  for(const[who,when,txt]of[['inhesrom','2h','Terminal mode needs a way out that does not steal Esc from nvim.'],['claude','1h','Changed it to Ctrl+\\ then Ctrl+N, the same as Neovim.']]){const ls=wrap(txt,w-5);g.fill(x,y,w,ls.length+2,T.raised);for(let j=0;j<ls.length+2;j++)g.put(x,y+j,'┃',who==='claude'?T.accent:T.info);g.segs(x+3,y,[[who,T.text,'b'],['  '+when,T.subtle]]);ls.forEach((l,j)=>g.put(x+3,y+1+j,l,T.muted));y+=ls.length+3}
})}
function drawTerm(g,T,r){g.within(r,()=>{let y=r.y+1;const x=r.x+2;const p=c=>[['vim-keys',T.info,'b'],[' ❯ ',T.success],[c,T.text]];
  const rows=[p('bun test keyboard'),[['bun test v1.4.2',T.subtle]],[],[['test/dispatch.test.ts:',T.text,'b']],[['✓ ',T.success],['starts in normal mode',T.muted],[' [1.20ms]',T.subtle]],[['✓ ',T.success],['i enters insert, esc leaves',T.muted],[' [0.84ms]',T.subtle]],[['✓ ',T.success],['terminal keeps every key but the exit',T.muted],[' [0.61ms]',T.subtle]],[['✗ ',T.error],['3gt jumps to the third tab',T.text],[' [2.03ms]',T.subtle]],[],[['  Expected: ',T.muted],['3',T.success]],[['  Received: ',T.muted],['1',T.error]],[],[[' 3 pass',T.success]],[[' 1 fail',T.error]],[],p('git status -sb'),[['## ',T.muted],['vim-keys',T.success],['...',T.muted],['origin/vim-keys',T.error],[' [ahead 2]',T.muted]],[[' M ',T.error],['src/keyboard/dispatch.ts',T.text]],[['?? ',T.error],['src/keyboard/modes.ts',T.text]],[],p('')];
  for(const s of rows){const e=g.segs(x,y,s);if(s===rows.at(-1))g.put(e,y,' ',T.bg,T.term);y++}})}

// ---------- overlays ----------
function shade(g,T){for(const c of g.c){c.fg=mix(c.fg,T.back,.55);c.bg=mix(c.bg,T.back,.4)}}
function panel(g,T,w,h,title,yy){w=Math.min(w,g.w-4);const x=Math.floor((g.w-w)/2),y=yy??Math.max(1,Math.floor((g.h-h)/2.4));g.fill(x,y,w,h,T.raised);g.put(x+3,y+1,title,T.text,null,'b');g.right(x+w-3,y+1,[['esc',T.subtle]]);return{x,y,w,h}}
function popup(g,T){const K=[['w','windows',1],['a','agent',1],['s','search',1],['g','git',1],['t','terminal',0],['r','file tree',0],['h','hosts',1],['␣','jump to anything',0],['x','close tab',0],['z','zoom split',0],['c','colours',0],['?','all keys',0]];
  const cols=g.w>110?4:g.w>70?3:2,rows=Math.ceil(K.length/cols),h=rows+4,y=g.h-h-1;g.fill(0,y,g.w,h,T.raised);g.segs(3,y+1,[['Space',T.accent,'b'],['  waiting for a key',T.subtle]]);g.right(g.w-3,y+1,[['esc',T.muted],[' cancel',T.subtle]]);
  const cw=Math.floor((g.w-6)/cols);K.forEach(([k,n,m],i)=>{const cx=3+Math.floor(i/rows)*cw,cy=y+3+i%rows;g.segs(cx,cy,[[k,T.accent,'b'],['  ',T.text],[n,m?T.info:T.text],[m?' …':'',T.subtle]])})}
function picker(g,T){shade(g,T);const p=panel(g,T,78,15,'Jump to');const x=p.x+3,w=p.w-6;g.fill(x,p.y+3,w,1,T.element);g.put(g.segs(x+1,p.y+3,[['❯ ',T.accent],['key',T.text]]),p.y+3,' ',T.bg,T.text);
  const R=[['work','claude','vaseo / vim-','key','s','agent'],['term','zsh','vaseo / vim-','key','s','terminal'],['file','dispatch.ts','src/','key','board/','file'],['file','keys.ts','src/','key','board/','file'],['pr','Add vim modes and leader menu','#12 vim-','key','s','pull request'],['ask','codex','dev-config / ','key','map-docs','agent']];
  R.forEach(([k,n,a,b,c,kind],i)=>{const y=p.y+5+i;if(!i){g.fill(p.x+1,y,p.w-2,1,T.accentBg);g.put(p.x+1,y,'▌',T.accent)}const[gl,col]=k==='file'?['≡',T.muted]:tabGlyph(T,k);g.segs(x,y,[[gl+' ',col],[cut(n,24).padEnd(26),T.text]]);if(w>60)g.segs(x+30,y,[[a,T.subtle],[b,T.accent,'b'],[c,T.subtle]]);g.right(x+w,y,[[kind,T.subtle]])});
  g.segs(x,p.y+13,[['⏎',T.muted],[' open  ',T.subtle],['Ctrl+V',T.muted],[' in split  ',T.subtle],['Ctrl+J/K',T.muted],[' move',T.subtle]])}
function worktree(g,T){shade(g,T);const p=panel(g,T,72,20,'New worktree');const x=p.x+3,w=p.w-6;let y=p.y+3;
  for(const[l,v,on]of[['Host','mac-mini'],['Project','vaseo'],['From','main'],['Branch','diff-hunks',1],['Agent','claude · opus · high'],['Agent mode','plan']]){if(on){g.fill(p.x+1,y,p.w-2,1,T.element);g.put(p.x+1,y,'▌',T.accent)}g.put(x,y,l,on?T.text:T.muted);const e=g.put(x+14,y,cut(v,w-18),on?T.text:T.muted,null,on?'b':'');if(on)g.put(e,y,' ',T.bg,T.success);else g.put(x+w-1,y,'›',T.subtle);y++}
  y++;g.put(x,y++,'First message',T.muted);g.fill(x,y,w,4,T.element);for(let j=0;j<4;j++)g.put(x,y+j,'┃',T.accent);wrap('Add ]c and [c to move between hunks, and let a count repeat them.',w-6).slice(0,3).forEach((l,j)=>g.put(x+3,y+1+j,l,T.text));y+=5;
  const e=g.put(x,y,' Create ',T.bg,T.accent,'b');if(w>50)g.segs(e+3,y,[['Ctrl+⏎',T.muted],['  runs the setup script, then starts claude',T.subtle]])}

// ---------- frames ----------
const MODE={n:['NORMAL','info'],i:['INSERT','success'],t:['TERMINAL','term'],l:['SPACE','accent']};
function status(g,T,y,x0,x1,mode,bg,o={}){g.fill(x0,y,x1-x0,1,bg);const[m,c]=MODE[mode];let x=g.put(x0,y,` ${m} `,T.bg,T[c],'b');const w=x1-x0;
  x=g.segs(x+2,y,[['vim-keys',T.text]]);if(w>60)x=g.segs(x+2,y,[['+122',T.success],[' −11',T.error]]);if(w>76)x=g.segs(x+2,y,[['PR 12 ',T.muted],['✗',T.error]]);
  if(w>92)g.segs(x+3,y,[['▲ 1',T.warning],[' waiting',T.muted]]);
  g.right(x1-1,y,w>100?[['▰▰▰',T.accent],['▱▱▱▱▱',T.subtle],[' 38%',T.muted],['   mac-mini ',T.subtle],['●',T.success]]:[['38% ',T.muted],['●',T.success]])}
function tabbar(g,T,r,active,bg,focused=true){g.within(r,()=>{let x=r.x;TABS.forEach(([k,n],i)=>{const on=i===active,[gl,c]=tabGlyph(T,k),w=len(n)+6;if(on)g.fill(x,r.y,w,1,bg);if(on)g.put(x,r.y,'▌',focused?T.accent:T.subtle);g.put(x+2,r.y,gl,on?c:T.subtle);g.put(x+4,r.y,n,on?T.text:T.subtle,null,on&&focused?'b':'');x+=w});g.put(x+1,r.y,'+',T.subtle)})}
const PANE={agent:drawAgent,diff:drawDiff,pr:drawPR,term:drawTerm};

function frame(g,T){
  const s=screen,W=g.w,H=g.h,mode=s===6?'t':s===3?'l':s===7?'i':'n';
  const main=s===5?'pr':s===6?'term':'agent',act={agent:0,term:1,pr:3}[main],split=s===2,ask=s===1;
  if(variant==='A'){const sw=W>90?27:22,y=H-1;g.fill(0,0,W,H,T.panel);drawWorkspaces(g,T,{x:0,y:0,w:sw,h:H-1});
    const r={x:sw,y:1,w:W-sw,h:H-2};g.fill(sw,1,r.w,r.h,T.bg);
    if(split){const a=Math.floor(r.w*.5);g.fill(sw+a,1,r.w-a,r.h,T.dim);tabbar(g,T,{x:sw,y:0,w:a,h:1},0,T.bg);g.within({x:sw+a,y:0,w:r.w-a,h:1},()=>{g.fill(sw+a,0,14,1,T.dim);g.segs(sw+a+2,0,[['± ',T.success],['changes',T.muted]])});
      drawAgent(g,T,{...r,w:a},T.bg);drawDiff(g,T,{...r,x:sw+a,w:r.w-a})}
    else{tabbar(g,T,{x:sw,y:0,w:r.w,h:1},act,T.bg);PANE[main](g,T,r,T.bg,{permission:ask})}
    status(g,T,y,0,W,mode,T.element)}
  else if(variant==='B'){g.fill(0,0,W,H,T.back);const sw=W>90?27:22;g.fill(1,1,sw,H-4,T.panel);drawWorkspaces(g,T,{x:1,y:1,w:sw,h:H-4});
    const x=sw+3,w=W-x-1,h=H-4,card=(cx,cw,kind,tab,foc)=>{g.fill(cx,1,cw,h,foc?T.bg:T.dim);g.fill(cx,1,cw,1,foc?T.element:T.panel);
      if(tab==null)g.segs(cx+2,1,[['± ',T.success],['changes',T.muted]]);else tabbar(g,T,{x:cx,y:1,w:cw,h:1},tab,T.bg,foc);PANE[kind](g,T,{x:cx,y:2,w:cw,h:h-1},T.bg,{permission:ask})};
    if(split){const a=Math.floor((w-2)*.5);card(x,a,'agent',0,true);card(x+a+2,w-a-2,'diff',null,false)}else card(x,w,main,act,true);
    status(g,T,H-2,1,W-1,mode,T.panel)}
  else{g.fill(0,0,W,H,T.bg);g.fill(0,0,5,H,T.panel);let y=1;for(const[,ws]of GROUPS){for(const[st,n]of ws){const[gl,c]=state(T,st);if(n==='vim-keys'){g.fill(0,y,5,1,T.element);g.put(0,y,'▌',T.accent)}g.put(2,y++,gl,c)}y++}
    const r={x:5,y:3,w:W-5,h:H-5};g.segs(8,1,[['vaseo',T.subtle],[' / ',T.subtle],['vim-keys',T.text,'b']]);
    let tw=TABS.reduce((n,t)=>n+len(t[1])+6,0);if(W-tw>40)tabbar(g,T,{x:W-tw-4,y:1,w:tw+3,h:1},act,T.element);
    if(split){const a=Math.floor(r.w*.52);drawAgent(g,T,{...r,w:a},T.bg);g.fill(5+a,3,r.w-a,r.h,T.dim);drawDiff(g,T,{...r,x:5+a,w:r.w-a})}else PANE[main](g,T,r,T.bg,{permission:ask,max:84});
    status(g,T,H-1,5,W,mode,T.bg)}
  if(s===3)popup(g,T);if(s===4)picker(g,T);if(s===7)worktree(g,T)}

function phone(g,T){const W=g.w,H=g.h,k=H-2;const B=variant==='B',C=variant==='C';g.fill(0,0,W,H,B?T.back:T.bg);
  if(C){g.segs(2,1,[['vim-keys',T.text,'b']]);g.right(W-2,1,[['▲ 1',T.warning]]);let x=2;TABS.forEach(([t,n],i)=>{const[gl,c]=tabGlyph(T,t);x=g.segs(x,2,[[gl+' ',i?T.subtle:c],[i?'':n,T.muted]])+2})}
  else{g.fill(0,0,W,2,T.panel);g.segs(2,0,[['≡  ',T.accent,'b'],['vim-keys',T.text,'b']]);g.right(W-2,0,[['▲ 1',T.warning]]);tabbar(g,T,{x:0,y:1,w:W,h:1},0,T.bg)}
  const top=C?3:2,r=B?{x:1,y:3,w:W-2,h:k-5}:{x:0,y:top,w:W,h:k-top-1};if(B)g.fill(r.x,r.y,r.w,r.h,T.bg);drawAgent(g,T,r,T.bg,{permission:true,narrow:true});
  status(g,T,k-1,0,W,'n',B?T.back:T.element);g.fill(0,k,W,2,T.panel);const keys=['Esc','Ctrl','Spc','Tab','↑','↓',':'];const cw=W/keys.length;keys.forEach((n,i)=>{const a=Math.round(i*cw),b=Math.round((i+1)*cw)-1;g.fill(a,k,b-a,2,T.element);g.put(a+Math.floor((b-a-len(n))/2),k,n,n==='Spc'?T.accent:T.text,null,'b')})}

// ---------- painting ----------
const cv=document.getElementById('c'),cx=cv.getContext('2d');
function paint(){const T=tokens(theme),st=document.getElementById('stage'),aw=st.clientWidth,ah=st.clientHeight,small=aw<640,isPhone=screen===8||small;
  const fs=small?12.5:aw>1700?16:14;cx.font=`${fs}px ${FONT}`;const cw=cx.measureText('M').width,ch=Math.round(fs*1.36);
  let W=Math.floor(aw/cw),H=Math.floor(ah/ch);if(isPhone&&!small){W=48;H=Math.min(H,46)}
  const g=new Grid(W,H,T.bg);isPhone?phone(g,T):frame(g,T);
  const d=devicePixelRatio||1;cv.width=Math.round(W*cw*d);cv.height=H*ch*d;cv.style.width=W*cw+'px';cv.style.height=H*ch+'px';cx.setTransform(d,0,0,d,0,0);cx.textBaseline='middle';
  document.body.style.background=isPhone&&!small?mix(T.back,'#000000',.3):(variant==='A'?T.panel:variant==='B'?T.back:T.bg);
  for(let y=0;y<H;y++)for(let x=0;x<W;){const b=g.c[y*W+x].bg;let e=x+1;while(e<W&&g.c[y*W+e].bg===b)e++;const l=Math.floor(x*cw*d)/d,rr=Math.ceil(e*cw*d)/d;cx.fillStyle=b;cx.fillRect(l,y*ch,rr-l,ch);x=e}
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const c=g.c[y*W+x];if(c.ch===' ')continue;cx.fillStyle=c.fg;const X=x*cw,Y=y*ch;
    if(c.ch==='▌'){cx.fillRect(X,Y,cw/2,ch);continue}if(c.ch==='┃'){cx.fillRect(X+cw*.32,Y,Math.max(2,cw*.3),ch);continue}
    if(c.ch==='▰'||c.ch==='▱'){cx.fillRect(X+.5,Y+ch*.36,cw-1.5,ch*.28);continue}
    cx.font=`${c.i?'italic ':''}${c.b?'700 ':''}${fs}px ${FONT}`;const m=cx.measureText(c.ch).width;cx.fillText(c.ch,m>cw*1.02?X+(cw-m)/2:X,Y+ch/2+.5)}}
const $=id=>document.getElementById(id);
SCREENS.forEach((n,i)=>$('screen').add(new Option(`${i+1}. ${n}`,i+1)));THEMES.forEach(t=>$('theme').add(new Option(t.label,t.name)));
function sync(){$('vname').textContent=`${variant} ${VARIANTS[variant]}`;$('screen').value=screen;$('theme').value=theme.name;try{history.replaceState(null,'',`?variant=${variant}&screen=${screen}&theme=${theme.name}`)}catch{}paint()}
const cyc=d=>{const k=Object.keys(VARIANTS);variant=k[(k.indexOf(variant)+d+k.length)%k.length];sync()};
$('prev').onclick=()=>cyc(-1);$('next').onclick=()=>cyc(1);$('screen').onchange=e=>{screen=+e.target.value;e.target.blur();sync()};$('theme').onchange=e=>{theme=THEMES.find(t=>t.name===e.target.value);e.target.blur();sync()};
addEventListener('keydown',e=>{if(e.target.tagName==='SELECT'||e.metaKey||e.ctrlKey)return;if(e.key==='ArrowRight')cyc(1);else if(e.key==='ArrowLeft')cyc(-1);else if(/^[1-8]$/.test(e.key)){screen=+e.key;sync()}else if(e.key==='t'||e.key==='T'){const i=THEMES.indexOf(theme);theme=THEMES[(i+(e.key==='t'?1:-1)+THEMES.length)%THEMES.length];sync()}});
addEventListener('resize',paint);sync();
if(!matchMedia('(prefers-reduced-motion: reduce)').matches)setInterval(()=>{tick++;paint()},120);
