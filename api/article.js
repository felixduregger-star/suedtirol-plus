function clean(value=""){
 return String(value).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi,"$1").replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<[^>]*>/g," ").replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&nbsp;/g," ").replace(/\s+/g," ").trim();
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
  const response=await fetch(u.href,{headers:{"User-Agent":"Mozilla/5.0 (compatible; SuedtirolPlus/2.0)","Accept":"text/html"},redirect:"follow",signal:AbortSignal.timeout(9000)});
  if(!response.ok)return "";
  const html=await response.text();
  const article=(html.match(/<(?:article|main)\b[\s\S]*?<\/(?:article|main)>/i)||[])[0]||html;
  const paragraphs=[...article.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m=>clean(m[1])).filter(p=>p.length>55);
  return [...new Set(paragraphs)].join("\n\n").slice(0,10000);
 }catch(error){console.error("Originalartikel:",error.message);return "";}
}

export default async function handler(req,res){
 res.setHeader("Cache-Control","s-maxage=180, stale-while-revalidate=300");
 if(req.method!=="POST")return res.status(405).json({error:"Methode nicht erlaubt"});
 let body=req.body;if(typeof body==="string"){try{body=JSON.parse(body)}catch{return res.status(400).json({error:"Ungültige Anfrage"})}}
 const title=clean(body?.title||"").slice(0,300);
 const description=clean(body?.description||"").replace(/^[\s\-–—•|]+$/g,"").slice(0,7000);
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
    const text=clean(tag(entry,"description"));
    const itemLink=clean(tag(entry,"link"));
    return {headline,text,link:itemLink,score:score(title,headline)};
   }).filter(x=>x.text.length>55&&x.score>=0.12);
  }catch(error){console.error("Internationale Suche:",gl,error.message);return [];}
 }
 const [internationalResults,pageText]=await Promise.all([
  Promise.all(locales.map(searchLocale)),
  fetchPageText(link)
 ]);
 const items=internationalResults.flat().sort((a,b)=>b.score-a.score).slice(0,30);
 const pieces=[];
 if(description.length>90)pieces.push(description);
 if(pageText.length>120)pieces.push(pageText);
 for(const item of items){
  const useful=item.text.replace(/https?:\/\/\S+/g,"").trim();
  if(useful.length>55&&!pieces.some(p=>score(p,useful)>0.72))pieces.push(useful);
 }
 const unique=[...new Set(pieces)].slice(0,20);
 if(!unique.length){
  const base=description.length>35?description:
   "Im Mittelpunkt dieser Nachricht steht: "+title+". "+
   "Die verfügbaren Nachrichtendienste liefern dazu derzeit nur begrenzte Einzelheiten. "+
   "Deshalb werden hier keine zusätzlichen Angaben zu Hintergründen, Zahlen oder möglichen Folgen behauptet. "+
   "Sobald weitere bestätigte Informationen verfügbar sind, kann der Bericht ergänzt werden.";
  const fallback=sentenceBlocks(base).join("\\n\\n");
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
    body:JSON.stringify({model:process.env.OPENAI_MODEL||"gpt-4o-mini",temperature:0.35,max_tokens:1800,
     messages:[
      {role:"system",content:"Du bist die Nachrichtenredaktion von SÜDTIROL+. Verfasse aus den gelieferten Texten einen eigenständigen, gut lesbaren deutschsprachigen Nachrichtenbericht in zusammenhängender journalistischer Prosa. Schreibe vollständig neu und fasse übereinstimmende Informationen sinnvoll zusammen. Keine Aufzählungen, keine Quellen- oder Mediennamen, keine Links, keine Formulierungen wie laut Medien oder laut Quelle im Bericht. Erfinde niemals Fakten, Zahlen, Namen, Zitate oder Zusammenhänge. Wenn Angaben widersprüchlich oder unsicher sind, lass sie weg oder kennzeichne die Unsicherheit neutral. Keine künstlichen Abschnitte oder erfundenen Hintergründe. Gib nur den fertigen Bericht aus."},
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
 return res.status(200).json({report:report.slice(0,11000),researchCount:unique.length,ai:false});
}
