function decodeEntities(value=""){
 return String(value).replace(/&amp;/gi,"&").replace(/&lt;/gi,"<").replace(/&gt;/gi,">")
  .replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&nbsp;/gi," ")
  .replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n)||32))
  .replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16)||32));
}
function clean(value=""){
 let text=String(value).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi,"$1");
 for(let i=0;i<2;i++)text=decodeEntities(text);
 return text.replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ")
  .replace(/<[^>]*>/g," ").replace(/https?:\/\/\S+/g," ").replace(/[|]+/g," ").replace(/\s+/g," ").trim();
}
async function translateToGerman(value,sourceLanguage="auto"){
 const text=String(value||"").trim();
 if(!text)return "";
 if(sourceLanguage==="de")return text;
 const chunks=text.match(/[\s\S]{1,3000}/g)||[];
 const translated=[];
 for(const chunk of chunks){
  let success="";
  const languages=[sourceLanguage,"auto"].filter((v,i,arr)=>v&&arr.indexOf(v)===i);
  for(const language of languages){
   try{
    const url="https://translate.googleapis.com/translate_a/single?client=gtx&sl="+encodeURIComponent(language)+"&tl=de&dt=t&q="+encodeURIComponent(chunk);
    const response=await fetch(url,{headers:{"Accept":"application/json"},signal:AbortSignal.timeout(9000)});
    if(!response.ok)throw new Error("HTTP "+response.status);
    const data=await response.json();
    const candidate=(data[0]||[]).map(part=>part?.[0]||"").join("").trim();
    if(candidate&&candidate!==chunk.trim()){success=candidate;break;}
   }catch(error){console.warn("Übersetzungsversuch:",language,error.message);}
  }
  translated.push(success||chunk);
 }
 return translated.join(" ").trim();
}
function headlineReport(title,description=""){
 const headline=clean(title).replace(/[.!?]+$/,"").trim();
 const detail=clean(description);if(detail.length>45)return detail;
 const subject=headline||"Das aktuelle Ereignis";
 return subject+". Die Nachricht berichtet über dieses Ereignis und ordnet es in die aktuellen Geschehnisse ein. Im Mittelpunkt stehen die im Titel genannten Personen und Entwicklungen.";
}
function tag(xml,name){
 const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
 return xml.match(new RegExp("<"+escaped+"(?:\\s[^>]*)?>([\\s\\S]*?)<\\/"+escaped+"\\s*>","i"))?.[1]||"";
}
function score(a,b){
 const stop=new Set(["der","die","das","und","oder","mit","für","von","bei","nach","über","the","and","for","with","from"]);
 const words=s=>new Set(clean(s).toLowerCase().replace(/[^\p{L}\p{N} ]/gu," ").split(/\s+/).filter(w=>w.length>3&&!stop.has(w)));
 const x=words(a),y=words(b);if(!x.size||!y.size)return 0;
 let n=0;for(const w of x)if(y.has(w))n++;
 return n/Math.min(x.size,8);
}
function sentenceBlocks(text){
 const sentences=(text.match(/[^.!?]+[.!?]+(?:["»”)]*)|[^.!?]+$/g)||[text]).map(s=>s.trim()).filter(Boolean);
 const blocks=[];let current=[];
 for(const sentence of sentences){current.push(sentence);if(current.length===3){blocks.push(current.join(" "));current=[];}}
 if(current.length)blocks.push(current.join(" "));
 return blocks;
}

async function fetchPageText(link){
 if(!link)return "";
 try{
  const u=new URL(link);
  if(!["http:","https:"].includes(u.protocol))return "";
  const response=await fetch(u.href,{headers:{"User-Agent":"Mozilla/5.0 (compatible; SuedtirolPlus/2.0)","Accept":"text/html,application/xhtml+xml"},redirect:"follow",signal:AbortSignal.timeout(8500)});
  if(!response.ok)return "";
  const html=await response.text();
  const article=(html.match(/<(?:article|main)\b[\s\S]*?<\/(?:article|main)>/i)||[])[0]||html;
  const paragraphs=[...article.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
   .map(m=>clean(m[1]))
   .filter(p=>p.length>55&&!/cookie|datenschutz|newsletter|abonnieren|werbung|javascript|einwilligung/i.test(p));
  const unique=[...new Set(paragraphs)];
  const meta=[];
  for(const tag of html.match(/<meta\b[^>]*>/gi)||[]){
   const key=tag.match(/\b(?:property|name)=["'](?:og:description|description|twitter:description)["']/i);
   const value=tag.match(/\bcontent=["']([^"']+)["']/i);
   if(key&&value?.[1])meta.push(clean(value[1]));
  }
  const structured=[];
  for(const script of html.match(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi)||[]){
   try{
    const body=script.replace(/^<script\b[^>]*>/i,"").replace(/<\/script>$/i,"");
    const parsed=JSON.parse(body);
    const queue=Array.isArray(parsed)?[...parsed]:[parsed];
    while(queue.length){
     const obj=queue.shift();
     if(!obj||typeof obj!=="object")continue;
     if(Array.isArray(obj)){queue.push(...obj);continue;}
     if(obj["@graph"])queue.push(...(Array.isArray(obj["@graph"])?obj["@graph"]:[obj["@graph"]]));
     for(const value of [obj.articleBody,obj.description])if(typeof value==="string"&&value.length>60)structured.push(clean(value));
    }
   }catch{}
  }
  const body=unique.join("\n\n");
  const fallback=[...structured,...meta].sort((x,y)=>y.length-x.length)[0]||"";
  return (body.length>150?body:fallback).slice(0,10000);
 }catch(error){console.error("Originalartikel:",error.message);return "";}
}

export const config={maxDuration:60};

export default async function handler(req,res){
 res.setHeader("Cache-Control","s-maxage=180, stale-while-revalidate=300");
 if(req.method!=="POST")return res.status(405).json({error:"Methode nicht erlaubt"});
 let body=req.body;if(typeof body==="string"){try{body=JSON.parse(body)}catch{return res.status(400).json({error:"Ungültige Anfrage"})}}
 const sourceLanguage=String(body?.language||"auto").toLowerCase();
 const rawTitle=clean(body?.title||"").slice(0,300);
 const title=await translateToGerman(rawTitle,sourceLanguage);
 const description=(clean(body?.description||"").replace(/^[\s\-–—•|]+$/g,"").split(/\s+/).slice(0,45).join(" ")).slice(0,700);
 const link=clean(body?.link||"");
 if(!title)return res.status(400).json({error:"Titel fehlt"});
 const locales=[
  ["de","DE","DE:de"],["en","US","US:en"],["en","GB","GB:en"],
  ["en","AU","AU:en"],["it","IT","IT:it"],["fr","FR","FR:fr"],
  ["es","ES","ES:es"],["pt","BR","BR:pt"]
 ];
 async function searchLocale(locale){
  const [hl,gl,ceid]=locale;
  const searchUrl="https://news.google.com/rss/search?q="+encodeURIComponent(title)+"&hl="+hl+"&gl="+gl+"&ceid="+ceid;
  try{
   const response=await fetch(searchUrl,{headers:{"User-Agent":"Mozilla/5.0 (compatible; SuedtirolPlus/2.0)","Accept":"application/rss+xml, application/xml,text/xml"},signal:AbortSignal.timeout(6500)});
   if(!response.ok)return [];
   const xml=await response.text();
   return (xml.match(/<item\b[\s\S]*?<\/item>/gi)||[]).map(entry=>{
    const headline=clean(tag(entry,"title"));
    const text=clean(tag(entry,"description")).split(/\s+/).slice(0,35).join(" ");
    const itemLink=clean(tag(entry,"link"));
    return {headline,text,link:itemLink,language:hl,score:score(title,headline)};
   }).filter(x=>x.text.length>55&&x.score>=0.12);
  }catch(error){console.error("Internationale Suche:",gl,error.message);return [];}
 }
 const [internationalResults,pageTextRaw]=await Promise.all([
  Promise.all(locales.map(searchLocale)),
  fetchPageText(link)
 ]);
 const [translatedDescription,translatedPage]=await Promise.all([
  translateToGerman(description,sourceLanguage),translateToGerman(pageTextRaw,"auto")
 ]);
 const items=internationalResults.flat().sort((a,b)=>b.score-a.score).slice(0,30);
 const pieces=[];
 if(translatedDescription.length>35)pieces.push(translatedDescription);
 if(translatedPage.length>120)pieces.push(translatedPage);
 const translatedItems=await Promise.all(items.slice(0,18).map(async item=>({...item,text:await translateToGerman(item.text,item.language)})));
 for(const item of translatedItems){
  const useful=clean(item.text);
  if(useful.length>35&&!pieces.some(p=>score(p,useful)>0.72))pieces.push(useful);
 }
 const unique=[...new Set(pieces)].slice(0,18);
 if(!unique.length){
  const fallback=translatedDescription.length>45?translatedDescription:"Für diese Meldung konnten derzeit keine ausreichenden überprüfbaren Informationen aus den verfügbaren Nachrichtenauszügen abgerufen werden. Öffne den Originalbericht über den Link, um alle Einzelheiten zu lesen.";
  return res.status(200).json({report:fallback,researchCount:0,ai:false});
 }
 // Die Fakten werden in eigenen, neutralen Absätzen zusammengeführt. Keine Quellennamen oder Links werden im Bericht ausgegeben.
 const paragraphs=[];
 const lead=unique[0].replace(/^.*?:\s*/,"").trim();
 if(lead)paragraphs.push(lead);
 for(const part of unique.slice(1)){
  const cleaned=part.replace(/https?:\/\/\S+/g,"").trim();
  if(cleaned&&cleaned.length>55)paragraphs.push(cleaned);
 }
 const context=unique.map((p,i)=>"TEXT "+(i+1)+": "+p).join("\n\n");
 const key=process.env.OPENAI_API_KEY;
 if(key){
  try{
   const ai=await fetch("https://api.openai.com/v1/chat/completions",{
    method:"POST",headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json"},
    body:JSON.stringify({model:process.env.OPENAI_MODEL||"gpt-4o-mini",temperature:0.25,max_tokens:2200,
     messages:[
      {role:"system",content:"Du bist die Nachrichtenredaktion von SÜDTIROL+. Schreibe einen substanziellen, verständlichen Nachrichtenbericht in natürlichem, zusammenhängendem Deutsch. Erkläre zuerst konkret, was passiert ist, danach die wichtigsten bekannten Einzelheiten, den Hintergrund und die Folgen, soweit die gelieferten Texte diese Informationen tatsächlich enthalten. Verwende mehrere vollständige Sätze und sinnvolle Absätze; wenn ausreichend Fakten vorliegen, schreibe ungefähr 150 bis 250 Wörter. Vermeide extrem kurze Ein-Satz-Zusammenfassungen, Wiederholungen und leere Allgemeinplätze. Keine Aufzählungen, keine Überschrift, keine Quellen- oder Mediennamen und keine Links. Erfinde niemals Fakten, Zahlen, Namen, Zitate oder Zusammenhänge. Bei wenigen Fakten bleibe kürzer, aber informativ und konkret. Gib nur den fertigen Bericht aus."},
      {role:"user",content:"Überschrift: "+title+"\n\nFolgende Texte zur selben Nachricht bzw. zum Thema liegen vor. Nutze nur Informationen, die tatsächlich darin stehen:\n\n"+context}
     ]})
   });
   const result=await ai.json();
   if(ai.ok){
    const generated=result.choices?.[0]?.message?.content?.trim();
    if(generated)return res.status(200).json({report:generated.slice(0,11000),researchCount:unique.length,ai:true});
   }else console.error("OpenAI Artikelbericht:",result.error?.message||ai.status);
  }catch(error){console.error("OpenAI Artikelbericht:",error.message)}
 }
 const report=paragraphs.flatMap(sentenceBlocks).join("\n\n");
 const finalReport=report.trim()||headlineReport(title,description);
 return res.status(200).json({report:finalReport.slice(0,11000),researchCount:unique.length,ai:false});
}
