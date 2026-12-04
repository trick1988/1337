{
'use strict';
/* =========================================================
   Trick2 – klickbarer Prototyp (alle Daten sind Beispieldaten, nur im Browser)
   ========================================================= */

/* ---------- Hilfsfunktionen ---------- */
const $=(s,r=document)=>r.querySelector(s);
const $$=(s,r=document)=>[...r.querySelectorAll(s)];
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let _n=1000;const uid=p=>p+(++_n);
const pad=n=>String(n).padStart(2,'0');
const ymd=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const pd=s=>{const[y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d)};
const addD=(d,n)=>{const x=new Date(d);x.setDate(x.getDate()+n);return x};
const NOW=new Date();
const TD=new Date(NOW.getFullYear(),NOW.getMonth(),NOW.getDate());
const T=ymd(TD);
const dIn=n=>ymd(addD(TD,n));
const wd=n=>{let d=new Date(TD),c=0;while(c<n){d=addD(d,1);if(d.getDay()%6)c++}return ymd(d)};
const DOW=['So','Mo','Di','Mi','Do','Fr','Sa'];
const fd=s=>{if(!s)return '–';const d=pd(s);return `${pad(d.getDate())}.${pad(d.getMonth()+1)}.${d.getFullYear()}`};
const fdw=s=>DOW[pd(s).getDay()]+' '+fd(s);
const hm=h=>{const m=Math.round(h*60);return pad(Math.floor(m/60))+':'+pad(m%60)};
const toH=s=>{const[a,b]=String(s||'0:0').split(':').map(Number);return a+(b||0)/60};
const nowH=()=>{const d=new Date();return d.getHours()+d.getMinutes()/60};
const nowHM=()=>hm(nowH());
const chf=n=>{const[i,f]=Math.abs(n).toFixed(2).split('.');return (n<0?'−':'')+'Fr. '+i.replace(/\B(?=(\d{3})+(?!\d))/g,'’')+'.'+f};
const num=n=>String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g,'’');
const daysTo=s=>Math.round((pd(s)-TD)/864e5);
const first=n=>String(n).split(' ')[0];
const ini=n=>String(n).split(' ').map(x=>x[0]).join('').slice(0,2).toUpperCase();

/* ---------- Icons ---------- */
const IC={
 home:'M3.5 11 12 4l8.5 7M6 9.5V20h12V9.5M10 20v-5h4v5',
 planung:'M4 6h16v14H4zM4 10.5h16M8.5 3.5v4M15.5 3.5v4M8 14h3M8 17h6',
 monitoring:'M3 6h11v14H3zM3 12.5h6V20M9 6v3.5M18 3.2a2.6 2.6 0 0 1 2.6 2.6c0 2.1-2.6 4.6-2.6 4.6s-2.6-2.5-2.6-4.6A2.6 2.6 0 0 1 18 3.2zM18 10.4V20',
 kunden:'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5M16 4.3a3.3 3.3 0 0 1 0 6.4M18 14.6c2 .8 3.2 2.6 3.5 5.4',
 lager:'M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5zM3.5 7.5 12 12l8.5-4.5M12 12v9M7.8 5.2l8.4 4.6',
 buchhaltung:'M6 3h9l4 4v14H6zM14.5 3v4.5H19M9 12h7M9 15.5h7M9 8.5h3',
 zeit:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3.5 2.2',
 fahrzeuge:'M2.5 6.5h11.5v10H2.5zM14 9.5h4l3.5 3.6v3.4H14M6.5 19.3a2.1 2.1 0 1 0 0-4.2 2.1 2.1 0 0 0 0 4.2zM17.5 19.3a2.1 2.1 0 1 0 0-4.2 2.1 2.1 0 0 0 0 4.2z',
 maschinen:'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z',
 personal:'M3 5h18v14H3zM8.5 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5.5 16c.5-1.6 1.6-2.5 3-2.5s2.5.9 3 2.5M14 9h4.5M14 12.5h4.5',
 chat:'M4 5h16v11H9.5L4 20.5zM8 9.5h8M8 12.5h5',
 verwaltung:'M12 3l7.5 3v5.5c0 4.5-3.2 8-7.5 9.5-4.3-1.5-7.5-5-7.5-9.5V6zM9 12l2.2 2.2L15.5 10',
 superadmin:'M12 3 2.5 8 12 13l9.5-5zM2.5 12.3 12 17.3l9.5-5M2.5 16.3 12 21.3l9.5-5',
 plus:'M12 5v14M5 12h14',minus:'M5 12h14',back:'M15 5l-7 7 7 7',chev:'M9 5l7 7-7 7',
 up:'M12 16V4M7 9l5-5 5 5M4 15v5h16v-5',search:'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20.5 20.5 16 16',
 x:'M6 6l12 12M18 6 6 18',cursor:'M5 3.5 19 10l-6.2 1.8L10.5 18z',poly:'M5 8l7-4.5 7 5-2.2 10H7.2z',
 fit:'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
 route:'M6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 18h8.5a3 3 0 0 0 0-6h-9a3 3 0 0 1 0-6H16',
 phone:'M5 4h3.8l1.9 4.8-2.4 1.5a10.5 10.5 0 0 0 5.4 5.4l1.5-2.4 4.8 1.9V19a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1z',
 mail:'M3 6h18v12H3zM3.5 6.5l8.5 6 8.5-6',out:'M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10',
 trash:'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',check:'M5 12.5l4.5 4.5L19 7',send:'M4 12 20 4l-4 16-4-6.5zM12 13.5 20 4',
 swap:'M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7',users:'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5M16 4.3a3.3 3.3 0 0 1 0 6.4M18 14.6c2 .8 3.2 2.6 3.5 5.4',
 file:'M6 3h9l4 4v14H6zM14.5 3v4.5H19',link:'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
 lock:'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3'
};
const ic=(n,s=20)=>`<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true"><path d="${IC[n]||IC.file}"/></svg>`;
const mark=(cls='mark')=>`<svg class="${cls}" viewBox="0 0 327 377" aria-hidden="true"><use href="#lg"/></svg>`;
const brand=()=>`<span class="brand">${mark()}Trick2</span>`;

/* ---------- Module & Rechte ---------- */
const MODS=[
 {id:'planung',n:'Einsatzplanung',d:'Routenplaner, Termine, Aufträge'},
 {id:'monitoring',n:'Monitoring & Karten',d:'Gebäudepläne, Fallen, Flächen'},
 {id:'kunden',n:'Kunden',d:'Rechnungsnehmer, Einsatzorte, Kontakte'},
 {id:'lager',n:'Lagerverwaltung',d:'Bestand, Mindestmengen, Buchungen'},
 {id:'buchhaltung',n:'Buchhaltung',d:'Offerten, Rechnungen, Schnittstellen'},
 {id:'zeit',n:'Zeiterfassung',d:'Stempeln, Wochenübersicht'},
 {id:'fahrzeuge',n:'Fahrzeuge',d:'Flotte, MFK, Fahrzeugausweise'},
 {id:'maschinen',n:'Maschinen',d:'Geräte, Wartung, Standort'},
 {id:'personal',n:'Mitarbeiterbereich',d:'Ausweise, Auszüge, Verträge'},
 {id:'chat',n:'Nachrichten',d:'Direkt, Gruppen, Firmenchat'}
];
const MOD=Object.fromEntries(MODS.map(m=>[m.id,m]));
MOD.verwaltung={id:'verwaltung',n:'Verwaltung',d:'Benutzer, Rechte, Lizenzen'};
MOD.superadmin={id:'superadmin',n:'Superadmin',d:'Firmen, Abos, Preise, Protokoll'};
MOD.home={id:'home',n:'Übersicht'};
const ALLW=Object.fromEntries(MODS.map(m=>[m.id,'w']));
const PRE={
 dispo:{planung:'w',monitoring:'w',kunden:'w',lager:'w',buchhaltung:'w',zeit:'w',fahrzeuge:'w',maschinen:'r',personal:'w',chat:'w'},
 tech:{planung:'r',monitoring:'w',kunden:'r',lager:'r',zeit:'w',fahrzeuge:'r',maschinen:'r',personal:'w',chat:'w'},
 sec:{planung:'r',monitoring:'r',zeit:'w',personal:'w',chat:'w'},
 buch:{buchhaltung:'w',kunden:'w',lager:'r',zeit:'w',personal:'w',chat:'w'}
};
const PRE_N={dispo:'Disposition',tech:'Aussendienst',sec:'Security',buch:'Buchhaltung',none:'Keine (einzeln vergeben)'};

/* ---------- Artikel für Pläne ---------- */
const ARTS=[
 {k:'KBK',n:'Köderbox klein',s:'sq',z:7},{k:'KBM',n:'Köderbox mittel',s:'sq',z:8.5},{k:'KBG',n:'Köderbox gross',s:'sq',z:10},
 {k:'TF',n:'Tunnelfalle',s:'tri',z:8.5},{k:'TRK',n:'T-Rex klein',s:'ci',z:7},{k:'TRG',n:'T-Rex gross',s:'ci',z:9.5},
 {k:'IM',n:'Insektenmonitor',s:'dia',z:8.5},{k:'KP',n:'Kontrollpunkt',s:'ring',z:8.5}
];
const art=k=>ARTS.find(a=>a.k===k)||{k,n:k,s:'sq',z:8};
const PST={ok:{n:'In Ordnung',c:'#0e2a42',b:'ok'},faellig:{n:'Kontrolle fällig',c:'#a86a0c',b:'warn'},befall:{n:'Befall',c:'#c8261b',b:'bad'}};
const AREA_C=['#1f63c4','#d6127e','#137044','#a86a0c','#0e2a42'];
const TYPES=['Kontrolle','Bekämpfung','Erstbegehung','Besichtigung / Offerte','Montage','Notfall','Objektschutz','Patrouille'];
const DUR=[.5,.75,1,1.5,2,2.5,3,4,6,8];

/* ---------- Beispieldaten ---------- */
const COLS=['#0e2a42','#1f63c4','#137044','#a86a0c','#b8136c','#4b5d70','#0f6f80'];
let ci=0;
const mailOf=(n,dom)=>n.toLowerCase().replace(/ä/g,'ae').replace(/ö/g,'oe').replace(/ü/g,'ue').replace(/\s+/g,'.')+'@'+dom;
const mkU=(id,t,name,role,title,mods,dom,o={})=>({id,t,name,role,title,mods:{...mods},email:mailOf(name,dom),active:true,field:false,col:COLS[ci++%COLS.length],...o});
const SUPER={id:'sa',t:null,name:'Trick2 Inhaber',role:'super',title:'Softwareinhaber',email:'inhaber@trick2.ch',col:'#ff6a13'};

const DB={sys:{price:40},audit:[]};
DB.tenants=[
 {id:'t1',name:'Muster Schädlingsbekämpfung AG',branche:'Schädlingsbekämpfung',addr:'Tössfeldstrasse 30, 8406 Winterthur',lic:10,until:dIn(212),status:'aktiv',since:'2025-07-01',mods:MODS.map(m=>m.id),docs:['Betreibungsregisterauszug','Strafregisterauszug','Führerausweis','Fachbewilligung','Arbeitsvertrag']},
 {id:'t2',name:'Alpen Security GmbH',branche:'Sicherheitsdienst',addr:'Hafenstrasse 12, 8280 Kreuzlingen',lic:25,until:dIn(95),status:'aktiv',since:'2026-01-15',mods:MODS.map(m=>m.id).filter(m=>m!=='maschinen'),docs:['Betreibungsregisterauszug','Strafregisterauszug','Führerausweis','Bewilligung Sicherheitsdienst','Arbeitsvertrag']},
 {id:'t3',name:'Gemeinde Seeberg, Werkhof',branche:'Gemeindeverwaltung',addr:'Werkhofweg 2, 8590 Seeberg',lic:18,used:14,until:dIn(300),status:'aktiv',since:'2026-03-01',mods:MODS.map(m=>m.id),docs:[]},
 {id:'t4',name:'Hauswartung Zürcher GmbH',branche:'Hauswartung',addr:'Limmatstrasse 50, 8005 Zürich',lic:6,used:4,until:dIn(12),status:'test',since:dIn(-18),mods:MODS.map(m=>m.id),docs:[]},
 {id:'t5',name:'Clean & Care AG',branche:'Reinigung',addr:'Bernstrasse 8, 3000 Bern',lic:12,used:12,until:dIn(-9),status:'gesperrt',since:'2025-11-20',mods:MODS.map(m=>m.id),docs:[]}
];
DB.users=[
 mkU('u1','t1','Daniel Frei','admin','Geschäftsführer',ALLW,'muster-sb.ch',{field:true}),
 mkU('u2','t1','Sandra Keller','user','Disposition',PRE.dispo,'muster-sb.ch'),
 mkU('u3','t1','Luca Meier','user','Schädlingsbekämpfer',PRE.tech,'muster-sb.ch',{field:true}),
 mkU('u4','t1','Aylin Demir','user','Schädlingsbekämpferin',PRE.tech,'muster-sb.ch',{field:true}),
 mkU('u5','t1','Marco Rossi','user','Techniker',PRE.tech,'muster-sb.ch',{field:true}),
 mkU('u6','t1','Jonas Weber','user','Techniker',PRE.tech,'muster-sb.ch',{field:true}),
 mkU('u7','t1','Petra Huber','user','Buchhaltung',PRE.buch,'muster-sb.ch'),
 mkU('s1','t2','Reto Ammann','admin','Geschäftsführer',ALLW,'alpen-security.ch'),
 mkU('s2','t2','Laura Fischer','user','Einsatzleiterin',PRE.dispo,'alpen-security.ch'),
 mkU('s3','t2','Nina Brunner','user','Sicherheitsmitarbeiterin',PRE.sec,'alpen-security.ch',{field:true}),
 mkU('s4','t2','Tim Gerber','user','Sicherheitsmitarbeiter',PRE.sec,'alpen-security.ch',{field:true}),
 mkU('s5','t2','Elias Kunz','user','Sicherheitsmitarbeiter',PRE.sec,'alpen-security.ch',{field:true})
];
const C=(id,t,name,addr,contact,email,phone,type='Firma')=>({id,t,name,addr,contact,email,phone,type});
DB.customers=[
 C('c1','t1','Bäckerei Sonnenberg AG','Bahnhofstrasse 21, 8400 Winterthur','Urs Sonnenberg','info@baeckerei-sonnenberg.ch','052 555 01 21'),
 C('c2','t1','Restaurant Linde','Marktgasse 8, 8400 Winterthur','Mira Gashi','kontakt@linde-winterthur.ch','052 555 01 34'),
 C('c3','t1','Logistik Center Ost AG','Industriestrasse 40, 8404 Winterthur','Stefan Wyss','facility@lco-ag.ch','052 555 01 58'),
 C('c4','t1','Wohnbaugenossenschaft Lindenhof','Lindenweg 3, 8406 Winterthur','Beatrice Moser','verwaltung@wbg-lindenhof.ch','052 555 01 76'),
 C('c5','t1','Hotel Bellevue','Seestrasse 5, 8280 Kreuzlingen','Thomas Egli','reception@bellevue-kreuzlingen.ch','071 555 02 10'),
 C('c6','t1','Metzgerei Brunner','Obergasse 15, 8400 Winterthur','Karin Brunner','info@metzgerei-brunner.ch','052 555 01 92'),
 C('c7','t1','Familie Schneider','Rosenweg 7, 8405 Winterthur','Anna Schneider','anna.schneider@beispiel.ch','079 555 33 18','Privat'),
 C('c8','t1','Kita Sonnenschein','Schulstrasse 2, 8400 Winterthur','Lea Baumann','leitung@kita-sonnenschein.ch','052 555 02 44'),
 C('c9','t1','Garage Huber AG','Zürcherstrasse 120, 8406 Winterthur','Peter Huber','service@garage-huber.ch','052 555 02 63'),
 C('c10','t1','Schulhaus Au','Schulweg 4, 8404 Winterthur','Hauswart Beat Kälin','hauswart.au@schulen-beispiel.ch','052 555 02 81'),
 C('c11','t1','Brauerei Adler AG','Brauereiweg 1, 8400 Winterthur','Simon Graf','technik@brauerei-adler.ch','052 555 02 95'),
 C('c12','t1','Café Central','Marktplatz 1, 8400 Winterthur','Nadine Roth','hallo@cafe-central-beispiel.ch','052 555 03 07'),
 C('k1','t2','Industriepark Seeberg AG','Industriering 1, 8280 Kreuzlingen','Roman Keller','sicherheit@ip-seeberg.ch','071 555 04 11'),
 C('k2','t2','Einkaufszentrum Seepark','Seeparkstrasse 3, 8280 Kreuzlingen','Sabrina Vogt','center@seepark-beispiel.ch','071 555 04 27')
];
const custById=id=>DB.customers.find(c=>c.id===id);
const O=(id,t,nr,c,type,note,status='geplant')=>{const k=custById(c);return {id,t,nr,c,type,note,status,site:k.addr,contact:k.contact,email:k.email,phone:k.phone}};
DB.orders=[
 O('o1','t1','A-2026-0131','c1','Kontrolle','Köderboxen EG und Lager kontrollieren, Protokoll an Herrn Sonnenberg'),
 O('o2','t1','A-2026-0132','c2','Bekämpfung','Schaben in der Küche, Gelköder ausbringen'),
 O('o3','t1','A-2026-0133','c3','Kontrolle','Aussenbereich: 8 grosse Köderboxen'),
 O('o4','t1','A-2026-0134','c5','Erstbegehung','Verdacht Bettwanzen Zimmer 204 und 206'),
 O('o5','t1','A-2026-0135','c4','Bekämpfung','Ratten im Veloraum Haus 7'),
 O('o6','t1','A-2026-0136','c6','Kontrolle','Monatskontrolle Monitoring'),
 O('o7','t1','A-2026-0137','c10','Bekämpfung','Mäuse im Werkraum UG'),
 O('o8','t1','A-2026-0138','c11','Kontrolle','Insektenmonitore Lagerkeller'),
 O('o9','t1','A-2026-0139','c3','Montage','Taubenabwehr Rampe 3 montieren'),
 O('o10','t1','A-2026-0140','c12','Besichtigung / Offerte','Neukunde, Besichtigung Küche und Keller'),
 O('o11','t1','A-2026-0141','c1','Notfall','Befall TF002 im Lager, Nachkontrolle'),
 O('o12','t1','A-2026-0142','c5','Bekämpfung','Wärmebehandlung Zimmer 204'),
 O('o13','t1','A-2026-0143','c10','Kontrolle','Nachkontrolle Mäuse'),
 O('o14','t1','A-2026-0144','c7','Bekämpfung','Mäuse im Keller, Kundin ab 13 Uhr zuhause','offen'),
 O('o15','t1','A-2026-0145','c8','Bekämpfung','Ameisen in der Küche','offen'),
 O('o16','t1','A-2026-0146','c9','Bekämpfung','Ratten im Altpapierlager','offen'),
 O('q1','t2','S-2026-0412','k1','Objektschutz','Tagdienst Industriepark'),
 O('q2','t2','S-2026-0413','k1','Patrouille','Abendpatrouille Sektor B'),
 O('q3','t2','S-2026-0414','k2','Objektschutz','Revierdienst Einkaufszentrum'),
 O('q4','t2','S-2026-0415','k2','Patrouille','Schliessrunde Parkhaus','offen')
];
const A=(o,u,d,s,l)=>({id:uid('ap'),o,u,d,s,l,done:false});
DB.aps=[
 A('o1','u3',T,8,1.5),A('o2','u3',T,10,1),A('o3','u3',T,13.5,2),
 A('o4','u4',T,7.5,1.5),A('o5','u4',T,9.75,2.25),A('o6','u4',T,14,1),
 A('o7','u5',T,8.5,2),A('o8','u5',T,11,1),A('o9','u6',T,13,3),A('o10','u1',T,10,1),
 A('o11','u3',wd(1),8,1),A('o12','u4',wd(1),8,4),A('o13','u5',wd(1),13,1),
 A('q1','s3',T,6,8),A('q2','s4',T,14,6),A('q3','s5',T,8,4)
];
DB.aps.filter(a=>a.d===T&&a.s+a.l<nowH()-.2).forEach(a=>a.done=true);

const pin=(a,code,x,y,dx,dy,st='ok',ago=14,who='Luca Meier')=>({id:uid('pn'),a,code,x,y,dx,dy,st,note:'',last:dIn(-ago),hist:[{d:dIn(-ago),u:who,st}]});
DB.plans=[
 {id:'p1',t:'t1',c:'c1',n:'Bäckerei Sonnenberg, Erdgeschoss',kind:'plan',bg:'floor',w:1200,h:800,sc:.04,upd:dIn(-3),areas:[],pins:[
  pin('KBK','KBK001',60,140,72,0),pin('KBK','KBK002',600,200,-76,0),pin('KBK','KBK003',60,455,80,-26,'faellig',35),pin('TF','TF001',330,55,-92,36),
  pin('IM','IM001',520,330,0,52),pin('KBM','KBM001',645,60,78,0),pin('KBM','KBM002',1140,60,-80,0),pin('TF','TF002',760,355,0,-52,'befall',3),
  pin('TRK','TRK001',1140,350,-80,0),pin('TF','TF003',640,740,72,-26),pin('TRG','TRG001',1140,740,-82,-26),pin('KBK','KBK004',920,740,0,-52),
  pin('IM','IM002',600,745,-82,0),pin('KBK','KBK005',60,520,80,0)]},
 {id:'p2',t:'t1',c:'c3',n:'Logistik Center Ost, Aussenbereich',kind:'karte',bg:'site',w:1400,h:900,sc:.25,upd:dIn(-9),
  areas:[{id:'ar1',name:'Köderzone Halle B',c:'#a86a0c',pts:[[740,262],[1160,262],[1160,520],[740,520]],u:'u3',note:'Köderboxen alle 20 m entlang Fassade'}],
  pins:[pin('KBG','KBG001',320,280,-60,-34),pin('KBG','KBG002',680,280,0,-40),pin('KBG','KBG003',680,500,0,44),pin('KBG','KBG004',320,500,-60,40),
   pin('KBG','KBG005',760,280,0,-60),pin('KBG','KBG006',1140,280,60,-40),pin('KBG','KBG007',1140,500,64,40,'faellig',40),pin('KBG','KBG008',760,500,0,60)]},
 {id:'m1',t:'t2',c:'k1',n:'Industriepark Seeberg, Patrouille',kind:'karte',bg:'site',w:1400,h:900,sc:.25,upd:dIn(-2),
  areas:[{id:'ar2',name:'Sektor A, Hallen',c:'#1f63c4',pts:[[290,255],[1180,255],[1180,550],[290,550]],u:'s3',note:'Tore und Rampen stündlich prüfen'},
   {id:'ar3',name:'Sektor B, Parkplatz',c:'#d6127e',pts:[[580,565],[1180,565],[1180,810],[580,810]],u:'s4',note:'Ab 22 Uhr Schranke geschlossen'},
   {id:'ar4',name:'Sektor C, Verwaltung',c:'#137044',pts:[[290,565],[565,565],[565,810],[290,810]],u:null,note:''}],
  pins:[pin('KP','KP001',720,240,0,-44,'ok',1,'Nina Brunner'),pin('KP','KP002',500,500,0,44,'ok',1,'Nina Brunner'),pin('KP','KP003',950,500,0,44,'ok',1,'Nina Brunner'),
   pin('KP','KP004',430,590,-70,30,'ok',1,'Tim Gerber'),pin('KP','KP005',1180,820,60,40,'faellig',2,'Tim Gerber'),pin('KP','KP006',290,255,-60,-34,'ok',1,'Nina Brunner')]}
];
const I=(nr,n,unit,stock,min,loc)=>({id:uid('it'),t:'t1',nr,n,unit,stock,min,loc});
DB.items=[
 I('1001','Köderbox klein','Stk',46,20,'Hauptlager A1'),I('1002','Köderbox mittel','Stk',18,20,'Hauptlager A1'),I('1003','Köderbox gross','Stk',22,10,'Hauptlager A2'),
 I('1010','Tunnelfalle','Stk',9,12,'Hauptlager A2'),I('1020','T-Rex Schlagfalle klein','Stk',64,30,'Hauptlager B1'),I('1021','T-Rex Schlagfalle gross','Stk',31,20,'Hauptlager B1'),
 I('2001','Rodentizid Pastenköder','kg',7.5,10,'Giftschrank'),I('2010','Schaben-Gelköder','Kartusche',14,6,'Giftschrank'),I('2020','Insektenmonitor Klebefalle','Stk',120,50,'Hauptlager C1'),
 I('2030','Pheromonfalle Motten','Stk',25,15,'Hauptlager C1'),I('3001','Nitrilhandschuhe','Box',6,8,'Verbrauch'),I('3002','Atemschutzmaske FFP3','Stk',40,20,'Verbrauch')
];
DB.moves=[{t:'t1',d:T,x:'−4 Köderbox klein',w:'Luca Meier',r:'A-2026-0131'},{t:'t1',d:dIn(-1),x:'−2 Schaben-Gelköder',w:'Luca Meier',r:'A-2026-0128'},{t:'t1',d:dIn(-2),x:'+50 Insektenmonitor Klebefalle',w:'Sandra Keller',r:'Lieferung Nr. 88412'},{t:'t1',d:dIn(-3),x:'−1,5 kg Rodentizid Pastenköder',w:'Aylin Demir',r:'A-2026-0122'}];
const D=(k,nr,c,date,due,lines,st)=>({id:uid('dc'),t:'t1',k,nr,c,date,due,lines,st});
DB.docs=[
 D('R','R-2026-0312','c3',dIn(-1),dIn(29),[['Monitoring-Kontrolle Aussenbereich (8 Stationen)',1,340],['Köderwechsel',8,9.5]],'entwurf'),
 D('R','R-2026-0311','c1',dIn(-6),dIn(24),[['Monitoring-Kontrolle Q4 (14 Stationen)',1,420],['Köderwechsel',12,8.5]],'versendet'),
 D('R','R-2026-0308','c2',dIn(-21),dIn(9),[['Schabenbekämpfung Küche',1,450],['Nachkontrolle',1,120]],'bezahlt'),
 D('R','R-2026-0297','c6',dIn(-48),dIn(-18),[['Monitoring-Kontrolle',1,260],['Ersatz Tunnelfalle',2,24]],'versendet'),
 D('R','R-2026-0290','c4',dIn(-40),dIn(-10),[['Rattenbekämpfung Haus 7',1,780]],'bezahlt'),
 D('O','O-2026-0090','c9',dIn(-2),dIn(28),[['Rattenbekämpfung Altpapierlager',1,690],['Monitoring 6 Monate',6,85]],'entwurf'),
 D('O','O-2026-0089','c5',dIn(-9),dIn(21),[['Wärmebehandlung Bettwanzen, 2 Zimmer',2,1450],['Nachkontrolle',1,180]],'angenommen'),
 D('O','O-2026-0088','c4',dIn(-14),dIn(16),[['Jahresvertrag Rattenmonitoring, 4 Häuser',1,2400]],'versendet')
];
DB.integ={bexio:false,abacus:false,rma:false,klara:false,banana:false,sage:false};
DB.vehicles=[
 {id:'v1',t:'t1',plate:'ZH 482 915',model:'VW Caddy Cargo',u:'u3',km:48210,mfk:dIn(118),svc:dIn(14),doc:{name:'Fahrzeugausweis_ZH482915.pdf',url:null}},
 {id:'v2',t:'t1',plate:'ZH 377 210',model:'Ford Transit Custom',u:'u4',km:91340,mfk:dIn(-5),svc:dIn(60),doc:null},
 {id:'v3',t:'t1',plate:'ZH 915 044',model:'Renault Kangoo E-Tech',u:'u5',km:22105,mfk:dIn(400),svc:dIn(25),doc:{name:'Fahrzeugausweis_ZH915044.jpg',url:null}},
 {id:'v4',t:'t1',plate:'ZH 204 668',model:'Toyota Proace City',u:'u6',km:67880,mfk:dIn(30),svc:dIn(-2),doc:null},
 {id:'w1',t:'t2',plate:'TG 118 402',model:'Skoda Octavia Combi',u:'s3',km:73400,mfk:dIn(210),svc:dIn(45),doc:null},
 {id:'w2',t:'t2',plate:'TG 230 771',model:'VW ID. Buzz',u:'s4',km:18050,mfk:dIn(700),svc:dIn(90),doc:null}
];
DB.machines=[
 {id:'g1',t:'t1',n:'Kaltvernebler ULV',sn:'KV-22817',loc:'v1',next:dIn(6),st:'bereit'},
 {id:'g2',t:'t1',n:'Rückensprühgerät 15 l',sn:'RS-40122',loc:'Hauptlager',next:dIn(80),st:'bereit'},
 {id:'g3',t:'t1',n:'Wärmeentwesungsanlage 18 kW',sn:'WE-00731',loc:'v2',next:dIn(-3),st:'im Einsatz'},
 {id:'g4',t:'t1',n:'Industriestaubsauger HEPA',sn:'IS-11954',loc:'Hauptlager',next:dIn(140),st:'bereit'},
 {id:'g5',t:'t1',n:'Wärmebildkamera',sn:'WB-50318',loc:'v3',next:dIn(200),st:'bereit'},
 {id:'g6',t:'t1',n:'Akku-Bohrhammer',sn:'BH-77210',loc:'v4',next:dIn(45),st:'in Reparatur'}
];
DB.edocs=[];
for(const u of DB.users){const t=DB.tenants.find(x=>x.id===u.t);t.docs.forEach((ty,i)=>{const h=(u.id.charCodeAt(1)+i*3)%5;if(h===4&&u.role!=='admin')return;
 const d=dIn(-(20+i*37+h*9));DB.edocs.push({u:u.id,ty,file:ty.replace(/\s/g,'_')+'_'+u.name.split(' ')[1]+'.pdf',d,exp:ty==='Führerausweis'?dIn(1500):ty==='Arbeitsvertrag'?null:ymd(addD(pd(d),365))})})}
const M=(u,x,at)=>({u,x,at});
DB.chats=[
 {id:'ch1',t:'t1',kind:'all',n:'Firmenchat',m:['u1','u2','u3','u4','u5','u6','u7'],msgs:[M('u1','Guten Morgen zusammen. Ab Montag gilt der neue Lagerplan im Hauptlager.',dIn(-1)+' 07:12'),M('u2','Bitte Köderbox mittel sparsam einsetzen, Nachlieferung kommt am Mittwoch.',dIn(-1)+' 08:03'),M('u5','Alles klar, danke.',dIn(-1)+' 08:10'),M('u1','Weihnachtsessen am 18.12. ab 18 Uhr im Restaurant Linde.',T+' 07:30')]},
 {id:'ch2',t:'t1',kind:'group',n:'Aussendienst',m:['u2','u3','u4','u5','u6'],msgs:[M('u4','Hat jemand noch eine Wärmebildkamera im Auto?',T+' 07:05'),M('u5','Ja, ich. Kann sie dir um 12 Uhr am Lager bringen.',T+' 07:09')]},
 {id:'ch3',t:'t1',kind:'dm',m:['u2','u3'],msgs:[M('u2','Luca, kannst du nach der Linde kurz bei der Bäckerei Sonnenberg vorbei? TF002 hat Befall.',T+' 09:41'),M('u3','Ja, mache ich nach dem Mittag.',T+' 09:44'),M('u2','Danke. Der Kunde ist ab 13 Uhr im Laden.',T+' 09:46')]},
 {id:'ch4',t:'t1',kind:'dm',m:['u1','u2'],msgs:[M('u1','Sandra, bitte die Offerte Garage Huber bis Freitag fertig machen.',dIn(-1)+' 16:20'),M('u2','Ist im Entwurf, schicke ich morgen.',dIn(-1)+' 16:31')]},
 {id:'ch5',t:'t2',kind:'all',n:'Firmenchat',m:['s1','s2','s3','s4','s5'],msgs:[M('s2','Neue Schliessrunde Seepark ab nächster Woche, Plan ist in Trick2.',dIn(-1)+' 17:40')]},
 {id:'ch6',t:'t2',kind:'group',n:'Nachtschicht',m:['s2','s4','s5'],msgs:[M('s4','Schranke Sektor B klemmt wieder.',T+' 05:52')]}
];
DB.read={};
for(const u of DB.users){DB.read[u.id]={};for(const c of DB.chats)if(c.m.includes(u.id))DB.read[u.id][c.id]=c.msgs.length}
DB.read.u3.ch3=1;DB.read.u3.ch1=3;DB.read.u2.ch2=1;DB.read.u1.ch1=3;DB.read.s3.ch5=0;
DB.tl=[];
{const mon=addD(TD,-((TD.getDay()+6)%7));
 for(const u of DB.users){const k=u.id.charCodeAt(1);
  for(let i=0;i<5;i++){const d=addD(mon,i);if(d>=TD)break;const v=(k*7+i*13)%9;
   DB.tl.push({u:u.id,d:ymd(d),f:hm(7.2+v*.05),to:'12:00'},{u:u.id,d:ymd(d),f:'12:45',to:hm(16.7+v*.11)})}}
 [['u2','07:50'],['u3','07:42'],['u4','07:15'],['u5','07:58'],['u1','07:20'],['s3','06:00']].forEach(([u,f])=>{if(toH(f)<nowH())DB.tl.push({u,d:T,f,to:null})});}
const log=x=>DB.audit.unshift({at:T+' '+nowHM(),who:S.u?.name||'System',x});
DB.audit.push({at:dIn(-1)+' 16:05',who:'Daniel Frei',x:'Rechte für Petra Huber geändert: Buchhaltung bearbeiten'},{at:dIn(-2)+' 09:12',who:'Trick2 Inhaber',x:'Hauswartung Zürcher GmbH: Testphase gestartet (6 Lizenzen)'},{at:dIn(-9)+' 10:00',who:'System',x:'Clean & Care AG gesperrt: Abo abgelaufen, Rechnung offen'});

/* ---------- Zustand ---------- */
const S={u:null,imp:null,view:'home',param:null,day:T,tab:null,q:'',low:false,menu:false,pf:'all'};
const tenant=()=>DB.tenants.find(t=>t.id===S.u?.t);
const user=id=>id==='sa'?SUPER:DB.users.find(u=>u.id===id);
const tUsers=()=>DB.users.filter(u=>u.t===S.u.t);
const custT=()=>DB.customers.filter(c=>c.t===S.u.t);
const orderBy=id=>DB.orders.find(o=>o.id===id);
const plansT=()=>DB.plans.filter(p=>p.t===S.u.t);
const isSA=()=>S.u?.role==='super';
const isAdmin=()=>S.u?.role==='admin';
function can(m,l='r'){const u=S.u;if(!u||isSA())return false;const t=tenant();if(!t||!t.mods.includes(m))return false;if(u.role==='admin')return true;const v=u.mods[m];return !!v&&(l==='r'||v==='w')}
const visMods=()=>isSA()?[MOD.superadmin]:[...MODS.filter(m=>can(m.id)),...(isAdmin()?[MOD.verwaltung]:[])];
const fieldUsers=()=>tUsers().filter(u=>u.field&&u.active);
const usedLic=(t=tenant())=>{const n=DB.users.filter(u=>u.t===t.id&&u.active).length;return n||t.used||0};
const av=(u,cls='')=>`<span class="av ${cls}" style="background:${u.col}">${esc(ini(u.name))}</span>`;
const myChats=()=>DB.chats.filter(c=>c.t===S.u.t&&c.m.includes(S.u.id));
const unread=c=>Math.max(0,c.msgs.length-(DB.read[S.u.id]?.[c.id]??0));
const running=uid_=>DB.tl.find(e=>e.u===uid_&&e.d===T&&!e.to);
const hoursOn=(u,d)=>DB.tl.filter(e=>e.u===u&&e.d===d).reduce((s,e)=>s+Math.max(0,(e.to?toH(e.to):(d===T?nowH():toH(e.f)))-toH(e.f)),0);

/* ---------- UI-Grundlagen ---------- */
let toastT;
function toast(m){const t=$('#toast');t.textContent=m;t.classList.add('on');clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove('on'),3400)}
function modal(title,body,foot='',wide=false){const m=$('#modal');m.innerHTML=`<div class="sheet${wide?' wide':''}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><header><h2>${esc(title)}</h2><button class="iconbtn" data-act="close" aria-label="Schliessen">${ic('x')}</button></header><div class="sbody">${body}</div>${foot?`<footer>${foot}</footer>`:''}</div>`;m.hidden=false;if(matchMedia('(pointer:fine)').matches){const f=m.querySelector('.sbody input:not([type=checkbox]):not([type=hidden]),.sbody select,.sbody textarea');f&&f.focus()}}
const closeM=()=>{const m=$('#modal');m.hidden=true;m.innerHTML=''};
const go=(v,p=null)=>{S.view=v;S.param=p;S.tab=null;S.q='';S.menu=false;render();window.scrollTo(0,0)};
const fullView=()=>(S.view==='monitoring'&&S.param)||S.view==='chat';

/* ---------- Zeichnungen: Gebäudeplan & Karte ---------- */
const PAPER={paper:'#ffffff',wall:'#14273a',fix:'#8b98a5',fixf:'#f1f4f7',txt:'#8b98a5'};
function FLOOR(c=PAPER){
 const W=[[40,40,1160,40],[1160,40,1160,760],[40,760,980,760],[1080,760,1160,760],[40,40,40,600],[40,660,40,760]];
 const I=[[620,40,620,300],[620,360,620,600],[620,660,620,760],[40,480,280,480],[340,480,620,480],[620,380,960,380],[1020,380,1160,380],[900,380,900,560],[900,620,900,760]];
 const R=[[420,60,170,80],[120,200,330,56],[120,300,330,56],[690,90,420,32],[690,165,420,32],[690,240,420,32],[840,410,40,330],[960,450,80,80],[1060,450,80,80],[90,560,320,40],[470,540,110,160]];
 const L=[['Produktion',330,430],['Lager',890,340],['Kühlraum',730,520],['Anlieferung',1030,640],['Verkauf',250,690]];
 return `<rect width="1200" height="800" fill="${c.paper}"/>`+
 R.map(r=>`<rect x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}" rx="3" fill="${c.fixf}" stroke="${c.fix}" stroke-width="2"/>`).join('')+
 `<g fill="none" stroke="${c.fix}" stroke-width="1.6"><path d="M620 300h60A60 60 0 0 1 620 360M620 600h60A60 60 0 0 1 620 660M280 540v-60M280 540A60 60 0 0 0 340 480M960 440v-60M960 440A60 60 0 0 0 1020 380M900 560h60A60 60 0 0 1 900 620"/><path d="M980 760H1080M40 600V660" stroke-dasharray="8 6"/></g>`+
 `<g stroke="${c.wall}" stroke-linecap="square">${W.map(w=>`<line x1="${w[0]}" y1="${w[1]}" x2="${w[2]}" y2="${w[3]}" stroke-width="12"/>`).join('')}${I.map(w=>`<line x1="${w[0]}" y1="${w[1]}" x2="${w[2]}" y2="${w[3]}" stroke-width="7"/>`).join('')}</g>`+
 `<g font-family="Hanken Grotesk,system-ui,sans-serif" font-size="22" font-weight="600" fill="${c.txt}" text-anchor="middle">${L.map(l=>`<text x="${l[1]}" y="${l[2]}">${l[0]}</text>`).join('')}</g>`+
 `<g stroke="${c.wall}" stroke-width="2" fill="${c.wall}" font-family="Hanken Grotesk,system-ui,sans-serif" font-size="15"><line x1="1010" y1="786" x2="1135" y2="786"/><line x1="1010" y1="780" x2="1010" y2="792"/><line x1="1135" y1="780" x2="1135" y2="792"/><text x="1143" y="791" stroke="none">5 m</text></g>`;
}
let _site;
function SITE(){
 if(_site)return _site;
 let s=7,tr='';const rnd=()=>(s=s*16807%2147483647)/2147483647;
 for(let i=0;i<26;i++){const x=20+rnd()*1360,y=40+rnd()*70,r=14+rnd()*12;tr+=`<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${r.toFixed(0)}"/>`}
 for(let i=0;i<9;i++){const x=40+rnd()*200,y=250+rnd()*300,r=14+rnd()*10;tr+=`<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${r.toFixed(0)}"/>`}
 let st='';for(let x=620;x<1130;x+=42)st+=`M${x} 590v58M${x} 722v58`;
 const B=(x,y,w,h,l)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#d3dbe3" stroke="#93a2b1" stroke-width="3"/><text x="${x+w/2}" y="${y+h/2+8}">${l}</text>`;
 _site=`<rect width="1400" height="900" fill="#eef1e6"/><rect y="0" width="1400" height="128" fill="#dbe7cb"/>
 <path d="M0 640C140 610 250 690 330 900H0z" fill="#bfe3ee"/><g fill="#a9c98f" stroke="#8fb276" stroke-width="2">${tr}</g>
 <g fill="none" stroke-linecap="butt"><path d="M0 170H1400M1290 170V900" stroke="#c4c6b8" stroke-width="46"/><path d="M0 170H1400M1290 170V900" stroke="#fff" stroke-width="38"/><path d="M0 170H1400M1290 170V900" stroke="#d9d6c6" stroke-width="2" stroke-dasharray="18 14"/><path d="M720 190V240" stroke="#fff" stroke-width="30"/></g>
 <rect x="270" y="235" width="930" height="595" fill="#e3e7e9"/><rect x="270" y="235" width="930" height="595" fill="none" stroke="#6c7a88" stroke-width="3" stroke-dasharray="14 8"/>
 <rect x="600" y="590" width="540" height="190" fill="#d7dde2"/><path d="${st}" stroke="#fff" stroke-width="3"/>
 <g font-family="Hanken Grotesk,system-ui,sans-serif" font-size="24" font-weight="700" fill="#4b5d70" text-anchor="middle">${B(320,280,360,220,'Halle A')}${B(760,280,380,220,'Halle B')}${B(320,590,220,170,'Verwaltung')}<text x="870" y="694">Parkplatz</text></g>
 <g font-family="Hanken Grotesk,system-ui,sans-serif" font-size="18" fill="#6f7a6a"><text x="40" y="176">Industriestrasse</text><text x="1296" y="640" transform="rotate(-90 1296 640)">Seeweg</text><text x="70" y="830" fill="#4f8ea3" font-style="italic">Seeberger See</text></g>
 <g transform="translate(1350 52)" fill="#14273a" font-family="Hanken Grotesk,system-ui,sans-serif" font-weight="700" font-size="16" text-anchor="middle"><path d="M0-26 9 4 0-2-9 4z"/><text y="22">N</text></g>
 <g stroke="#14273a" stroke-width="2" fill="#14273a" font-family="Hanken Grotesk,system-ui,sans-serif" font-size="15"><line x1="1040" y1="866" x2="1140" y2="866"/><line x1="1040" y1="860" x2="1040" y2="872"/><line x1="1140" y1="860" x2="1140" y2="872"/><text x="1148" y="871" stroke="none">25 m</text></g>`;
 return _site;
}
const bgOf=p=>p.img?`<image href="${esc(p.img)}" x="0" y="0" width="${p.w}" height="${p.h}"/>`:(p.bg==='site'?SITE():FLOOR());

/* ---------- Pins & Flächen (SVG) ---------- */
function markSvg(a,x,y,k,fill){const z=art(a).z*k,sw=1.6*k;
 switch(art(a).s){
  case 'tri':return `<polygon points="${x},${y-z*1.2} ${x+z*1.1},${y+z*.85} ${x-z*1.1},${y+z*.85}" fill="${fill}" stroke="#fff" stroke-width="${sw}"/>`;
  case 'ci':return `<circle cx="${x}" cy="${y}" r="${z}" fill="${fill}" stroke="#fff" stroke-width="${sw}"/>`;
  case 'dia':return `<polygon points="${x},${y-z*1.25} ${x+z*1.25},${y} ${x},${y+z*1.25} ${x-z*1.25},${y}" fill="${fill}" stroke="#fff" stroke-width="${sw}"/>`;
  case 'ring':return `<circle cx="${x}" cy="${y}" r="${z}" fill="#fff" stroke="${fill}" stroke-width="${z*.55}"/>`;
  default:return `<rect x="${x-z}" y="${y-z}" width="${z*2}" height="${z*2}" rx="${z*.28}" fill="${fill}" stroke="#fff" stroke-width="${sw}"/>`;
 }}
function pinSvg(q,k,sel=false,hit=true){
 const lx=q.x+q.dx,ly=q.y+q.dy,fs=12.5*k,w=(q.code.length*7.6+16)*k,h=21*k,col=PST[q.st]?.c||'#0e2a42';
 return `<g class="pn">
 <line x1="${q.x}" y1="${q.y}" x2="${lx}" y2="${ly}" stroke="#0e2a42" stroke-width="${1.2*k}"/>
 ${sel?`<circle cx="${q.x}" cy="${q.y}" r="${16*k}" fill="none" stroke="#ff6a13" stroke-width="${3*k}"/>`:''}
 ${markSvg(q.a,q.x,q.y,k,col)}
 ${hit?`<circle cx="${q.x}" cy="${q.y}" r="${15*k}" fill="transparent" data-h="pin" data-id="${q.id}"/>`:''}
 <g ${hit?`data-h="lab" data-id="${q.id}" style="cursor:move"`:''}><rect x="${lx-w/2}" y="${ly-h/2}" width="${w}" height="${h}" rx="${3*k}" fill="${sel?'#ff6a13':'#fff'}" stroke="${q.st==='ok'?'#0e2a42':col}" stroke-width="${(q.st==='ok'?1.3:2.2)*k}"/>
 <text x="${lx}" y="${ly+fs*.36}" font-size="${fs}" font-weight="700" text-anchor="middle" fill="#0e2a42" font-family="Hanken Grotesk,system-ui,sans-serif">${esc(q.code)}</text></g></g>`;
}
const areaM2=(a,sc)=>{let s=0;const p=a.pts;for(let i=0;i<p.length;i++){const[x1,y1]=p[i],[x2,y2]=p[(i+1)%p.length];s+=x1*y2-x2*y1}return Math.abs(s/2)*(sc||0)**2};
const cen=pts=>[pts.reduce((s,p)=>s+p[0],0)/pts.length,pts.reduce((s,p)=>s+p[1],0)/pts.length];
function areaSvg(a,p,k,sel,dim,hit=true){
 const pts=a.pts.map(q=>q.join(',')).join(' '),[cx,cy]=cen(a.pts),m=areaM2(a,p.sc),u=a.u?user(a.u):null;
 return `<g opacity="${dim?.35:1}"><polygon points="${pts}" fill="${a.c}" fill-opacity="${sel?.28:.18}" stroke="${a.c}" stroke-width="${(sel?3.6:2.4)*k}" stroke-linejoin="round" ${hit?`data-h="area" data-id="${a.id}"`:''}/>
 <g font-family="Hanken Grotesk,system-ui,sans-serif" text-anchor="middle" style="paint-order:stroke" stroke="#fff" stroke-width="${4*k}" stroke-linejoin="round" pointer-events="none">
 <text x="${cx}" y="${cy-2*k}" font-size="${15*k}" font-weight="800" fill="${a.c}">${esc(a.name)}</text>
 <text x="${cx}" y="${cy+15*k}" font-size="${12.5*k}" font-weight="600" fill="#14273a">${m?num(m)+' m²':''}${u?(m?' · ':'')+esc(u.name):''}</text></g>
 ${sel&&hit&&canEd()?a.pts.map((q,i)=>`<circle cx="${q[0]}" cy="${q[1]}" r="${7*k}" fill="#fff" stroke="${a.c}" stroke-width="${2.4*k}" data-h="vtx" data-id="${a.id}" data-i="${i}" style="cursor:move"/>`).join(''):''}</g>`;
}

/* ---------- Editor ---------- */
const ED={p:null,vb:null,tool:'sel',place:null,sel:null,draft:[],cur:null,drag:null,ptr:new Map(),pinch:0};
const canEd=()=>can('monitoring','w');
const edK=()=>{const s=$('#cv');if(!s||!ED.vb)return 1;const r=s.getBoundingClientRect();return Math.max(ED.vb.w/(r.width||1),ED.vb.h/(r.height||1))||1};
const toP=(e,inv)=>{const s=$('#cv');const pt=s.createSVGPoint();pt.x=e.clientX;pt.y=e.clientY;return pt.matrixTransform(inv||s.getScreenCTM().inverse())};
const pinBy=id=>ED.p.pins.find(q=>q.id===id);
const areaBy=id=>ED.p.areas.find(a=>a.id===id);
function edVB(){const s=$('#cv');if(s)s.setAttribute('viewBox',`${ED.vb.x} ${ED.vb.y} ${ED.vb.w} ${ED.vb.h}`)}
function edFit(){const p=ED.p,m=Math.max(p.w,p.h)*.03;ED.vb={x:-m,y:-m,w:p.w+2*m,h:p.h+2*m};edVB()}
function edZoom(f,c){const p=ED.p,vb=ED.vb;c=c||{x:vb.x+vb.w/2,y:vb.y+vb.h/2};const nw=Math.min(p.w*4,Math.max(p.w/25,vb.w*f));const g=nw/vb.w;vb.x=c.x-(c.x-vb.x)*g;vb.y=c.y-(c.y-vb.y)*g;vb.w=nw;vb.h*=g;edVB();edDyn()}
function edDyn(){
 const g=$('#cvdyn');if(!g)return;const p=ED.p,k=edK(),me=S.u.id,guard=!canEd();
 let h=p.areas.map(a=>areaSvg(a,p,k,ED.sel?.id===a.id,guard&&a.u&&a.u!==me)).join('');
 if(ED.draft.length){const pts=[...ED.draft,...(ED.cur?[[ED.cur.x,ED.cur.y]]:[])];
  h+=`<polyline points="${pts.map(q=>q.join(',')).join(' ')}" fill="rgba(255,106,19,.12)" stroke="#ff6a13" stroke-width="${2.6*k}" stroke-dasharray="${8*k} ${5*k}"/>`+
  ED.draft.map((q,i)=>`<circle cx="${q[0]}" cy="${q[1]}" r="${(i===0&&ED.draft.length>2?9:5)*k}" fill="${i===0&&ED.draft.length>2?'#ff6a13':'#fff'}" stroke="#0e2a42" stroke-width="${2*k}"/>`).join('')}
 h+=p.pins.map(q=>pinSvg(q,k,ED.sel?.id===q.id)).join('');
 g.innerHTML=h;
}
function edHint(){
 const el=$('#edhint'),c=$('.edc');if(!el)return;
 c.classList.toggle('placing',!!ED.place);c.classList.toggle('drawing',ED.tool==='area');
 $$('.art').forEach(b=>b.classList.toggle('on',b.dataset.k===ED.place));
 $$('[data-act=edtool]').forEach(b=>b.classList.toggle('on',b.dataset.tool===ED.tool&&!ED.place));
 let t='';
 if(ED.place)t=`<span>Tippen Sie auf den Plan, um <b>${esc(art(ED.place).n)}</b> zu setzen. Mehrere hintereinander möglich.</span><button class="btn sm" data-act="edstop">Fertig</button>`;
 else if(ED.tool==='area')t=`<span>${ED.draft.length<3?'Punkte setzen: Ecke für Ecke antippen.':'Auf den <b>ersten Punkt</b> tippen, um die Fläche zu schliessen.'} (${ED.draft.length} Punkte)</span>${ED.draft.length>2?'<button class="btn sm pri" data-act="edclose">Schliessen</button>':''}<button class="btn sm" data-act="edstop">Abbrechen</button>`;
 el.innerHTML=t;el.hidden=!t;
}
function nextCode(k){const n=Math.max(0,...ED.p.pins.filter(q=>q.a===k).map(q=>parseInt(q.code.slice(k.length),10)||0))+1;return k+String(n).padStart(3,'0')}
function addPin(k,pt){const kk=edK(),p=ED.p;const q={id:uid('pn'),a:k,code:nextCode(k),x:pt.x,y:pt.y,dx:0,dy:pt.y-60*kk<0?52*kk:-52*kk,st:'ok',note:'',last:null,hist:[]};p.pins.push(q);p.upd=T;ED.sel={t:'pin',id:q.id};edDyn();edSide()}
function addPt(pt){const k=edK();if(ED.draft.length>2){const[f0,f1]=ED.draft[0];if(Math.hypot(pt.x-f0,pt.y-f1)<16*k){closeArea();return}}ED.draft.push([pt.x,pt.y]);edDyn();edHint();edSide()}
function closeArea(){if(ED.draft.length<3)return;const p=ED.p,n=p.areas.length;const a={id:uid('ar'),name:'Fläche '+(n+1),c:AREA_C[n%AREA_C.length],pts:ED.draft,u:null,note:''};p.areas.push(a);p.upd=T;ED.draft=[];ED.cur=null;ED.tool='sel';ED.sel={t:'area',id:a.id};edDyn();edHint();edSide();toast('Fläche gespeichert. Name und zuständige Person rechts festlegen.')}
function edStop(){ED.place=null;ED.tool='sel';ED.draft=[];ED.cur=null;edDyn();edHint();edSide()}
const pdist=()=>{const[a,b]=[...ED.ptr.values()];return Math.hypot(a.x-b.x,a.y-b.y)};
function edDown(e){
 const s=e.currentTarget;try{s.setPointerCapture(e.pointerId)}catch(_){}
 ED.ptr.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(ED.ptr.size===2){ED.drag=null;ED.pinch=pdist();return}
 const h=e.target.closest&&e.target.closest('[data-h]');const p=toP(e);
 const d=ED.drag={h:h?h.dataset.h:'bg',id:h?h.dataset.id:null,i:h?+(h.dataset.i||0):0,cx:e.clientX,cy:e.clientY,p0:p,inv:s.getScreenCTM().inverse(),vb0:{...ED.vb},moved:false,o:null};
 if(d.h==='pin'||d.h==='lab'){const q=pinBy(d.id);d.o={x:q.x,y:q.y,dx:q.dx,dy:q.dy}}
 if(d.h==='vtx'){d.o=[...areaBy(d.id).pts[d.i]]}
}
function edMove(e){
 if(ED.ptr.has(e.pointerId))ED.ptr.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(ED.ptr.size===2){const d=pdist();if(ED.pinch&&d){const[a,b]=[...ED.ptr.values()];edZoom(ED.pinch/d,toP({clientX:(a.x+b.x)/2,clientY:(a.y+b.y)/2}))}ED.pinch=d;return}
 if(ED.tool==='area'&&ED.draft.length&&!ED.drag){ED.cur=toP(e);edDyn();return}
 const d=ED.drag;if(!d)return;
 if(!d.moved&&Math.hypot(e.clientX-d.cx,e.clientY-d.cy)<5)return;
 d.moved=true;
 const editable=canEd()&&!ED.place&&ED.tool==='sel';
 if(editable&&(d.h==='lab'||d.h==='pin'||d.h==='vtx')){
  const p=toP(e),dx=p.x-d.p0.x,dy=p.y-d.p0.y;
  if(d.h==='lab'){const q=pinBy(d.id);q.dx=d.o.dx+dx;q.dy=d.o.dy+dy;ED.sel={t:'pin',id:q.id}}
  else if(d.h==='pin'){const q=pinBy(d.id);q.x=Math.min(ED.p.w,Math.max(0,d.o.x+dx));q.y=Math.min(ED.p.h,Math.max(0,d.o.y+dy));ED.sel={t:'pin',id:q.id}}
  else{const a=areaBy(d.id);a.pts[d.i]=[d.o[0]+dx,d.o[1]+dy];ED.sel={t:'area',id:a.id}}
  edDyn();return;
 }
 const p=toP(e,d.inv);ED.vb.x=d.vb0.x-(p.x-d.p0.x);ED.vb.y=d.vb0.y-(p.y-d.p0.y);edVB();
}
function edUp(e){
 ED.ptr.delete(e.pointerId);if(ED.ptr.size<2)ED.pinch=0;
 const d=ED.drag;ED.drag=null;if(!d)return;
 if(d.moved){if(d.h!=='bg')ED.p.upd=T;edSide();return}
 if(ED.place&&canEd()){addPin(ED.place,d.p0);return}
 if(ED.tool==='area'&&canEd()){addPt(d.p0);return}
 if(d.h==='pin'||d.h==='lab')ED.sel={t:'pin',id:d.id};
 else if(d.h==='area'||d.h==='vtx')ED.sel={t:'area',id:d.id};
 else ED.sel=null;
 edDyn();edSide();
}
const edRO=new ResizeObserver(()=>{if($('#cv'))edDyn()});
function edMount(){
 const s=$('#cv');if(!s)return;
 $('#cvbg').innerHTML=bgOf(ED.p);
 if(!ED.vb)edFit();else edVB();
 edDyn();edHint();edSide();
 s.addEventListener('pointerdown',edDown);s.addEventListener('pointermove',edMove);s.addEventListener('pointerup',edUp);s.addEventListener('pointercancel',edUp);
 s.addEventListener('wheel',e=>{e.preventDefault();edZoom(e.deltaY>0?1.12:1/1.12,toP(e))},{passive:false});
 const w=$('.edc');w.addEventListener('dragover',e=>{if(canEd())e.preventDefault()});
 w.addEventListener('drop',e=>{e.preventDefault();const k=e.dataTransfer.getData('text/plain');if(canEd()&&ARTS.some(a=>a.k===k))addPin(k,toP(e))});
 edRO.disconnect();edRO.observe(w);
}
function edSide(){
 const el=$('#edside');if(!el)return;const p=ED.p,w=canEd();
 const sel=ED.sel&&(ED.sel.t==='pin'?pinBy(ED.sel.id):areaBy(ED.sel.id));
 if(sel&&ED.sel.t==='pin'){const q=sel;
  el.innerHTML=`<div class="hd"><h3>${markIcon(q.a,PST[q.st].c)} ${esc(q.code)}</h3><button class="iconbtn" data-act="edunsel" aria-label="Auswahl aufheben">${ic('x')}</button></div>
  ${w?`<div class="fl"><label for="pq-code">Bezeichnung</label><input id="pq-code" value="${esc(q.code)}" data-in="pin" data-f="code"></div>
  <div class="fl"><label for="pq-a">Artikel</label><select id="pq-a" data-ch="pin" data-f="a">${ARTS.map(a=>`<option value="${a.k}"${a.k===q.a?' selected':''}>${esc(a.n)}</option>`).join('')}</select></div>`
  :`<dl class="dl"><dt>Artikel</dt><dd>${esc(art(q.a).n)}</dd></dl>`}
  <div class="fl"><span class="lab">Status</span><div class="seg">${Object.entries(PST).map(([k,v])=>`<button data-act="pinst" data-v="${k}" class="${q.st===k?'on':''}" ${w||k!=='befall'?'':''}>${v.n}</button>`).join('')}</div></div>
  <div class="fl"><label for="pq-n">Notiz</label><textarea id="pq-n" rows="2" data-in="pin" data-f="note" placeholder="z. B. Köder angefressen, Box ersetzt">${esc(q.note)}</textarea></div>
  <button class="btn dark" data-act="pincheck">${ic('check',18)} Kontrolle heute erfassen</button>
  <div><span class="lab">Kontrollen</span><div class="hist">${q.hist.length?q.hist.slice().reverse().map(h=>`<div class="li"><span>${fd(h.d)} · ${esc(h.u)}</span><span class="bd ${PST[h.st].b}">${PST[h.st].n}</span></div>`).join(''):'<p class="muted small">Noch keine Kontrolle erfasst.</p>'}</div></div>
  ${w?`<button class="btn ghost bad" data-act="eddel">${ic('trash',18)} Artikel entfernen</button>`:''}
  <p class="muted small">Tipp: Das weisse Schild mit der Maus oder dem Finger dorthin ziehen, wo es gut lesbar ist. Der dünne Strich zeigt immer auf den Standort.</p>`;
  return;}
 if(sel&&ED.sel.t==='area'){const a=sel,us=tUsers();
  el.innerHTML=`<div class="hd"><h3><span style="width:14px;height:14px;border-radius:4px;background:${a.c};display:inline-block"></span> ${esc(a.name)}</h3><button class="iconbtn" data-act="edunsel" aria-label="Auswahl aufheben">${ic('x')}</button></div>
  ${w?`<div class="fl"><label for="pa-n">Name der Fläche</label><input id="pa-n" value="${esc(a.name)}" data-in="area" data-f="name"></div>
  <div class="fl"><span class="lab">Farbe</span><div class="sw">${AREA_C.map(c=>`<button data-act="areac" data-c="${c}" style="background:${c}" class="${a.c===c?'on':''}" aria-label="Farbe ${c}"></button>`).join('')}</div></div>
  <div class="fl"><label for="pa-u">Zuständig</label><select id="pa-u" data-ch="area" data-f="u"><option value="">Niemand zugewiesen</option>${us.map(u=>`<option value="${u.id}"${a.u===u.id?' selected':''}>${esc(u.name)}</option>`).join('')}</select></div>
  <div class="fl"><label for="pa-no">Auftrag / Notiz</label><textarea id="pa-no" rows="3" data-in="area" data-f="note">${esc(a.note)}</textarea></div>`
  :`<dl class="dl"><dt>Zuständig</dt><dd>${a.u?esc(user(a.u).name):'–'}</dd><dt>Auftrag</dt><dd>${esc(a.note||'–')}</dd></dl>`}
  <dl class="dl"><dt>Fläche</dt><dd>${p.sc?num(areaM2(a,p.sc))+' m²':'Massstab fehlt'}</dd><dt>Eckpunkte</dt><dd>${a.pts.length}</dd></dl>
  ${w?`<p class="muted small">Eckpunkte lassen sich verschieben, solange die Fläche ausgewählt ist.</p><button class="btn ghost bad" data-act="eddel">${ic('trash',18)} Fläche löschen</button>`:''}`;
  return;}
 const cnt={},stc={ok:0,faellig:0,befall:0};p.pins.forEach(q=>{cnt[q.a]=(cnt[q.a]||0)+1;stc[q.st]++});
 const mine=p.areas.filter(a=>a.u===S.u.id);
 el.innerHTML=`<div><h3>${esc(p.n)}</h3><p class="muted small">${esc(custById(p.c)?.name||'')} · ${p.kind==='karte'?'Karte':'Gebäudeplan'} · geändert ${fd(p.upd)}</p></div>
 ${mine.length&&!w?`<div class="card" style="padding:12px;border-color:var(--o)"><b>Ihre Kontrollfläche${mine.length>1?'n':''}</b>${mine.map(a=>`<p class="small">${esc(a.name)}: ${esc(a.note||'')}</p>`).join('')}</div>`:''}
 <div class="legend"><span class="lab">Status</span>${Object.entries(PST).map(([k,v])=>`<div><span class="bd ${v.b} dot">${v.n}</span><b>${stc[k]}</b></div>`).join('')}</div>
 <div class="legend"><span class="lab">Artikel auf diesem Plan</span>${Object.keys(cnt).length?Object.entries(cnt).map(([k,n])=>`<div>${markIcon(k,'#0e2a42')} ${esc(art(k).n)}<b>${n}</b></div>`).join(''):'<p class="muted small">Noch keine Artikel gesetzt. Links einen Artikel wählen oder auf den Plan ziehen.</p>'}</div>
 ${p.pins.length?`<div><span class="lab">Standorte</span><div class="chips" style="margin-top:6px">${p.pins.map(q=>`<button class="chipb ${q.st==='befall'?'bad':q.st==='faellig'?'warn':''}" data-act="edselpin" data-id="${q.id}">${esc(q.code)}</button>`).join('')}</div></div>`:''}
 ${p.areas.length?`<div class="legend"><span class="lab">Flächen</span>${p.areas.map(a=>`<div style="cursor:pointer" data-act="edselarea" data-id="${a.id}"><span style="width:12px;height:12px;border-radius:3px;background:${a.c}"></span>${esc(a.name)}<b>${p.sc?num(areaM2(a,p.sc))+' m²':''}</b></div>`).join('')}</div>`:''}`;
}
const markIcon=(k,c)=>`<svg width="22" height="22" viewBox="-12 -12 24 24" aria-hidden="true">${markSvg(k,0,0,1,c)}</svg>`;

/* ---------- Ansichten ---------- */
const V={};
const LIVE={
 planung:()=>{const a=DB.aps.filter(x=>x.d===T&&user(x.u)?.t===S.u.t&&(can('planung','w')||x.u===S.u.id));const o=DB.orders.filter(x=>x.t===S.u.t&&x.status==='offen').length;return [`${a.length} Termine heute${can('planung','w')&&o?` · ${o} offen`:''}`,o&&can('planung','w')?'o':'']},
 monitoring:()=>{const ps=plansT(),b=ps.reduce((n,p)=>n+p.pins.filter(q=>q.st==='befall').length,0);return [`${ps.length} Pläne${b?` · ${b}× Befall`:''}`,b?'bad':'']},
 kunden:()=>[`${custT().length} Kunden`,''],
 lager:()=>{const n=DB.items.filter(i=>i.t===S.u.t&&i.stock<i.min).length;return [n?`${n} unter Mindestbestand`:'Bestand in Ordnung',n?'warn':'ok']},
 buchhaltung:()=>{const r=DB.docs.filter(d=>d.t===S.u.t&&d.k==='R'&&d.st==='versendet');const ov=r.filter(d=>daysTo(d.due)<0).length;return [`${r.length} offene Rechnungen${ov?` · ${ov} überfällig`:''}`,ov?'bad':'']},
 zeit:()=>{const r=running(S.u.id);return [r?`Eingestempelt seit ${r.f}`:'Nicht eingestempelt',r?'ok':'']},
 fahrzeuge:()=>{const v=DB.vehicles.filter(x=>x.t===S.u.t);const due=v.filter(x=>daysTo(x.mfk)<30||daysTo(x.svc)<14).length;return [`${v.length} Fahrzeuge${due?` · ${due} Termine fällig`:''}`,due?'warn':'']},
 maschinen:()=>{const due=DB.machines.filter(x=>x.t===S.u.t&&daysTo(x.next)<14).length;return [due?`${due} Wartungen fällig`:'Alle Geräte gewartet',due?'warn':'ok']},
 personal:()=>{const miss=missingDocs(S.u).length;return [miss?`${miss} Dokument${miss>1?'e':''} fehlt`:'Dokumente vollständig',miss?'warn':'ok']},
 chat:()=>{const n=myChats().reduce((s,c)=>s+unread(c),0);return [n?`${n} ungelesen`:'Keine neuen Nachrichten',n?'o':'']},
 verwaltung:()=>[`${usedLic()} von ${tenant().lic} Lizenzen genutzt`,''],
 superadmin:()=>[`${DB.tenants.length} Firmen`,'']
};
V.home=()=>{
 const u=S.u,h=new Date().getHours(),g=h<11?'Guten Morgen':h<17?'Guten Tag':'Guten Abend';
 const mods=visMods();
 const mine=DB.aps.filter(a=>a.u===u.id&&a.d===T).sort((a,b)=>a.s-b.s);
 return `<div class="wrap"><div class="hello"><div><h1>${g}, ${esc(first(u.name))}</h1><p class="muted">${fdw(T)} · ${esc(tenant()?.name||'Trick2 Plattform')}</p></div>
 ${can('planung','w')?`<button class="btn pri" data-act="neworder">${ic('plus',18)} Neuer Auftrag</button>`:''}</div>
 <div class="tiles">${mods.map(m=>{const[l,tone]=LIVE[m.id]?LIVE[m.id]():['',''];return `<button class="tile" data-act="go" data-v="${m.id}"><span class="tic">${ic(m.id,26)}</span><span><b>${m.n}</b><br><small class="d">${m.d}</small></span><span class="live"><span class="bd ${tone}">${esc(l)}</span></span></button>`}).join('')}</div>
 ${mine.length?`<section class="agenda"><h2>Ihre Einsätze heute</h2>${mine.map(jobCard).join('')}</section>`:''}
 <p class="muted small">Sie sehen nur die Module, die Ihre Administration für Sie freigegeben hat. Prototyp mit Beispieldaten.</p></div>`;
};
function jobCard(a){const o=orderBy(a.o),c=custById(o.c),p=DB.plans.find(x=>x.c===o.c);
 return `<div class="job${a.done?' done':''}"><div class="tm">${hm(a.s)}<small>bis ${hm(a.s+a.l)}</small></div>
 <div><b>${esc(c.name)}</b> <span class="bd ${o.type==='Notfall'?'bad':''}">${esc(o.type)}</span><p class="small">${esc(o.site)}</p><p class="small muted">${esc(o.contact||'')}${o.phone?' · '+esc(o.phone):''}</p>${o.note?`<p class="small">${esc(o.note)}</p>`:''}</div>
 <div class="ja"><a class="btn sm" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(o.site)}" target="_blank" rel="noopener">${ic('route',16)} Route</a>${p&&can('monitoring')?`<button class="btn sm" data-act="go" data-v="monitoring" data-p="${p.id}">${ic('monitoring',16)} Plan</button>`:''}<button class="btn sm ${a.done?'':'dark'}" data-act="apdone" data-id="${a.id}">${a.done?'Erledigt':'Erledigt melden'}</button></div></div>`}

/* Einsatzplanung */
const H0=6,H1=20,SPAN=H1-H0;
V.planung=()=>{
 const day=S.day,dnav=`<div class="dnav"><button class="iconbtn" data-act="day" data-d="-1" aria-label="Vorheriger Tag">${ic('back')}</button><button class="btn sm" data-act="day" data-d="0">Heute</button><button class="iconbtn" data-act="day" data-d="1" aria-label="Nächster Tag">${ic('chev')}</button><b>${fdw(day)}</b></div>`;
 if(!can('planung','w')){
  const mine=DB.aps.filter(a=>a.u===S.u.id&&a.d===day).sort((a,b)=>a.s-b.s);
  return `<div class="wrap"><div class="hd"><div><h1>Meine Einsätze</h1><p class="muted">Ihre Route für den Tag, vom Disponenten geplant.</p></div>${dnav}</div>
  ${mine.length?`<div class="agenda">${mine.map(jobCard).join('')}</div><a class="btn" href="${gmaps(S.u.id,day)}" target="_blank" rel="noopener">${ic('route',18)} Ganze Tagesroute in Google Maps</a>`:'<div class="empty">Für diesen Tag sind keine Einsätze geplant.</div>'}</div>`;
 }
 const us=fieldUsers(),aps=DB.aps.filter(a=>a.d===day&&us.some(u=>u.id===a.u));
 const open=DB.orders.filter(o=>o.t===S.u.t&&o.status==='offen');
 const hrs=[];for(let h=H0;h<H1;h++)hrs.push(h);
 const nl=day===T&&nowH()>H0&&nowH()<H1?`<span class="nowl" style="left:${(nowH()-H0)/SPAN*100}%"></span>`:'';
 return `<div class="wrap"><div class="hd"><div><h1>Einsatzplanung</h1><p class="muted">${us.length} Mitarbeitende · ${aps.length} Termine · Aufträge auf eine Zeile ziehen oder in eine freie Zeit klicken</p></div>${dnav}</div>
 <div class="plan-l"><div class="board" role="region" aria-label="Tagesplan"><div class="bgd">
  <div class="bhead"><div class="bname"><b>Mitarbeitende</b></div><div class="btime">${hrs.map(h=>`<span style="left:${(h-H0)/SPAN*100}%">${pad(h)}:00</span>`).join('')}</div></div>
  ${us.map(u=>{const mine=aps.filter(a=>a.u===u.id),hh=mine.reduce((s,a)=>s+a.l,0);return `<div class="brow"><div class="bname">${av(u)}<div><b>${esc(u.name)}</b><small>${mine.length} Termine · ${String(hh).replace('.',',')} h</small></div>${mine.length?`<button class="btn sm ghost" data-act="route" data-u="${u.id}" aria-label="Route ${esc(u.name)}">${ic('route',16)}</button>`:''}</div>
   <div class="btrack" data-act="slot" data-u="${u.id}">${nl}${mine.map(a=>{const o=orderBy(a.o),c=custById(o.c);return `<button class="ap${a.done?' done':o.type==='Notfall'?' em':''}${a.fresh?' new':''}" draggable="true" data-dap="${a.id}" data-act="apt" data-id="${a.id}" style="left:${(a.s-H0)/SPAN*100}%;width:calc(${a.l/SPAN*100}% - 3px)" title="${esc(c.name)} ${hm(a.s)}–${hm(a.s+a.l)}"><b>${esc(c.name)}</b><span>${hm(a.s)}–${hm(a.s+a.l)} · ${esc(o.type)}</span></button>`}).join('')}</div></div>`}).join('')}
 </div></div>
 <aside class="opn"><div class="hd"><h2>Offene Aufträge <span class="bd ${open.length?'o':''}">${open.length}</span></h2></div>
  ${open.length?open.map(o=>{const c=custById(o.c);return `<div class="oc" draggable="true" data-dord="${o.id}"><div class="r"><b>${esc(c.name)}</b><span class="bd">${esc(o.nr)}</span></div><span class="small">${esc(o.type)} · ${esc(o.site)}</span>${o.note?`<span class="small muted">${esc(o.note)}</span>`:''}<div class="acts"><button class="btn sm dark" data-act="sched" data-o="${o.id}">Einplanen</button></div></div>`}).join(''):'<div class="empty">Alle Aufträge sind eingeplant.</div>'}
  <button class="btn pri" data-act="neworder">${ic('plus',18)} Neuer Auftrag</button></aside></div></div>`;
};
function gmaps(u,d){const t=tenant(),st=DB.aps.filter(a=>a.u===u&&a.d===d).sort((a,b)=>a.s-b.s).map(a=>orderBy(a.o).site);return 'https://www.google.com/maps/dir/'+[t.addr,...st,t.addr].map(encodeURIComponent).join('/')}
const clash=(u,d,s,l,ex)=>DB.aps.find(a=>a.u===u&&a.d===d&&a.id!==ex&&a.s<s+l&&s<a.s+a.l);
const dayCount=(u,d)=>DB.aps.filter(a=>a.u===u&&a.d===d).length;
const nextNr=(pfx,list)=>{const y=new Date().getFullYear();const n=Math.max(0,...list.map(x=>parseInt(String(x.nr).split('-')[2],10)||0))+1;return `${pfx}-${y}-${String(n).padStart(4,'0')}`};
const slotFields=(u,d,t,l=1)=>{const fu=fieldUsers();return `<div class="row4"><div class="fl"><label for="s-u">Mitarbeiter/in</label><select id="s-u" name="u" data-ch="slot"><option value="">Später einplanen</option>${fu.map(x=>`<option value="${x.id}"${x.id===u?' selected':''}>${esc(x.name)} (${dayCount(x.id,d)} Termine)</option>`).join('')}</select></div>
 <div class="fl"><label for="s-d">Datum</label><input id="s-d" name="d" type="date" value="${d}" data-ch="slot"></div>
 <div class="fl"><label for="s-t">Beginn</label><input id="s-t" name="t" type="time" step="900" value="${t}" data-ch="slot"></div>
 <div class="fl"><label for="s-l">Dauer</label><select id="s-l" name="l" data-ch="slot">${DUR.map(x=>`<option value="${x}"${x===l?' selected':''}>${String(x).replace('.',',')} h</option>`).join('')}</select></div></div><p id="s-w" class="warn" hidden></p>`};
function slotCheck(ex){const u=$('#s-u')?.value,w=$('#s-w');if(!w)return;if(!u){w.hidden=true;return}const c=clash(u,$('#s-d').value,toH($('#s-t').value),+$('#s-l').value,ex);if(c){const o=orderBy(c.o);w.textContent=`Überschneidung mit ${custById(o.c).name} (${hm(c.s)}–${hm(c.s+c.l)}). Speichern ist trotzdem möglich.`;w.hidden=false}else w.hidden=true}
function orderDlg(pre={}){
 const cs=custT();
 modal('Neuer Auftrag',`<form id="f" data-f="order" autocomplete="off">
 <fieldset><legend>Rechnungsnehmer</legend>
  <div class="fl"><label for="o-c">Firma oder Name *</label><input id="o-c" name="c" list="o-cl" required data-in="ocust" placeholder="Name eingeben oder bestehenden Kunden wählen" value="${esc(pre.cname||'')}"><datalist id="o-cl">${cs.map(c=>`<option value="${esc(c.name)}"></option>`).join('')}</datalist><span id="o-hit" class="hit" hidden></span></div>
  <div class="fl"><label for="o-a">Rechnungsadresse</label><input id="o-a" name="a" placeholder="Strasse Nr., PLZ Ort" data-in="oaddr"></div></fieldset>
 <fieldset><legend>Einsatzort und Kontakt</legend>
  <label class="chk"><input type="checkbox" id="o-same" checked data-ch="osame"> Einsatzort ist gleich wie Rechnungsadresse</label>
  <div class="fl"><label for="o-s">Einsatzort *</label><input id="o-s" name="s" required placeholder="Strasse Nr., PLZ Ort"></div>
  <div class="row2"><div class="fl"><label for="o-k">Kontaktperson vor Ort</label><input id="o-k" name="k"></div><div class="fl"><label for="o-ty">Auftragsart</label><select id="o-ty" name="ty">${TYPES.map(t=>`<option>${t}</option>`).join('')}</select></div></div>
  <div class="row2"><div class="fl"><label for="o-e">E-Mail</label><input id="o-e" name="e" type="email" inputmode="email"></div><div class="fl"><label for="o-p">Telefon</label><input id="o-p" name="p" type="tel" inputmode="tel"></div></div>
  <div class="fl"><label for="o-n">Bemerkung</label><textarea id="o-n" name="n" rows="2" placeholder="z. B. Mäuse im Keller, Schlüssel beim Hauswart"></textarea></div></fieldset>
 <fieldset><legend>Termin direkt einplanen</legend>${slotFields(pre.u||'',pre.d||S.day,pre.t||'10:00')}</fieldset></form>`,
 `<button class="btn ghost" type="button" data-act="close">Abbrechen</button><button class="btn pri" type="submit" form="f">Auftrag speichern</button>`,true);
}
function schedDlg(oid,u,d,t){
 const open=DB.orders.filter(o=>o.t===S.u.t&&o.status==='offen');
 if(!oid&&!open.length){modal('Termin einplanen','<p>Es gibt keine offenen Aufträge.</p>',`<button class="btn ghost" data-act="close">Schliessen</button><button class="btn pri" data-act="neworder" data-u="${u||''}" data-t="${t||''}">${ic('plus',18)} Neuer Auftrag</button>`);return}
 const o=oid?orderBy(oid):null;
 modal('Termin einplanen',`<form id="f" data-f="sched">
 ${o?`<input type="hidden" name="o" value="${o.id}"><div class="card" style="padding:12px 14px;margin-bottom:14px"><b>${esc(custById(o.c).name)}</b><p class="small">${esc(o.type)} · ${esc(o.site)}</p></div>`
 :`<div class="fl" style="margin-bottom:14px"><label for="s-o">Offener Auftrag</label><select id="s-o" name="o">${open.map(x=>`<option value="${x.id}">${esc(x.nr)} · ${esc(custById(x.c).name)} · ${esc(x.type)}</option>`).join('')}</select></div>`}
 ${slotFields(u||'',d||S.day,t||'08:00')}</form>`,
 `${o?'':`<button class="btn ghost" type="button" data-act="neworder" data-u="${u||''}" data-t="${t||''}">Neuer Auftrag</button>`}<button class="btn ghost" type="button" data-act="close">Abbrechen</button><button class="btn pri" type="submit" form="f">Einplanen</button>`,true);
 slotCheck();
}
function apDlg(id){
 const a=DB.aps.find(x=>x.id===id),o=orderBy(a.o),c=custById(o.c),p=DB.plans.find(x=>x.c===o.c);
 modal(`${o.nr} · ${c.name}`,`<form id="f" data-f="apedit"><input type="hidden" name="id" value="${a.id}">
 <dl class="dl" style="margin-bottom:16px"><dt>Auftrag</dt><dd>${esc(o.type)}${o.note?' · '+esc(o.note):''}</dd><dt>Einsatzort</dt><dd>${esc(o.site)} · <a href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(o.site)}" target="_blank" rel="noopener">Route</a></dd>
 <dt>Kontakt</dt><dd>${esc(o.contact||'–')}</dd><dt>Telefon</dt><dd>${o.phone?`<a href="tel:${esc(o.phone.replace(/\s/g,''))}">${esc(o.phone)}</a>`:'–'}</dd><dt>E-Mail</dt><dd>${o.email?esc(o.email):'–'}</dd><dt>Rechnung an</dt><dd>${esc(c.name)}, ${esc(c.addr)}</dd>
 ${p?`<dt>Plan</dt><dd><a href="#" data-act="go" data-v="monitoring" data-p="${p.id}">${esc(p.n)}</a></dd>`:''}</dl>
 ${slotFields(a.u,a.d,hm(a.s),a.l)}</form>`,
 `<button class="btn ghost bad" type="button" data-act="apdel" data-id="${a.id}">Ausplanen</button><button class="btn ghost" type="button" data-act="apdone" data-id="${a.id}">${a.done?'Wieder öffnen':'Erledigt'}</button><button class="btn pri" type="submit" form="f">Speichern</button>`,true);
 slotCheck(a.id);
}
function routeDlg(u){const x=user(u),aps=DB.aps.filter(a=>a.u===u&&a.d===S.day).sort((a,b)=>a.s-b.s),t=tenant();
 modal(`Route ${x.name}`,`<p class="muted" style="margin-bottom:12px">${fdw(S.day)} · Start und Ende: ${esc(t.addr)}</p><ol class="list" style="padding:0;list-style:none">${aps.map((a,i)=>{const o=orderBy(a.o);return `<li class="li"><span><b>${i+1}. ${hm(a.s)}</b> ${esc(custById(o.c).name)}<br><span class="small muted">${esc(o.site)}</span></span><span class="bd">${String(a.l).replace('.',',')} h</span></li>`}).join('')}</ol>`,
 `<button class="btn ghost" data-act="close">Schliessen</button><a class="btn pri" href="${gmaps(u,S.day)}" target="_blank" rel="noopener">${ic('route',18)} In Google Maps öffnen</a>`)}

/* Monitoring & Karten */
V.monitoring=()=>{
 if(S.param){const p=DB.plans.find(x=>x.id===S.param);if(p){if(ED.p!==p){ED.p=p;ED.vb=null;ED.sel=null;ED.place=null;ED.tool='sel';ED.draft=[]}
  const w=canEd();
  return `<div class="ed">${w?`<div class="edpal"><span class="lab">Artikel antippen oder auf den Plan ziehen</span>${ARTS.map(a=>`<button class="art" draggable="true" data-art="${a.k}" data-k="${a.k}" data-act="edplace">${markIcon(a.k,'#0e2a42')}<span>${esc(a.n)}</span><small>${a.k}</small></button>`).join('')}</div>`:'<div class="edpal"><span class="lab">Nur Ansicht</span><p class="small muted">Sie können Standorte und Flächen ansehen und Kontrollen erfassen.</p></div>'}
  <div class="edc"><div class="edtools">${w?`<button class="tb" data-act="edtool" data-tool="sel">${ic('cursor',18)}<span class="hide-s">Verschieben</span></button><button class="tb" data-act="edtool" data-tool="area">${ic('poly',18)} Fläche zeichnen</button>`:''}<span class="sp"></span><button class="tb i" data-act="edzoom" data-f="0.8" aria-label="Vergrössern">${ic('plus',18)}</button><button class="tb i" data-act="edzoom" data-f="1.25" aria-label="Verkleinern">${ic('minus',18)}</button><button class="tb i" data-act="edfit" aria-label="Ganzen Plan zeigen">${ic('fit',18)}</button></div>
  <svg id="cv" role="img" aria-label="${esc(p.n)}"><g id="cvbg"></g><g id="cvdyn"></g></svg><div class="edhint" id="edhint" hidden></div></div>
  <aside class="edside" id="edside"></aside></div>`}}
 const f=S.pf,ps=plansT().filter(p=>f==='all'||p.kind===f);
 return `<div class="wrap"><div class="hd"><div><h1>Monitoring & Karten</h1><p class="muted">Gebäudepläne mit Fallen und Köderstationen, Karten mit Kontrollflächen.</p></div><div class="acts">${canEd()?`<button class="btn pri" data-act="newplan">${ic('up',18)} Plan oder Karte hochladen</button>`:''}</div></div>
 <div class="tabs" role="tablist">${[['all','Alle'],['plan','Gebäudepläne'],['karte','Karten']].map(([k,l])=>`<button class="${f===k?'on':''}" data-act="pf" data-v="${k}">${l}</button>`).join('')}</div>
 ${ps.length?`<div class="plans">${ps.map(p=>{const b=p.pins.filter(q=>q.st==='befall').length,fa=p.pins.filter(q=>q.st==='faellig').length;return `<button class="pc" data-act="go" data-v="monitoring" data-p="${p.id}"><span class="th"><svg viewBox="0 0 ${p.w} ${p.h}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${bgOf(p)}${p.areas.map(a=>areaSvg(a,p,2.4,false,false,false)).join('')}${p.pins.map(q=>markSvg(q.a,q.x,q.y,2.2,PST[q.st].c)).join('')}</svg></span>
 <span class="pb"><b>${esc(p.n)}</b><span class="small muted">${esc(custById(p.c)?.name||'')} · geändert ${fd(p.upd)}</span><span class="r"><span class="bd">${p.kind==='karte'?'Karte':'Gebäudeplan'}</span><span class="bd">${p.pins.length} Standorte</span>${p.areas.length?`<span class="bd info">${p.areas.length} Flächen</span>`:''}${b?`<span class="bd bad">${b}× Befall</span>`:''}${fa?`<span class="bd warn">${fa} fällig</span>`:''}</span></span></button>`}).join('')}</div>`:'<div class="empty">Noch keine Pläne. Laden Sie einen Gebäudeplan oder eine Karte als Bild hoch.</div>'}</div>`;
};
function planDlg(){const cs=custT();
 modal('Plan oder Karte hochladen',`<form id="f" data-f="plan">
 <div class="fl"><label for="p-n">Bezeichnung *</label><input id="p-n" name="n" required placeholder="z. B. Hotel Bellevue, Untergeschoss"></div>
 <div class="fl" style="margin-top:12px"><label for="p-c">Kunde</label><select id="p-c" name="c">${cs.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
 <div class="fl" style="margin-top:12px"><span class="lab">Art</span><div class="seg"><label class="chk"><input type="radio" name="k" value="plan" checked> Gebäudeplan (Fallen, Köderboxen)</label><label class="chk"><input type="radio" name="k" value="karte"> Karte / Gelände (Flächen)</label></div></div>
 <div class="fl" style="margin-top:12px"><label for="p-f">Datei (PNG oder JPG)</label><input id="p-f" name="f" type="file" accept="image/png,image/jpeg,image/webp"><span class="small muted">Ohne Datei wird ein Beispielplan verwendet. PDF-Import ist in der Produktversion vorgesehen.</span></div>
 <div class="fl" style="margin-top:12px"><label for="p-m">Breite des Plans in Metern (für Flächenberechnung)</label><input id="p-m" name="m" type="number" min="1" step="0.1" inputmode="decimal" placeholder="z. B. 48"></div></form>`,
 `<button class="btn ghost" type="button" data-act="close">Abbrechen</button><button class="btn pri" type="submit" form="f">Plan öffnen</button>`)}

/* Kunden */
V.kunden=()=>{
 const q=S.q.toLowerCase(),cs=custT().filter(c=>!q||(c.name+c.addr+c.contact).toLowerCase().includes(q)),sel=S.param?custById(S.param):null;
 const w=can('kunden','w');
 const det=sel?(()=>{const os=DB.orders.filter(o=>o.c===sel.id),ps=DB.plans.filter(p=>p.c===sel.id),ds=DB.docs.filter(d=>d.c===sel.id);
  return `<div class="card"><div class="hd"><div><h2>${esc(sel.name)}</h2><p class="muted small">${esc(sel.type)}</p></div>${can('planung','w')?`<button class="btn pri sm" data-act="neworder" data-c="${sel.id}">${ic('plus',16)} Auftrag</button>`:''}</div>
  <dl class="dl"><dt>Adresse</dt><dd>${esc(sel.addr)}</dd><dt>Kontakt</dt><dd>${esc(sel.contact)}</dd><dt>Telefon</dt><dd><a href="tel:${esc(sel.phone.replace(/\s/g,''))}">${esc(sel.phone)}</a></dd><dt>E-Mail</dt><dd>${esc(sel.email)}</dd></dl>
  <h3 style="margin:18px 0 8px">Aufträge</h3><div class="list">${os.length?os.map(o=>{const a=DB.aps.find(x=>x.o===o.id);return `<div class="li"><span><b>${esc(o.nr)}</b> ${esc(o.type)}<br><span class="small muted">${a?fdw(a.d)+' '+hm(a.s)+' · '+esc(user(a.u).name):'noch nicht eingeplant'}</span></span><span class="bd ${o.status==='offen'?'o':''}">${o.status}</span></div>`}).join(''):'<p class="muted small">Keine Aufträge.</p>'}</div>
  ${ps.length&&can('monitoring')?`<h3 style="margin:18px 0 8px">Pläne</h3><div class="list">${ps.map(p=>`<button class="li" style="cursor:pointer;font:inherit;color:inherit;text-align:left" data-act="go" data-v="monitoring" data-p="${p.id}"><span>${esc(p.n)}</span><span class="bd">${p.pins.length} Standorte</span></button>`).join('')}</div>`:''}
  ${ds.length&&can('buchhaltung')?`<h3 style="margin:18px 0 8px">Belege</h3><div class="list">${ds.map(d=>`<div class="li"><span>${esc(d.nr)}</span><span>${chf(docTotal(d).brutto)}</span></div>`).join('')}</div>`:''}</div>`})():'';
 return `<div class="wrap"><div class="hd"><div><h1>Kunden</h1><p class="muted">${custT().length} Rechnungsnehmer mit Einsatzorten und Kontakten</p></div><div class="acts">${w?`<button class="btn" data-act="newcust">${ic('plus',18)} Neuer Kunde</button>`:''}</div></div>
 <div class="search"><label class="hide-s" for="k-q" hidden>Suche</label>${ic('search',18)}<input id="k-q" type="search" placeholder="Name, Adresse oder Kontakt suchen" value="${esc(S.q)}" data-in="q"></div>
 <div class="${sel?'side2':''}"><div class="tw"><table class="t stack"><thead><tr><th>Kunde</th><th>Kontakt</th><th>Telefon</th><th>Art</th></tr></thead><tbody>${cs.map(c=>`<tr class="click" data-act="go" data-v="kunden" data-p="${c.id}"><td><div class="cellname"><span><b>${esc(c.name)}</b><span>${esc(c.addr)}</span></span></div></td><td>${esc(c.contact)}</td><td style="white-space:nowrap">${esc(c.phone)}</td><td><span class="bd">${esc(c.type)}</span></td></tr>`).join('')||'<tr><td colspan="4" class="muted">Keine Treffer.</td></tr>'}</tbody></table></div>${det}</div></div>`;
};

/* Lager */
V.lager=()=>{
 const its=DB.items.filter(i=>i.t===S.u.t),low=its.filter(i=>i.stock<i.min),show=S.low?low:its,w=can('lager','w');
 return `<div class="wrap"><div class="hd"><div><h1>Lagerverwaltung</h1><p class="muted">Bestände im Hauptlager und Giftschrank</p></div><div class="acts">${w?`<button class="btn" data-act="newitem">${ic('plus',18)} Artikel erfassen</button>`:''}</div></div>
 <div class="kpis"><div class="kpi"><b>${its.length}</b><span>Artikel</span></div><div class="kpi ${low.length?'bad':''}"><b>${low.length}</b><span>unter Mindestbestand</span></div><div class="kpi"><b>${DB.moves.filter(m=>m.t===S.u.t&&m.d===T).length}</b><span>Buchungen heute</span></div></div>
 <label class="chk"><input type="checkbox" data-ch="low" ${S.low?'checked':''}> Nur Artikel unter Mindestbestand zeigen</label>
 <div class="side2"><div class="tw"><table class="t stack"><thead><tr><th>Artikel</th><th>Lagerort</th><th class="num">Bestand</th><th class="num">Minimum</th>${w?'<th>Buchen</th>':''}</tr></thead><tbody>
 ${show.map(i=>`<tr class="${i.stock<i.min?'low':''}"><td><div class="cellname"><span><b>${esc(i.n)}</b><span>Art.-Nr. ${esc(i.nr)}</span></span></div></td><td>${esc(i.loc)}</td><td class="num"><b>${String(i.stock).replace('.',',')}</b> ${esc(i.unit)} ${i.stock<i.min?'<span class="bd bad">nachbestellen</span>':''}</td><td class="num">${i.min}</td>${w?`<td><span class="qty"><button class="btn sm" data-act="stock" data-id="${i.id}" data-d="-1" aria-label="Eins abbuchen">${ic('minus',16)}</button><button class="btn sm" data-act="stock" data-id="${i.id}" data-d="1" aria-label="Eins zubuchen">${ic('plus',16)}</button></span></td>`:''}</tr>`).join('')}</tbody></table></div>
 <div class="card"><h2>Letzte Bewegungen</h2><div class="list">${DB.moves.filter(m=>m.t===S.u.t).slice(0,8).map(m=>`<div class="li"><span><b>${esc(m.x)}</b><br><span class="small muted">${esc(m.w)} · ${esc(m.r)}</span></span><span class="small muted">${fd(m.d)}</span></div>`).join('')}</div></div></div></div>`;
};

/* Buchhaltung */
const docTotal=d=>{const n=d.lines.reduce((s,l)=>s+l[1]*l[2],0),m=Math.round(n*0.081*20)/20;return {netto:n,mwst:m,brutto:n+m}};
const DST={entwurf:['Entwurf',''],versendet:['Versendet','info'],bezahlt:['Bezahlt','ok'],angenommen:['Angenommen','ok'],abgelehnt:['Abgelehnt','bad']};
const INTEG=[['bexio','bexio','#0aa37f','Kontakte, Rechnungen, Artikel und Zahlungen synchronisieren (OAuth 2.0)'],['abacus','Abacus','#c8102e','Debitoren und Belege an Abacus übergeben'],['rma','Run my Accounts','#2b6cb0','Belege automatisch an die Treuhand senden'],['klara','KLARA','#5a3fc0','Rechnungen und Kunden abgleichen'],['banana','Banana','#e0a100','Buchungsexport für Banana Buchhaltung'],['sage','Sage 50','#00a651','Export im Sage-Format']];
V.buchhaltung=()=>{
 const tab=S.tab||'R',ds=DB.docs.filter(d=>d.t===S.u.t),w=can('buchhaltung','w');
 const openR=ds.filter(d=>d.k==='R'&&d.st==='versendet'),over=openR.filter(d=>daysTo(d.due)<0),paid=ds.filter(d=>d.k==='R'&&d.st==='bezahlt');
 const sum=a=>a.reduce((s,d)=>s+docTotal(d).brutto,0);
 const list=ds.filter(d=>d.k===tab);
 return `<div class="wrap"><div class="hd"><div><h1>Buchhaltung</h1><p class="muted">Offerten und Rechnungen mit Schweizer QR-Rechnung, MWST 8,1 %</p></div><div class="acts">${w?`<button class="btn" data-act="newdoc" data-k="O">${ic('plus',18)} Offerte</button><button class="btn pri" data-act="newdoc" data-k="R">${ic('plus',18)} Rechnung</button>`:''}</div></div>
 <div class="kpis"><div class="kpi"><b>${chf(sum(openR))}</b><span>offen (${openR.length} Rechnungen)</span></div><div class="kpi ${over.length?'bad':''}"><b>${chf(sum(over))}</b><span>überfällig (${over.length})</span></div><div class="kpi"><b>${chf(sum(paid))}</b><span>bezahlt (${paid.length})</span></div><div class="kpi"><b>${ds.filter(d=>d.k==='O'&&d.st==='versendet').length}</b><span>Offerten in Prüfung beim Kunden</span></div></div>
 <div class="tabs">${[['R','Rechnungen'],['O','Offerten'],['X','Schnittstellen']].map(([k,l])=>`<button class="${tab===k?'on':''}" data-act="tab" data-v="${k}">${l}</button>`).join('')}</div>
 ${tab==='X'?`<p class="muted">Verbinden Sie Trick2 mit Ihrer Buchhaltung. Kunden und Rechnungen werden dann automatisch übertragen.</p><div class="integ">${INTEG.map(([k,n,c,d])=>`<div class="card"><div class="hd" style="margin:0"><span class="logo-b" style="background:${c}">${esc(n.slice(0,2))}</span>${DB.integ[k]?'<span class="bd ok dot">Verbunden</span>':'<span class="bd">Nicht verbunden</span>'}</div><b>${esc(n)}</b><p class="small muted">${esc(d)}</p>${isAdmin()?`<button class="btn sm ${DB.integ[k]?'':'dark'}" data-act="integ" data-k="${k}">${DB.integ[k]?'Trennen':'Verbinden'}</button>`:'<p class="small muted">Verbinden kann nur die Administration.</p>'}</div>`).join('')}</div>`
 :`<div class="tw"><table class="t stack"><thead><tr><th>Nummer</th><th>Kunde</th><th>Datum</th><th>${tab==='R'?'Fällig':'Gültig bis'}</th><th class="num">Betrag</th><th>Status</th><th></th></tr></thead><tbody>
 ${list.map(d=>{const ov=d.k==='R'&&d.st==='versendet'&&daysTo(d.due)<0;const[s,b]=ov?['Überfällig','bad']:DST[d.st];return `<tr><td><b>${esc(d.nr)}</b></td><td>${esc(custById(d.c).name)}</td><td>${fd(d.date)}</td><td>${fd(d.due)}</td><td class="num">${chf(docTotal(d).brutto)}</td><td><span class="bd ${b} dot">${s}</span></td><td style="text-align:right;white-space:nowrap">${w?`${d.st==='entwurf'?`<button class="btn sm dark" data-act="docsend" data-id="${d.id}">Versenden</button>`:''}${d.k==='R'&&d.st==='versendet'?`<button class="btn sm" data-act="docpaid" data-id="${d.id}">Bezahlt</button>`:''}${d.k==='O'&&d.st==='angenommen'?`<button class="btn sm" data-act="doc2r" data-id="${d.id}">In Rechnung</button>`:''} <button class="btn sm ghost" data-act="docopen" data-id="${d.id}">Öffnen</button>`:''}</td></tr>`}).join('')}</tbody></table></div>`}</div>`;
};
function docDlg(k,id){
 const d=id?DB.docs.find(x=>x.id===id):{k,c:custT()[0].id,lines:[['',1,0]],st:'entwurf'};
 S.dl=d.lines.map(l=>[...l]);S.dk=d;
 modal(`${id?d.nr:(k==='R'?'Neue Rechnung':'Neue Offerte')}`,`<form id="f" data-f="doc"><input type="hidden" name="id" value="${id||''}"><input type="hidden" name="k" value="${d.k}">
 <div class="row2"><div class="fl"><label for="d-c">Kunde</label><select id="d-c" name="c">${custT().map(c=>`<option value="${c.id}"${c.id===d.c?' selected':''}>${esc(c.name)}</option>`).join('')}</select></div><div class="fl"><label for="d-z">Zahlbar innert</label><select id="d-z" name="z"><option value="30">30 Tagen</option><option value="10">10 Tagen</option><option value="60">60 Tagen</option></select></div></div>
 <h3 style="margin:18px 0 8px">Positionen</h3><div id="dlines"></div><button class="btn sm" type="button" data-act="dladd">${ic('plus',16)} Position</button>
 <div id="dsum" style="margin-top:14px"></div><p class="small muted" style="margin-top:8px">Die Rechnung enthält einen Schweizer QR-Zahlteil. Im Prototyp wird keine E-Mail versendet.</p></form>`,
 `<button class="btn ghost" type="button" data-act="close">Abbrechen</button><button class="btn" type="submit" form="f" name="send" value="0">Speichern</button><button class="btn pri" type="submit" form="f" name="send" value="1">Speichern und senden</button>`,true);
 dlRender();
}
function dlRender(){const el=$('#dlines');if(!el)return;
 el.innerHTML=S.dl.map((l,i)=>`<div class="row4" style="margin-bottom:8px;align-items:end"><div class="fl"><label for="dl-t${i}">Leistung</label><input id="dl-t${i}" value="${esc(l[0])}" data-in="dl" data-i="${i}" data-f="0" placeholder="z. B. Monitoring-Kontrolle"></div><div class="fl"><label for="dl-q${i}">Menge</label><input id="dl-q${i}" type="number" step="0.5" min="0" value="${l[1]}" data-in="dl" data-i="${i}" data-f="1"></div><div class="fl"><label for="dl-p${i}">Preis Fr.</label><input id="dl-p${i}" type="number" step="0.05" min="0" value="${l[2]}" data-in="dl" data-i="${i}" data-f="2"></div><button class="btn sm ghost bad" type="button" data-act="dldel" data-i="${i}" aria-label="Position löschen">${ic('trash',16)}</button></div>`).join('');dlSum()}
function dlSum(){const t=docTotal({lines:S.dl});const el=$('#dsum');if(el)el.innerHTML=`<div class="dl" style="justify-content:end"><dt>Netto</dt><dd class="num">${chf(t.netto)}</dd><dt>MWST 8,1 %</dt><dd class="num">${chf(t.mwst)}</dd><dt><b>Total</b></dt><dd class="num"><b>${chf(t.brutto)}</b></dd></div>`}

/* Zeiterfassung */
V.zeit=()=>{
 const u=S.u,r=running(u.id),mon=addD(TD,-((TD.getDay()+6)%7)),days=[0,1,2,3,4].map(i=>ymd(addD(mon,i)));
 const wk=days.reduce((s,d)=>s+hoursOn(u.id,d),0),today=DB.tl.filter(e=>e.u===u.id&&e.d===T);
 const team=isAdmin()||u.mods.planung==='w';
 return `<div class="wrap"><div class="hd"><div><h1>Zeiterfassung</h1><p class="muted">${fdw(T)}</p></div></div>
 <div class="two"><div class="card"><div class="stamp"><button class="stampbtn ${r?'out':''}" data-act="stamp">${r?'Ausstempeln':'Einstempeln'}</button>
 <div><p class="muted">${r?`Eingestempelt seit ${r.f}`:'Nicht eingestempelt'}</p><div class="clock" data-since="${r?r.f:''}">${r?hm(Math.max(0,nowH()-toH(r.f))):'0:00'}</div><p class="muted small">Heute total ${hm(hoursOn(u.id,T))} h</p></div></div>
 <h3 style="margin:18px 0 8px">Heute</h3><div class="list">${today.length?today.map(e=>`<div class="li"><span>${e.f} – ${e.to||'läuft'}</span><span class="bd">${hm(Math.max(0,(e.to?toH(e.to):nowH())-toH(e.f)))} h</span></div>`).join(''):'<p class="muted small">Noch keine Einträge.</p>'}</div></div>
 <div class="card"><div class="hd"><h2>Diese Woche</h2><span class="bd ${wk>=42?'ok':''}">${hm(wk)} von 42:00 h</span></div><div class="bars">${days.map(d=>{const h=hoursOn(u.id,d);return `<div class="bar"><span>${DOW[pd(d).getDay()]}</span><span class="tr"><i style="width:${Math.min(100,h/10*100)}%"></i><span class="soll" style="left:84%"></span></span><span class="v">${hm(h)} h</span></div>`}).join('')}</div><p class="small muted" style="margin-top:10px">Orange Markierung: Sollzeit 8:24 h pro Tag</p></div></div>
 ${team?`<div class="tw"><table class="t stack"><thead><tr><th>Mitarbeiter/in</th><th>Status</th><th class="num">Heute</th><th class="num">Woche</th></tr></thead><tbody>${tUsers().map(x=>{const rr=running(x.id);return `<tr><td><div class="cellname">${av(x,'s')}<b>${esc(x.name)}</b></div></td><td>${rr?`<span class="bd ok dot">seit ${rr.f}</span>`:'<span class="bd">abwesend</span>'}</td><td class="num">${hm(hoursOn(x.id,T))}</td><td class="num">${hm(days.reduce((s,d)=>s+hoursOn(x.id,d),0))}</td></tr>`}).join('')}</tbody></table></div>`:''}</div>`;
};

/* Fahrzeuge */
const due=(s,warn=30)=>{const n=daysTo(s);return n<0?`<span class="bd bad">${fd(s)} überfällig</span>`:n<warn?`<span class="bd warn">${fd(s)}</span>`:`<span>${fd(s)}</span>`};
V.fahrzeuge=()=>{const vs=DB.vehicles.filter(v=>v.t===S.u.t),w=can('fahrzeuge','w');
 return `<div class="wrap"><div class="hd"><div><h1>Fahrzeuge</h1><p class="muted">Flotte, MFK-Termine, Service und Fahrzeugausweise</p></div></div>
 <div class="vgrid">${vs.map(v=>`<div class="card"><div class="hd" style="margin-bottom:10px"><span class="plate">${esc(v.plate)}</span><span class="bd">${num(v.km)} km</span></div><b>${esc(v.model)}</b><p class="small muted">Fahrer/in: ${esc(user(v.u)?.name||'–')}</p>
 <dl class="dl" style="margin-top:10px"><dt>MFK</dt><dd>${due(v.mfk)}</dd><dt>Service</dt><dd>${due(v.svc,14)}</dd></dl>
 <div class="vdoc">${v.doc?.url?`<img src="${esc(v.doc.url)}" alt="Fahrzeugausweis ${esc(v.plate)}">`:ic('file',26)}<span style="flex:1;min-width:0"><b class="small">Fahrzeugausweis</b><br><span class="small muted" style="overflow-wrap:anywhere">${v.doc?esc(v.doc.name):'noch nicht hochgeladen'}</span></span>${w?`<label class="btn sm upl">${ic('up',16)} ${v.doc?'Ersetzen':'Hochladen'}<input type="file" accept="image/*,application/pdf" data-ch="vdoc" data-id="${v.id}" aria-label="Fahrzeugausweis ${esc(v.plate)} hochladen"></label>`:''}</div></div>`).join('')}</div></div>`};

/* Maschinen */
V.maschinen=()=>{const ms=DB.machines.filter(m=>m.t===S.u.t),w=can('maschinen','w');
 const loc=l=>{const v=DB.vehicles.find(x=>x.id===l);return v?`Fahrzeug ${v.plate}`:l};
 return `<div class="wrap"><div class="hd"><div><h1>Maschinen</h1><p class="muted">Geräte, Standort und Wartungsintervalle</p></div></div>
 <div class="tw"><table class="t stack"><thead><tr><th>Gerät</th><th>Standort</th><th>Nächste Wartung</th><th>Status</th>${w?'<th></th>':''}</tr></thead><tbody>${ms.map(m=>`<tr><td><div class="cellname"><span><b>${esc(m.n)}</b><span>SN ${esc(m.sn)}</span></span></div></td><td>${esc(loc(m.loc))}</td><td>${due(m.next,14)}</td><td><span class="bd ${m.st==='bereit'?'ok':m.st==='im Einsatz'?'info':'warn'} dot">${esc(m.st)}</span></td>${w?`<td style="text-align:right"><button class="btn sm" data-act="maint" data-id="${m.id}">Wartung erledigt</button></td>`:''}</tr>`).join('')}</tbody></table></div></div>`};

/* Mitarbeiterbereich */
const missingDocs=u=>{const t=DB.tenants.find(x=>x.id===u.t);return (t?.docs||[]).filter(ty=>{const d=DB.edocs.find(e=>e.u===u.id&&e.ty===ty);return !d||(d.exp&&daysTo(d.exp)<0)})};
V.personal=()=>{const u=S.u,t=tenant();
 const st=(uu,ty)=>{const d=DB.edocs.find(e=>e.u===uu.id&&e.ty===ty);if(!d)return ['fehlt','bad'];if(d.exp&&daysTo(d.exp)<0)return ['abgelaufen','bad'];if(d.exp&&daysTo(d.exp)<45)return ['läuft ab','warn'];return ['vorhanden','ok']};
 return `<div class="wrap"><div class="hd"><div><h1>Mitarbeiterbereich</h1><p class="muted">Ihre Dokumente. Sichtbar nur für Sie und die Administration.</p></div></div>
 <div class="card"><div class="hd"><div class="cellname">${av(u)}<span><b>${esc(u.name)}</b><span>${esc(u.title)} · ${esc(u.email)}</span></span></div></div>
 <div class="list">${t.docs.map(ty=>{const d=DB.edocs.find(e=>e.u===u.id&&e.ty===ty),[s,b]=st(u,ty);return `<div class="li"><span style="min-width:0"><b>${esc(ty)}</b><br><span class="small muted" style="overflow-wrap:anywhere">${d?`${esc(d.file)} · hochgeladen ${fd(d.d)}${d.exp?' · gültig bis '+fd(d.exp):''}`:'Noch nicht hochgeladen'}</span></span><span style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end"><span class="bd ${b} dot">${s}</span><label class="btn sm upl">${ic('up',16)} ${d?'Ersetzen':'Hochladen'}<input type="file" accept="image/*,application/pdf" data-ch="edoc" data-ty="${esc(ty)}" aria-label="${esc(ty)} hochladen"></label></span></div>`}).join('')}</div></div>
 ${isAdmin()?`<h2>Team-Übersicht</h2><div class="tw"><table class="t mx"><thead><tr><th>Mitarbeiter/in</th>${t.docs.map(ty=>`<th>${esc(ty)}</th>`).join('')}</tr></thead><tbody>${tUsers().map(x=>`<tr><td><div class="cellname">${av(x,'s')}<b>${esc(x.name)}</b></div></td>${t.docs.map(ty=>{const[s,b]=st(x,ty);return `<td><span class="bd ${b}">${s}</span></td>`}).join('')}</tr>`).join('')}</tbody></table></div>`:''}</div>`};

/* Nachrichten */
const chatName=c=>c.kind==='dm'?user(c.m.find(x=>x!==S.u.id)||S.u.id).name:c.n;
const chatIcon=c=>c.kind==='dm'?av(user(c.m.find(x=>x!==S.u.id)||S.u.id)):`<span class="gi">${ic(c.kind==='all'?'users':'chat',18)}</span>`;
V.chat=()=>{
 const cs=myChats().sort((a,b)=>(b.msgs.at(-1)?.at||'').localeCompare(a.msgs.at(-1)?.at||'')),c=S.param?cs.find(x=>x.id===S.param):null;
 if(c)DB.read[S.u.id][c.id]=c.msgs.length;
 let last='';
 return `<div class="chat${c?' open':''}"><div class="clist"><div class="hd"><h2>Chats</h2><span style="display:flex;gap:6px">${isAdmin()?`<button class="btn sm" data-act="newgroup">${ic('users',16)} Gruppe</button>`:''}<button class="btn sm pri" data-act="newdm">${ic('plus',16)} Neu</button></span></div>
 ${cs.map(x=>{const n=unread(x),l=x.msgs.at(-1);return `<button class="citem${c===x?' on':''}" data-act="go" data-v="chat" data-p="${x.id}">${chatIcon(x)}<span class="ct"><b>${esc(chatName(x))}</b><span>${l?esc((l.u===S.u.id?'Sie: ':first(user(l.u).name)+': ')+l.x):'Noch keine Nachrichten'}</span></span>${n?`<span class="bd o">${n}</span>`:''}</button>`}).join('')}</div>
 <div class="cpane">${c?`<div class="chd"><button class="iconbtn cback" data-act="go" data-v="chat" aria-label="Zurück zu den Chats">${ic('back')}</button>${chatIcon(c)}<div class="t"><b>${esc(chatName(c))}</b><span>${c.kind==='dm'?esc(user(c.m.find(x=>x!==S.u.id)).title):c.m.map(x=>first(user(x).name)).join(', ')}</span></div>${isAdmin()&&c.kind!=='dm'?`<button class="btn sm" data-act="members" data-id="${c.id}">Mitglieder</button>`:''}</div>
 <div class="msgs" id="msgs">${c.msgs.map(m=>{const d=m.at.slice(0,10),sep=d!==last?`<span class="dsep">${d===T?'Heute':fdw(d)}</span>`:'';last=d;const me=m.u===S.u.id;return `${sep}<div class="msg${me?' me':''}">${c.kind!=='dm'&&!me?`<small>${esc(user(m.u).name)}</small>`:''}${esc(m.x)}<small style="text-align:right;margin:2px 0 0">${m.at.slice(11)}</small></div>`}).join('')}</div>
 <form class="comp" data-f="msg" autocomplete="off"><label for="msg-in" hidden>Nachricht</label><input id="msg-in" name="x" placeholder="Nachricht schreiben" required><button class="btn pri" type="submit" aria-label="Senden">${ic('send',18)}</button></form>`
 :`<div class="empty" style="margin:auto;border:0">Wählen Sie links einen Chat oder starten Sie eine neue Nachricht.</div>`}</div></div>`;
};

/* Verwaltung (Firmen-Admin) */
V.verwaltung=()=>{const t=tenant(),us=tUsers(),used=usedLic(t),p=DB.sys.price;
 const cyc=v=>v==='w'?['w','Bearbeiten']:v==='r'?['r','Sehen']:['','–'];
 const avail=MODS.filter(m=>t.mods.includes(m.id));
 return `<div class="wrap"><div class="hd"><div><h1>Verwaltung</h1><p class="muted">${esc(t.name)} · Benutzer, Rechte und Lizenzen</p></div><div class="acts"><button class="btn pri" data-act="newuser">${ic('plus',18)} Mitarbeiter anlegen</button></div></div>
 <div class="card"><div class="lic"><div><span class="big">${used} / ${t.lic}</span><p class="muted small">Lizenzen genutzt</p></div><div class="meter"><i style="width:${Math.min(100,used/t.lic*100)}%"></i></div>
 <div><span class="qty"><button class="btn sm" data-act="lic" data-d="-1" aria-label="Eine Lizenz weniger">${ic('minus',16)}</button><b style="min-width:3ch;text-align:center">${t.lic}</b><button class="btn sm" data-act="lic" data-d="1" aria-label="Eine Lizenz mehr">${ic('plus',16)}</button></span><p class="small muted">${chf(t.lic*p)} pro Jahr · ${chf(p)} je Lizenz · verlängert am ${fd(t.until)}</p></div></div></div>
 <h2>Benutzer</h2><div class="tw"><table class="t stack"><thead><tr><th>Name</th><th>Login</th><th>Rolle</th><th>Status</th><th></th></tr></thead><tbody>${us.map(u=>`<tr><td><div class="cellname">${av(u,'s')}<span><b>${esc(u.name)}</b><span>${esc(u.title)}</span></span></div></td><td style="overflow-wrap:anywhere">${esc(u.email)}</td><td>${u.role==='admin'?'<span class="bd o">Admin</span>':'<span class="bd">Mitarbeiter/in</span>'}</td><td>${u.active?'<span class="bd ok dot">aktiv</span>':'<span class="bd">deaktiviert</span>'}</td><td style="text-align:right"><button class="btn sm" data-act="edituser" data-id="${u.id}">Bearbeiten</button></td></tr>`).join('')}</tbody></table></div>
 <div class="hd"><div><h2>Rechte pro Modul</h2><p class="muted small">Klick wechselt: kein Zugriff → Sehen → Bearbeiten. Module ohne Zugriff erscheinen beim Mitarbeitenden nicht als Kachel.</p></div></div>
 <div class="tw"><table class="t mx"><thead><tr><th>Mitarbeiter/in</th>${avail.map(m=>`<th>${ic(m.id,18)}${m.n}</th>`).join('')}</tr></thead><tbody>${us.filter(u=>u.role!=='admin').map(u=>`<tr><td><div class="cellname">${av(u,'s')}<span><b>${esc(u.name)}</b><span>${esc(u.title)}</span></span></div></td>${avail.map(m=>{const[c,l]=cyc(u.mods[m.id]);return `<td><button class="pm ${c}" data-act="perm" data-u="${u.id}" data-m="${m.id}" aria-label="${esc(u.name)}, ${m.n}: ${l}">${l}</button></td>`}).join('')}</tr>`).join('')}</tbody></table></div>
 <div class="card"><div class="hd"><div><h2>Artikel für Monitoringpläne</h2><p class="muted small">Diese Artikel erscheinen im Planeditor. Kürzel ergeben die Nummer, z. B. KBK001.</p></div><button class="btn sm" data-act="newart">${ic('plus',16)} Artikel</button></div><div class="chips">${ARTS.map(a=>`<span class="bd">${markIcon(a.k,'#0e2a42')} ${esc(a.n)} (${a.k})</span>`).join('')}</div></div></div>`;
};
function userDlg(id){const u=id?user(id):null,t=tenant();
 if(!u&&usedLic(t)>=t.lic){modal('Alle Lizenzen belegt',`<p>Sie nutzen ${usedLic(t)} von ${t.lic} Lizenzen. Für einen weiteren Mitarbeiter benötigen Sie eine zusätzliche Lizenz (${chf(DB.sys.price)} pro Jahr, anteilig verrechnet).</p>`,`<button class="btn ghost" data-act="close">Abbrechen</button><button class="btn pri" data-act="lic" data-d="1" data-then="newuser">1 Lizenz dazukaufen</button>`);return}
 const pw=Math.random().toString(36).slice(2,6)+'-'+Math.random().toString(36).slice(2,6).toUpperCase();
 modal(u?`${u.name} bearbeiten`:'Mitarbeiter anlegen',`<form id="f" data-f="user"><input type="hidden" name="id" value="${u?u.id:''}">
 <div class="row2"><div class="fl"><label for="u-n">Vor- und Nachname *</label><input id="u-n" name="n" required value="${esc(u?.name||'')}"></div><div class="fl"><label for="u-t">Funktion</label><input id="u-t" name="t" value="${esc(u?.title||'')}" placeholder="z. B. Techniker"></div></div>
 <div class="fl" style="margin-top:12px"><label for="u-e">E-Mail (Login) *</label><input id="u-e" name="e" type="email" required value="${esc(u?.email||'')}"></div>
 ${u?'':`<div class="fl" style="margin-top:12px"><label for="u-p">Rechte-Vorlage</label><select id="u-p" name="p">${Object.entries(PRE_N).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></div>`}
 <label class="chk" style="margin-top:12px"><input type="checkbox" name="adm" ${u?.role==='admin'?'checked':''}> Administrator (sieht alles, verwaltet Benutzer und Rechte)</label>
 ${u?`<label class="chk" style="margin-top:10px"><input type="checkbox" name="act" ${u.active?'checked':''}> Zugang aktiv (deaktivierte Benutzer brauchen keine Lizenz)</label>
 <label class="chk" style="margin-top:10px"><input type="checkbox" name="field" ${u.field?'checked':''}> Erscheint in der Einsatzplanung</label>`:''}
 <div class="fl" style="margin-top:14px"><span class="lab">${u?'Neues Startpasswort (wird beim Speichern gesetzt, falls angehakt)':'Startpasswort'}</span><span class="pw">${pw}</span><input type="hidden" name="pw" value="${pw}">${u?'<label class="chk"><input type="checkbox" name="reset"> Passwort zurücksetzen</label>':''}<span class="small muted">Der Mitarbeiter muss das Passwort beim ersten Login ändern.</span></div></form>`,
 `<button class="btn ghost" type="button" data-act="close">Abbrechen</button><button class="btn pri" type="submit" form="f">${u?'Speichern':'Anlegen'}</button>`)}

/* Superadmin */
V.superadmin=()=>{const ts=DB.tenants,p=DB.sys.price,act=ts.filter(t=>t.status==='aktiv');
 const lic=act.reduce((s,t)=>s+t.lic,0),used=ts.reduce((s,t)=>s+usedLic(t),0);
 const br={};ts.forEach(t=>{br[t.branche]=(br[t.branche]||0)+t.lic});const bmax=Math.max(...Object.values(br));
 const stB={aktiv:['aktiv','ok'],test:['Testphase','info'],gesperrt:['gesperrt','bad']};
 return `<div class="wrap"><div class="hd"><div><h1>Superadmin</h1><p class="muted">Alle Firmen, Abos und Lizenzen der Plattform</p></div><div class="acts"><button class="btn pri" data-act="newtenant">${ic('plus',18)} Neue Firma</button></div></div>
 <div class="kpis"><div class="kpi"><b>${chf(lic*p)}</b><span>Jahresumsatz aus aktiven Abos</span></div><div class="kpi"><b>${act.length} / ${ts.length}</b><span>Firmen aktiv</span></div><div class="kpi"><b>${num(lic)}</b><span>Lizenzen verkauft (aktiv)</span></div><div class="kpi"><b>${num(used)}</b><span>Benutzer insgesamt</span></div></div>
 <div class="tw"><table class="t stack"><thead><tr><th>Firma</th><th>Admin</th><th class="num">Lizenzen</th><th>Abo bis</th><th>Status</th><th></th></tr></thead><tbody>${ts.map(t=>{const a=DB.users.find(u=>u.t===t.id&&u.role==='admin');return `<tr><td><div class="cellname"><span><b>${esc(t.name)}</b><span>${esc(t.branche)} · seit ${fd(t.since)}</span></span></div></td><td>${a?esc(a.name):'<span class="muted">–</span>'}</td><td class="num">${usedLic(t)} / ${t.lic}</td><td>${due(t.until)}</td><td><span class="bd ${stB[t.status][1]} dot">${stB[t.status][0]}</span></td><td style="text-align:right;white-space:nowrap">${a?`<button class="btn sm" data-act="imp" data-t="${t.id}">Öffnen</button> `:''}<button class="btn sm dark" data-act="tenant" data-t="${t.id}">Verwalten</button></td></tr>`}).join('')}</tbody></table></div>
 <div class="two"><div class="card"><h2>Lizenzen nach Branche</h2><div class="bars">${Object.entries(br).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`<div class="bar" style="grid-template-columns:minmax(0,11em) minmax(0,1fr) 3em"><span>${esc(k)}</span><span class="tr"><i style="width:${v/bmax*100}%"></i></span><span class="v">${v}</span></div>`).join('')}</div>
 <div class="fl" style="margin-top:18px"><label for="sa-p">Preis pro Lizenz und Jahr (Fr.)</label><input id="sa-p" type="number" min="1" step="1" value="${p}" data-ch="price" style="max-width:160px"></div></div>
 <div class="card"><h2>Protokoll</h2><div class="list">${DB.audit.slice(0,10).map(a=>`<div class="li" style="align-items:flex-start"><span><b class="small">${esc(a.who)}</b><br><span class="small">${esc(a.x)}</span></span><span class="small muted" style="white-space:nowrap">${fd(a.at.slice(0,10))} ${a.at.slice(11)}</span></div>`).join('')}</div></div></div></div>`;
};
function tenantDlg(id){const t=DB.tenants.find(x=>x.id===id);
 modal(t.name,`<form id="f" data-f="tenant"><input type="hidden" name="id" value="${t.id}">
 <div class="row2"><div class="fl"><label for="t-s">Status</label><select id="t-s" name="s">${[['aktiv','Aktiv'],['test','Testphase'],['gesperrt','Gesperrt']].map(([k,l])=>`<option value="${k}"${t.status===k?' selected':''}>${l}</option>`).join('')}</select></div><div class="fl"><label for="t-l">Lizenzen</label><input id="t-l" name="l" type="number" min="1" value="${t.lic}"></div></div>
 <div class="fl" style="margin-top:12px"><label for="t-u">Abo gültig bis</label><input id="t-u" name="u" type="date" value="${t.until}"></div>
 <h3 style="margin:18px 0 8px">Freigeschaltete Module</h3><div class="row2">${MODS.map(m=>`<label class="chk"><input type="checkbox" name="m" value="${m.id}" ${t.mods.includes(m.id)?'checked':''}> ${m.n}</label>`).join('')}</div>
 <p class="small muted" style="margin-top:12px">Gesperrte Firmen können sich nicht mehr anmelden. Abgeschaltete Module verschwinden bei allen Benutzern dieser Firma.</p></form>`,
 `<button class="btn ghost" type="button" data-act="close">Abbrechen</button><button class="btn pri" type="submit" form="f">Speichern</button>`,true)}

/* ---------- Rahmen: Login, Seitenleiste, Kopfzeile ---------- */
const DEMO=[['sa','Superadmin','Softwareinhaber: alle Firmen, Abos, Preise'],['u1','Firmen-Admin','Muster Schädlingsbekämpfung AG'],['u2','Disponentin','Muster Schädlingsbekämpfung AG'],['u3','Aussendienst','Muster Schädlingsbekämpfung AG'],['s3','Security','Alpen Security GmbH']];
function renderLogin(){
 const lp=DB.plans[0].pins.slice(0,9);
 $('#login').innerHTML=`<div class="lbrand">${brand()}
 <svg class="lplan" viewBox="0 0 1200 800" aria-hidden="true">${FLOOR({paper:'none',wall:'#dbe4ee',fix:'#4e6a85',fixf:'none',txt:'#6f88a1'})}${lp.map(q=>pinSvg(q,1.7,q.st==='befall',false)).join('')}</svg>
 <p class="lclaim">Monitoringpläne, Einsatzplanung und Team in einer Software.</p></div>
 <div class="lform"><div><h1>Anmelden</h1><p class="muted">Willkommen bei Trick2.</p></div>
 <form class="form" data-f="login"><div class="fl"><label for="l-e">E-Mail</label><input id="l-e" name="e" type="email" autocomplete="username" required placeholder="name@firma.ch"></div><div class="fl"><label for="l-p">Passwort</label><input id="l-p" name="p" type="password" autocomplete="current-password" required></div><p id="l-err" class="warn" hidden></p><button class="btn pri" type="submit">Anmelden</button></form>
 <div><h2 class="h3">Demo-Zugänge</h2><p class="muted small">Prototyp: Ein Klick meldet Sie mit dieser Rolle an. Jede Rolle sieht nur ihre freigegebenen Module.</p>
 <div class="accs">${DEMO.map(([id,r,d])=>{const u=user(id);return `<button class="acc" data-act="login" data-u="${id}">${av(u)}<span><b>${esc(u.name)} · ${r}</b><span>${esc(d)}</span></span>${ic('chev',18)}</button>`}).join('')}</div></div></div>`;
}
function renderSide(){
 const t=tenant(),mods=visMods();
 const cnt=m=>m==='chat'?myChats().reduce((s,c)=>s+unread(c),0):m==='planung'&&can('planung','w')?DB.orders.filter(o=>o.t===S.u.t&&o.status==='offen').length:0;
 $('#side').innerHTML=`${brand()}<div class="ten">${esc(t?t.name:'Plattform-Verwaltung')}</div>
 ${isSA()?'':`<button class="nav ${S.view==='home'?'on':''}" data-act="go" data-v="home">${ic('home')}Übersicht</button>`}
 ${mods.map(m=>{const n=cnt(m.id);return `<button class="nav ${S.view===m.id?'on':''}" data-act="go" data-v="${m.id}">${ic(m.id)}${m.n}${n?`<span class="n">${n}</span>`:''}</button>`}).join('')}
 <div class="me">${av(S.u)}<span style="flex:1;min-width:0"><b>${esc(S.u.name)}</b><span>${esc(S.u.title)}</span></span><button class="iconbtn" data-act="logout" aria-label="Abmelden" title="Abmelden">${ic('out')}</button></div>`;
}
function renderTop(){
 const sub=S.view==='monitoring'&&S.param?DB.plans.find(p=>p.id===S.param)?.n:null;
 const title=sub||MOD[S.view]?.n||'';
 const back=S.param?`<button class="iconbtn" data-act="go" data-v="${S.view}" aria-label="Zurück">${ic('back')}</button>`:S.view!=='home'&&!isSA()?`<button class="iconbtn mback" data-act="go" data-v="home" aria-label="Zur Übersicht">${ic('back')}</button>`:'';
 $('#top').innerHTML=`${S.view==='home'||isSA()?`<span class="mbrand">${brand()}</span>`:''}${back}<h1 class="${S.view==='home'?'hide-s':''}" style="${S.view==='home'?'':''}">${esc(S.view==='home'?'Übersicht':title)}</h1><span class="sp"></span>
 ${can('planung','w')&&S.view!=='home'?`<button class="btn pri" data-act="neworder" aria-label="Neuer Auftrag">${ic('plus',18)}<span class="hide-s">Neuer Auftrag</span></button>`:''}
 <div class="who"><button data-act="menu" aria-label="Benutzermenü" aria-expanded="${S.menu}">${av(S.u)}</button>${S.menu?`<div class="menu"><div class="mh"><b>${esc(S.u.name)}</b><span>${esc(S.u.email)}</span></div>${S.imp?`<button data-act="unimp">${ic('superadmin',18)} Zurück zum Superadmin</button>`:''}<button data-act="logout">${ic('swap',18)} Benutzer wechseln</button><button data-act="logout">${ic('out',18)} Abmelden</button></div>`:''}</div>`;
 const ib=$('#impbar');ib.hidden=!S.imp;if(S.imp)ib.innerHTML=`<span>Superadmin-Ansicht: Sie sehen ${esc(tenant().name)} als ${esc(S.u.name)}. Jede Aktion wird protokolliert.</span><button class="btn sm dark" data-act="unimp">Zurück zum Superadmin</button>`;
}
const MOUNT={
 monitoring:()=>{if(S.param)edMount()},
 chat:()=>{const m=$('#msgs');if(m)m.scrollTop=m.scrollHeight}
};
function render(){
 if(!S.u){$('#login').hidden=false;$('#shell').hidden=true;renderLogin();return}
 $('#login').hidden=true;$('#shell').hidden=false;
 if(!visMods().some(m=>m.id===S.view)&&S.view!=='home')S.view=isSA()?'superadmin':'home';
 if(isSA()&&S.view==='home')S.view='superadmin';
 renderSide();renderTop();
 $('#view').innerHTML=(V[S.view]||V.home)();
 MOUNT[S.view]?.();
}
function login(u){
 if(u.role!=='super'){const t=DB.tenants.find(x=>x.id===u.t);if(t.status==='gesperrt'){toast(`${t.name} ist gesperrt. Bitte wenden Sie sich an Trick2.`);return false}if(!u.active){toast('Dieser Zugang ist deaktiviert.');return false}}
 S.u=u;S.imp=null;S.view=u.role==='super'?'superadmin':'home';S.param=null;S.day=T;render();window.scrollTo(0,0);return true;
}

/* ---------- Aktionen ---------- */
const ACT={
 close:()=>closeM(),
 login:el=>login(user(el.dataset.u)),
 logout:()=>{S.u=null;S.imp=null;S.menu=false;closeM();render()},
 menu:()=>{S.menu=!S.menu;renderTop()},
 go:(el,e)=>{e.preventDefault();closeM();go(el.dataset.v,el.dataset.p||null)},
 imp:el=>{const t=DB.tenants.find(x=>x.id===el.dataset.t),a=DB.users.find(u=>u.t===t.id&&u.role==='admin');log(`Superadmin-Ansicht geöffnet: ${t.name}`);S.imp=S.u;S.u=a;go('home')},
 unimp:()=>{S.u=S.imp;S.imp=null;go('superadmin')},
 neworder:el=>{const c=el.dataset.c?custById(el.dataset.c):null;closeM();orderDlg({cname:c?.name,u:el.dataset.u,t:el.dataset.t});if(c)fillCust(c)},
 day:el=>{const d=+el.dataset.d;S.day=d===0?T:ymd(addD(pd(S.day),d));render()},
 slot:(el,e)=>{if(e.target!==el&&!e.target.classList.contains('nowl'))return;const r=el.getBoundingClientRect();const h=Math.floor((H0+(e.clientX-r.left)/r.width*SPAN)*4)/4;schedDlg(null,el.dataset.u,S.day,hm(h))},
 sched:el=>schedDlg(el.dataset.o),
 apt:el=>apDlg(el.dataset.id),
 route:el=>routeDlg(el.dataset.u),
 apdone:el=>{const a=DB.aps.find(x=>x.id===el.dataset.id);a.done=!a.done;orderBy(a.o).status=a.done?'erledigt':'geplant';closeM();toast(a.done?'Einsatz als erledigt gemeldet.':'Einsatz wieder geöffnet.');render()},
 apdel:el=>{const i=DB.aps.findIndex(x=>x.id===el.dataset.id),a=DB.aps[i];DB.aps.splice(i,1);orderBy(a.o).status='offen';closeM();toast('Termin entfernt. Der Auftrag ist wieder offen.');render()},
 pf:el=>{S.pf=el.dataset.v;render()},
 tab:el=>{S.tab=el.dataset.v;render()},
 newplan:()=>planDlg(),
 edplace:el=>{if(!canEd())return;ED.place=ED.place===el.dataset.k?null:el.dataset.k;ED.tool='sel';ED.draft=[];edHint()},
 edtool:el=>{ED.tool=el.dataset.tool;ED.place=null;ED.draft=[];ED.cur=null;ED.sel=null;edDyn();edHint();edSide()},
 edstop:()=>edStop(),
 edclose:()=>closeArea(),
 edzoom:el=>edZoom(+el.dataset.f),
 edfit:()=>{edFit();edDyn()},
 edunsel:()=>{ED.sel=null;edDyn();edSide()},
 edselpin:el=>{const q=pinBy(el.dataset.id);ED.sel={t:'pin',id:q.id};const vb=ED.vb;vb.x=q.x-vb.w/2;vb.y=q.y-vb.h/2;edVB();edDyn();edSide()},
 edselarea:el=>{ED.sel={t:'area',id:el.dataset.id};edDyn();edSide()},
 pinst:el=>{const q=pinBy(ED.sel.id);q.st=el.dataset.v;edDyn();edSide()},
 pincheck:()=>{const q=pinBy(ED.sel.id);q.last=T;q.hist.push({d:T,u:S.u.name,st:q.st});ED.p.upd=T;edSide();toast(`Kontrolle ${q.code} erfasst.`)},
 eddel:()=>{const p=ED.p;if(ED.sel.t==='pin')p.pins=p.pins.filter(q=>q.id!==ED.sel.id);else p.areas=p.areas.filter(a=>a.id!==ED.sel.id);ED.sel=null;edDyn();edSide()},
 areac:el=>{areaBy(ED.sel.id).c=el.dataset.c;edDyn();edSide()},
 newcust:()=>modal('Neuer Kunde',`<form id="f" data-f="cust"><div class="fl"><label for="c-n">Firma oder Name *</label><input id="c-n" name="n" required></div><div class="fl" style="margin-top:12px"><label for="c-a">Adresse *</label><input id="c-a" name="a" required placeholder="Strasse Nr., PLZ Ort"></div><div class="row2" style="margin-top:12px"><div class="fl"><label for="c-k">Kontaktperson</label><input id="c-k" name="k"></div><div class="fl"><label for="c-ty">Art</label><select id="c-ty" name="ty"><option>Firma</option><option>Privat</option><option>Öffentliche Hand</option></select></div></div><div class="row2" style="margin-top:12px"><div class="fl"><label for="c-e">E-Mail</label><input id="c-e" name="e" type="email"></div><div class="fl"><label for="c-p">Telefon</label><input id="c-p" name="p" type="tel"></div></div></form>`,`<button class="btn ghost" type="button" data-act="close">Abbrechen</button><button class="btn pri" type="submit" form="f">Speichern</button>`),
 newitem:()=>modal('Artikel erfassen',`<form id="f" data-f="item"><div class="row2"><div class="fl"><label for="i-n">Bezeichnung *</label><input id="i-n" name="n" required></div><div class="fl"><label for="i-nr">Artikelnummer</label><input id="i-nr" name="nr"></div></div><div class="row2" style="margin-top:12px"><div class="fl"><label for="i-s">Bestand</label><input id="i-s" name="s" type="number" min="0" step="0.5" value="0"></div><div class="fl"><label for="i-m">Mindestbestand</label><input id="i-m" name="m" type="number" min="0" value="5"></div></div><div class="row2" style="margin-top:12px"><div class="fl"><label for="i-u">Einheit</label><input id="i-u" name="u" value="Stk"></div><div class="fl"><label for="i-l">Lagerort</label><input id="i-l" name="l" value="Hauptlager"></div></div></form>`,`<button class="btn ghost" type="button" data-act="close">Abbrechen</button><button class="btn pri" type="submit" form="f">Speichern</button>`),
 stock:el=>{const i=DB.items.find(x=>x.id===el.dataset.id),d=+el.dataset.d;i.stock=Math.max(0,+(i.stock+d).toFixed(2));DB.moves.unshift({t:S.u.t,d:T,x:`${d>0?'+':'−'}1 ${i.n}`,w:S.u.name,r:'Manuelle Buchung'});render()},
 newdoc:el=>docDlg(el.dataset.k),
 docopen:el=>docDlg(null,el.dataset.id),
 dladd:()=>{S.dl.push(['',1,0]);dlRender()},
 dldel:el=>{S.dl.splice(+el.dataset.i,1);if(!S.dl.length)S.dl.push(['',1,0]);dlRender()},
 docsend:el=>{const d=DB.docs.find(x=>x.id===el.dataset.id);d.st='versendet';toast(`${d.nr} als versendet markiert. Im Prototyp wird keine E-Mail verschickt.`);render()},
 docpaid:el=>{const d=DB.docs.find(x=>x.id===el.dataset.id);d.st='bezahlt';toast(`${d.nr} als bezahlt verbucht.`);render()},
 doc2r:el=>{const o=DB.docs.find(x=>x.id===el.dataset.id);const r={...o,id:uid('dc'),k:'R',nr:nextNr('R',DB.docs.filter(x=>x.k==='R')),date:T,due:dIn(30),lines:o.lines.map(l=>[...l]),st:'entwurf'};DB.docs.unshift(r);S.tab='R';toast(`Rechnung ${r.nr} aus Offerte ${o.nr} erstellt.`);render()},
 integ:el=>{const k=el.dataset.k;DB.integ[k]=!DB.integ[k];log(`Schnittstelle ${k} ${DB.integ[k]?'verbunden':'getrennt'}`);toast(DB.integ[k]?'Verbunden (Prototyp: in der Produktversion folgt hier die Anmeldung beim Anbieter).':'Verbindung getrennt.');render()},
 stamp:()=>{const r=running(S.u.id);if(r){r.to=nowHM();toast(`Ausgestempelt um ${r.to}.`)}else{DB.tl.push({u:S.u.id,d:T,f:nowHM(),to:null});toast(`Eingestempelt um ${nowHM()}.`)}render()},
 maint:el=>{const m=DB.machines.find(x=>x.id===el.dataset.id);m.next=dIn(180);m.st='bereit';toast(`${m.n}: nächste Wartung am ${fd(m.next)}.`);render()},
 newdm:()=>{const us=tUsers().filter(u=>u.id!==S.u.id&&u.active);modal('Neue Nachricht',`<p class="muted" style="margin-bottom:10px">An wen möchten Sie schreiben?</p><div class="list">${us.map(u=>`<button class="li" style="cursor:pointer;font:inherit;color:inherit;text-align:left" data-act="dm" data-u="${u.id}"><span class="cellname">${av(u,'s')}<span><b>${esc(u.name)}</b><span>${esc(u.title)}</span></span></span>${ic('chev',18)}</button>`).join('')}</div>`)},
 dm:el=>{const o=el.dataset.u;let c=DB.chats.find(x=>x.kind==='dm'&&x.m.includes(o)&&x.m.includes(S.u.id));if(!c){c={id:uid('ch'),t:S.u.t,kind:'dm',m:[S.u.id,o],msgs:[]};DB.chats.push(c)}closeM();go('chat',c.id)},
 newgroup:()=>modal('Gruppe erstellen',`<form id="f" data-f="group"><div class="fl"><label for="g-n">Name der Gruppe *</label><input id="g-n" name="n" required placeholder="z. B. Team Ost"></div><h3 style="margin:16px 0 8px">Mitglieder</h3><div class="row2">${tUsers().map(u=>`<label class="chk"><input type="checkbox" name="m" value="${u.id}" ${u.id===S.u.id?'checked':''}> ${esc(u.name)}</label>`).join('')}</div></form>`,`<button class="btn ghost" type="button" data-act="close">Abbrechen</button><button class="btn pri" type="submit" form="f">Gruppe erstellen</button>`),
 members:el=>{const c=DB.chats.find(x=>x.id===el.dataset.id);modal(`Mitglieder: ${c.n}`,`<form id="f" data-f="members"><input type="hidden" name="id" value="${c.id}"><p class="muted" style="margin-bottom:10px">${c.kind==='all'?'Wer darf im Firmenchat mitlesen und schreiben?':'Wer gehört zu dieser Gruppe?'}</p><div class="row2">${tUsers().map(u=>`<label class="chk"><input type="checkbox" name="m" value="${u.id}" ${c.m.includes(u.id)?'checked':''}> ${esc(u.name)}</label>`).join('')}</div></form>`,`<button class="btn ghost" type="button" data-act="close">Abbrechen</button><button class="btn pri" type="submit" form="f">Speichern</button>`)},
 newuser:()=>userDlg(),
 edituser:el=>userDlg(el.dataset.id),
 lic:el=>{const t=tenant(),d=+el.dataset.d;if(d<0&&t.lic-1<usedLic(t)){toast('Es sind alle Lizenzen in Gebrauch. Zuerst einen Benutzer deaktivieren.');return}t.lic+=d;log(`${t.name}: Lizenzen auf ${t.lic} ${d>0?'erhöht':'reduziert'}`);toast(d>0?`Lizenz hinzugefügt: jetzt ${t.lic} Lizenzen.`:`Jetzt ${t.lic} Lizenzen.`);if(el.dataset.then==='newuser'){closeM();render();userDlg();return}render()},
 perm:el=>{const u=user(el.dataset.u),m=el.dataset.m,v=u.mods[m];u.mods[m]=!v?'r':v==='r'?'w':undefined;if(!u.mods[m])delete u.mods[m];log(`Rechte für ${u.name} geändert: ${MOD[m].n} ${u.mods[m]==='w'?'bearbeiten':u.mods[m]==='r'?'sehen':'kein Zugriff'}`);render()},
 newart:()=>modal('Artikel für Pläne',`<form id="f" data-f="art"><div class="row2"><div class="fl"><label for="a-n">Bezeichnung *</label><input id="a-n" name="n" required placeholder="z. B. Lichtfalle"></div><div class="fl"><label for="a-k">Kürzel *</label><input id="a-k" name="k" required maxlength="4" placeholder="LF" style="text-transform:uppercase"></div></div><div class="fl" style="margin-top:12px"><label for="a-s">Symbol</label><select id="a-s" name="s"><option value="sq">Quadrat</option><option value="ci">Kreis</option><option value="tri">Dreieck</option><option value="dia">Raute</option><option value="ring">Ring</option></select></div></form>`,`<button class="btn ghost" type="button" data-act="close">Abbrechen</button><button class="btn pri" type="submit" form="f">Hinzufügen</button>`),
 tenant:el=>tenantDlg(el.dataset.t),
 newtenant:()=>modal('Neue Firma',`<form id="f" data-f="newtenant"><div class="fl"><label for="nt-n">Firmenname *</label><input id="nt-n" name="n" required></div><div class="row2" style="margin-top:12px"><div class="fl"><label for="nt-b">Branche</label><select id="nt-b" name="b">${['Schädlingsbekämpfung','Sicherheitsdienst','Gemeindeverwaltung','Werkhof','Hauswartung','Reinigung','Facility Management','Gartenbau'].map(b=>`<option>${b}</option>`).join('')}</select></div><div class="fl"><label for="nt-l">Lizenzen</label><input id="nt-l" name="l" type="number" min="1" value="5"></div></div><div class="row2" style="margin-top:12px"><div class="fl"><label for="nt-a">Admin Name *</label><input id="nt-a" name="a" required></div><div class="fl"><label for="nt-e">Admin E-Mail *</label><input id="nt-e" name="e" type="email" required></div></div><div class="fl" style="margin-top:12px"><label for="nt-ad">Firmenadresse</label><input id="nt-ad" name="ad" placeholder="Strasse Nr., PLZ Ort"></div><label class="chk" style="margin-top:12px"><input type="checkbox" name="test" checked> 30 Tage Testphase</label></form>`,`<button class="btn ghost" type="button" data-act="close">Abbrechen</button><button class="btn pri" type="submit" form="f">Firma anlegen</button>`)
};

/* ---------- Formulare ---------- */
const fdata=f=>{const d={};new FormData(f).forEach((v,k)=>{d[k]=d[k]===undefined?v:[].concat(d[k],v)});return d};
const FORMS={
 login:f=>{const d=fdata(f),u=[SUPER,...DB.users].find(x=>x.email.toLowerCase()===String(d.e).trim().toLowerCase());if(!u){const e=$('#l-err');e.textContent='E-Mail oder Passwort falsch. Im Prototyp: Demo-Zugang unten wählen.';e.hidden=false;return}login(u)},
 order:(f,e)=>{const d=fdata(f),t=tenant();let c=custT().find(x=>x.name.toLowerCase()===String(d.c).trim().toLowerCase());
  if(!c){c=C(uid('c'),t.id,String(d.c).trim(),d.a||d.s,d.k||'',d.e||'',d.p||'',/^(herr|frau|familie)\b/i.test(d.c)?'Privat':'Firma');DB.customers.push(c)}
  const o={id:uid('o'),t:t.id,nr:nextNr(t.id==='t2'?'S':'A',DB.orders.filter(x=>x.t===t.id)),c:c.id,type:d.ty,note:d.n,status:'offen',site:d.s,contact:d.k,email:d.e,phone:d.p};DB.orders.push(o);
  closeM();
  if(d.u){DB.aps.forEach(a=>delete a.fresh);DB.aps.push({id:uid('ap'),o:o.id,u:d.u,d:d.d,s:toH(d.t),l:+d.l,done:false,fresh:true});o.status='geplant';S.day=d.d;toast(`${o.nr} bei ${user(d.u).name} am ${fdw(d.d)} um ${d.t} eingeplant.`)}
  else toast(`${o.nr} gespeichert. Er steht unter «Offene Aufträge».`);
  go('planung')},
 sched:f=>{const d=fdata(f);if(!d.u){const w=$('#s-w');w.textContent='Bitte eine Mitarbeiterin oder einen Mitarbeiter wählen.';w.hidden=false;return}const o=orderBy(d.o);DB.aps.forEach(a=>delete a.fresh);DB.aps.push({id:uid('ap'),o:o.id,u:d.u,d:d.d,s:toH(d.t),l:+d.l,done:false,fresh:true});o.status='geplant';S.day=d.d;closeM();toast(`${o.nr} bei ${user(d.u).name} eingeplant.`);render()},
 apedit:f=>{const d=fdata(f),a=DB.aps.find(x=>x.id===d.id);if(!d.u){ACT.apdel({dataset:{id:a.id}});return}Object.assign(a,{u:d.u,d:d.d,s:toH(d.t),l:+d.l});S.day=d.d;closeM();toast('Termin gespeichert.');render()},
 plan:async f=>{const d=fdata(f),file=f.querySelector('input[type=file]').files[0];
  const p={id:uid('p'),t:S.u.t,c:d.c,n:d.n,kind:d.k,upd:T,pins:[],areas:[]};
  if(file){const url=URL.createObjectURL(file);const img=new Image();img.src=url;try{await img.decode()}catch(_){toast('Die Datei konnte nicht gelesen werden. Bitte PNG oder JPG verwenden.');return}
   const sc=Math.min(1,2400/Math.max(img.naturalWidth,img.naturalHeight));Object.assign(p,{img:url,w:Math.round(img.naturalWidth*sc),h:Math.round(img.naturalHeight*sc)})}
  else Object.assign(p,d.k==='karte'?{bg:'site',w:1400,h:900}:{bg:'floor',w:1200,h:800});
  p.sc=d.m?+d.m/p.w:(p.bg==='site'?.25:p.bg==='floor'?.04:null);
  DB.plans.unshift(p);closeM();go('monitoring',p.id);toast(d.k==='karte'?'Karte geöffnet. Mit «Fläche zeichnen» Punkt für Punkt eine Fläche markieren.':'Plan geöffnet. Artikel links antippen und auf den Plan setzen.')},
 cust:f=>{const d=fdata(f);const c=C(uid('c'),S.u.t,d.n,d.a,d.k,d.e,d.p,d.ty);DB.customers.push(c);closeM();toast('Kunde gespeichert.');go('kunden',c.id)},
 item:f=>{const d=fdata(f);DB.items.push({id:uid('it'),t:S.u.t,nr:d.nr||'–',n:d.n,unit:d.u,stock:+d.s,min:+d.m,loc:d.l});closeM();render()},
 doc:(f,e)=>{const d=fdata(f),send=e.submitter?.value==='1';let doc=d.id?DB.docs.find(x=>x.id===d.id):null;const lines=S.dl.filter(l=>l[0]||l[2]).map(l=>[l[0]||'Position',+l[1]||0,+l[2]||0]);
  if(!lines.length){toast('Bitte mindestens eine Position erfassen.');return}
  if(!doc){doc={id:uid('dc'),t:S.u.t,k:d.k,nr:nextNr(d.k,DB.docs.filter(x=>x.k===d.k)),date:T,st:'entwurf'};DB.docs.unshift(doc)}
  Object.assign(doc,{c:d.c,lines,due:dIn(+d.z||30)});if(send)doc.st='versendet';closeM();S.tab=d.k;toast(send?`${doc.nr} als versendet markiert. Im Prototyp wird keine E-Mail verschickt.`:`${doc.nr} gespeichert.`);render()},
 msg:f=>{const x=String(fdata(f).x||'').trim();if(!x)return;const c=DB.chats.find(y=>y.id===S.param);c.msgs.push(M(S.u.id,x,T+' '+nowHM()));render();$('#msg-in')?.focus()},
 group:f=>{const d=fdata(f),m=[].concat(d.m||[]);if(!m.includes(S.u.id))m.push(S.u.id);const c={id:uid('ch'),t:S.u.t,kind:'group',n:d.n,m,msgs:[]};DB.chats.push(c);m.forEach(u=>{DB.read[u]=DB.read[u]||{};DB.read[u][c.id]=0});log(`Gruppe «${d.n}» erstellt`);closeM();go('chat',c.id)},
 members:f=>{const d=fdata(f),c=DB.chats.find(x=>x.id===d.id);c.m=[].concat(d.m||[]);if(!c.m.includes(S.u.id))c.m.push(S.u.id);c.m.forEach(u=>{DB.read[u]=DB.read[u]||{};DB.read[u][c.id]??=0});log(`Mitglieder von «${c.n}» geändert`);closeM();toast('Mitglieder gespeichert.');render()},
 user:f=>{const d=fdata(f);let u=d.id?user(d.id):null;const t=tenant();
  if(!u){u=mkU(uid('u'),t.id,d.n,d.adm?'admin':'user',d.t||'Mitarbeiter/in',d.adm?ALLW:(PRE[d.p]||{}),'x',{email:d.e,field:d.p==='tech'||d.p==='sec'});DB.users.push(u);DB.read[u.id]={};DB.chats.filter(c=>c.t===t.id&&c.kind==='all').forEach(c=>{c.m.push(u.id);DB.read[u.id][c.id]=c.msgs.length});log(`Benutzer ${u.name} angelegt`);toast(`${u.name} angelegt. Startpasswort: ${d.pw}`)}
  else{const act=!!d.act;if(act&&!u.active&&usedLic(t)>=t.lic){toast('Keine freie Lizenz. Bitte zuerst eine Lizenz dazukaufen.');return}Object.assign(u,{name:d.n,title:d.t,email:d.e,role:d.adm?'admin':'user',active:act,field:!!d.field});if(d.reset)toast(`Neues Startpasswort für ${u.name}: ${d.pw}`);else toast('Gespeichert.');log(`Benutzer ${u.name} bearbeitet`)}
  closeM();render()},
 art:f=>{const d=fdata(f),k=String(d.k).toUpperCase().replace(/[^A-Z]/g,'');if(!k||ARTS.some(a=>a.k===k)){toast('Dieses Kürzel gibt es schon.');return}ARTS.push({k,n:d.n,s:d.s,z:8.5});closeM();render()},
 tenant:f=>{const d=fdata(f),t=DB.tenants.find(x=>x.id===d.id);Object.assign(t,{status:d.s,lic:Math.max(1,+d.l),until:d.u,mods:[].concat(d.m||[])});log(`${t.name}: Status ${d.s}, ${t.lic} Lizenzen, Abo bis ${fd(t.until)}`);closeM();toast('Firma gespeichert.');render()},
 newtenant:f=>{const d=fdata(f),id=uid('t');DB.tenants.push({id,name:d.n,branche:d.b,addr:d.ad||'',lic:+d.l,until:dIn(d.test?30:365),status:d.test?'test':'aktiv',since:T,mods:MODS.map(m=>m.id),docs:['Betreibungsregisterauszug','Strafregisterauszug','Führerausweis','Arbeitsvertrag']});
  const a=mkU(uid('u'),id,d.a,'admin','Administration',ALLW,'x',{email:d.e});DB.users.push(a);DB.read[a.id]={};DB.chats.push({id:uid('ch'),t:id,kind:'all',n:'Firmenchat',m:[a.id],msgs:[]});log(`Firma ${d.n} angelegt (${d.l} Lizenzen${d.test?', Testphase':''})`);closeM();toast(`${d.n} angelegt. Zugangsdaten gehen an ${d.e}.`);render()}
};

/* ---------- Eingaben ---------- */
function fillCust(c){const set=(id,v)=>{const el=$(id);if(el&&!el.value)el.value=v||''};$('#o-a')&&($('#o-a').value=c.addr);if($('#o-same')?.checked)$('#o-s').value=c.addr;set('#o-k',c.contact);set('#o-e',c.email);set('#o-p',c.phone);const h=$('#o-hit');if(h){h.textContent=`Bestehender Kunde: ${c.name}. Angaben übernommen.`;h.hidden=false}}
const IN={
 q:el=>{S.q=el.value;const pos=el.selectionStart;render();const n=$('#k-q');n.focus();try{n.setSelectionRange(pos,pos)}catch(_){}},
 ocust:el=>{const c=custT().find(x=>x.name.toLowerCase()===el.value.trim().toLowerCase());const h=$('#o-hit');if(c)fillCust(c);else if(h)h.hidden=true},
 oaddr:el=>{if($('#o-same').checked)$('#o-s').value=el.value},
 pin:el=>{const q=pinBy(ED.sel.id);q[el.dataset.f]=el.value;if(el.dataset.f==='code'){edDyn()}},
 area:el=>{const a=areaBy(ED.sel.id);a[el.dataset.f]=el.value;edDyn()},
 dl:el=>{const l=S.dl[+el.dataset.i],f=+el.dataset.f;l[f]=f?+el.value:el.value;dlSum()}
};
const CH={
 osame:el=>{const s=$('#o-s');if(el.checked)s.value=$('#o-a').value;s.readOnly=false},
 slot:()=>slotCheck($('input[name=id]')?.value),
 pin:el=>{const q=pinBy(ED.sel.id);q[el.dataset.f]=el.value;edDyn();edSide()},
 area:el=>{const a=areaBy(ED.sel.id);a[el.dataset.f]=el.value||null;edDyn();edSide()},
 low:el=>{S.low=el.checked;render()},
 vdoc:el=>{const f=el.files[0];if(!f)return;const v=DB.vehicles.find(x=>x.id===el.dataset.id);v.doc={name:f.name,url:f.type.startsWith('image/')?URL.createObjectURL(f):null};toast(`Fahrzeugausweis für ${v.plate} gespeichert.`);render()},
 edoc:el=>{const f=el.files[0];if(!f)return;const ty=el.dataset.ty;DB.edocs=DB.edocs.filter(e=>!(e.u===S.u.id&&e.ty===ty));DB.edocs.push({u:S.u.id,ty,file:f.name,d:T,exp:ty==='Führerausweis'?dIn(3650):ty==='Arbeitsvertrag'?null:dIn(365)});toast(`${ty} hochgeladen.`);render()},
 price:el=>{const v=Math.max(1,+el.value||40);DB.sys.price=v;log(`Preis pro Lizenz auf ${chf(v)} gesetzt`);render()}
};

/* ---------- Ereignisse ---------- */
document.addEventListener('click',e=>{
 const el=e.target.closest('[data-act]');
 if(S.menu&&!e.target.closest('.who')){S.menu=false;renderTop()}
 if(!el)return;const f=ACT[el.dataset.act];if(f)f(el,e);
});
$('#modal').addEventListener('click',e=>{if(e.target.id==='modal')closeM()});
document.addEventListener('submit',e=>{const f=e.target.closest('[data-f]');if(!f)return;e.preventDefault();FORMS[f.dataset.f]?.(f,e)});
document.addEventListener('input',e=>{const el=e.target.closest('[data-in]');if(el)IN[el.dataset.in]?.(el,e)});
document.addEventListener('change',e=>{const el=e.target.closest('[data-ch]');if(el)CH[el.dataset.ch]?.(el,e)});
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'){if(!$('#modal').hidden){closeM();return}if(ED.place||ED.draft.length||ED.tool==='area'){edStop();return}if(S.menu){S.menu=false;renderTop()}}
 if(e.key==='Enter'&&ED.tool==='area'&&ED.draft.length>2&&$('#cv')&&!e.target.closest('input,textarea,select'))closeArea();
 if((e.key==='Delete'||e.key==='Backspace')&&ED.sel&&$('#cv')&&canEd()&&!e.target.closest('input,textarea,select')){e.preventDefault();ACT.eddel()}
});
let dragOff=0;
document.addEventListener('dragstart',e=>{const t=e.target;if(!(t instanceof Element))return;
 const a=t.closest('[data-art]');if(a){e.dataTransfer.setData('text/plain',a.dataset.art);e.dataTransfer.effectAllowed='copy';return}
 const o=t.closest('[data-dord]');if(o){e.dataTransfer.setData('text/plain','o:'+o.dataset.dord);dragOff=0;return}
 const p=t.closest('[data-dap]');if(p){e.dataTransfer.setData('text/plain','a:'+p.dataset.dap);dragOff=e.clientX-p.getBoundingClientRect().left}});
document.addEventListener('dragover',e=>{const tr=e.target instanceof Element&&e.target.closest('.btrack');if(tr){e.preventDefault();$$('.btrack.over').forEach(x=>x!==tr&&x.classList.remove('over'));tr.classList.add('over')}});
document.addEventListener('dragend',()=>$$('.btrack.over').forEach(x=>x.classList.remove('over')));
document.addEventListener('drop',e=>{const tr=e.target instanceof Element&&e.target.closest('.btrack');if(!tr)return;e.preventDefault();tr.classList.remove('over');
 const v=e.dataTransfer.getData('text/plain'),r=tr.getBoundingClientRect(),u=tr.dataset.u;
 const h=Math.max(H0,Math.min(H1-.5,Math.round((H0+(e.clientX-dragOff-r.left)/r.width*SPAN)*4)/4));
 if(v.startsWith('o:')){const o=orderBy(v.slice(2));if(!o||o.status!=='offen')return;const c=clash(u,S.day,h,1);DB.aps.forEach(a=>delete a.fresh);DB.aps.push({id:uid('ap'),o:o.id,u,d:S.day,s:h,l:1,done:false,fresh:true});o.status='geplant';toast(`${o.nr} bei ${user(u).name} um ${hm(h)} eingeplant.${c?' Achtung: Überschneidung.':''}`);render()}
 else if(v.startsWith('a:')){const a=DB.aps.find(x=>x.id===v.slice(2));if(!a)return;const c=clash(u,S.day,h,a.l,a.id);Object.assign(a,{u,s:h,d:S.day});toast(`Verschoben zu ${user(u).name}, ${hm(h)}.${c?' Achtung: Überschneidung.':''}`);render()}
});
setInterval(()=>{$$('[data-since]').forEach(el=>{if(el.dataset.since)el.textContent=hm(Math.max(0,nowH()-toH(el.dataset.since)))})},20000);
new MutationObserver(()=>{for(const c of document.querySelectorAll('.t.stack td:not([data-l])')){let i=0,p=c;while((p=p.previousElementSibling))i+=p.colSpan;c.dataset.l=c.closest('table').rows[0].cells[i]?.textContent||''}}).observe(document.body,{childList:true,subtree:true});

/* Start: ?as=u1 öffnet direkt eine Rolle (für Vorschauen) */
const as=new URLSearchParams(location.search).get('as');
if(as&&user(as))login(user(as));else render();
}
