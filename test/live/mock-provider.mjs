import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
const port=Number(process.env.MOCK_PROVIDER_PORT??18444);
const apiKey=process.env.MOCK_PROVIDER_API_KEY??'test-stub-key';
let sequence=0;
function json(res,status,value){res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value));}
function textOf(value){
 if(typeof value==='string')return value;
 if(Array.isArray(value))return value.map(x=>typeof x?.text==='string'?x.text:'').join(' ');
 return '';
}
function chunks(res,model,delta,finish){
 const id='chatcmpl-'+randomUUID(),created=Math.floor(Date.now()/1000);
 res.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-cache','connection':'keep-alive'});
 res.write('data: '+JSON.stringify({id,object:'chat.completion.chunk',created,model,choices:[{index:0,delta,finish_reason:null}]})+'\n\n');
 res.write('data: '+JSON.stringify({id,object:'chat.completion.chunk',created,model,choices:[{index:0,delta:{},finish_reason:finish}]})+'\n\n');
 res.end('data: [DONE]\n\n');
}
const server=createServer(async(req,res)=>{
 if(req.method==='GET'&&req.url==='/health')return json(res,200,{ok:true});
 if(req.method==='GET'&&req.url==='/v1/models')return json(res,200,{object:'list',data:[{id:'hy4-flash-free',object:'model',created:1,owned_by:'ci'}]});
 if(req.method!=='POST'||!req.url?.endsWith('/chat/completions'))return json(res,404,{error:{message:'not found',type:'invalid_request_error'}});
 if(req.headers.authorization!=='Bearer '+apiKey)return json(res,401,{error:{message:'unauthorized',type:'authentication_error'}});
 let raw='';for await(const part of req){raw+=part;if(raw.length>2_000_000)return json(res,413,{error:{message:'request too large',type:'invalid_request_error'}});}
 let body;try{body=JSON.parse(raw);}catch{return json(res,400,{error:{message:'invalid json',type:'invalid_request_error'}});}
 const messages=Array.isArray(body.messages)?body.messages:[];
 let lastUser=-1;for(let i=0;i<messages.length;i++)if(messages[i]?.role==='user')lastUser=i;
 const prompt=lastUser>=0?textOf(messages[lastUser].content):'';
 const after=lastUser>=0?messages.slice(lastUser+1):[];
 const hasToolResult=after.some(m=>m?.role==='tool'||m?.role==='function');
 const kind=prompt.includes('QJAI_LIVE_TOOL')?'echo':prompt.includes('sleep 30')?'interrupt':prompt.includes('QJAI_LIVE_OK')||prompt.includes('Repeat the exact marker')?'text':'unknown';
 const tools=Array.isArray(body.tools)?body.tools:[];
 const tool=tools.find(t=>t?.type==='function'&&t.function?.name==='shell');
 sequence++;
 console.log('request='+sequence+' kind='+kind+' tool_result='+hasToolResult+' tools='+tools.map(t=>t?.function?.name??'unknown').join(',')+' stream='+(body.stream===true));
 let content,toolCalls,finish='stop';
 if(kind==='text')content='QJAI_LIVE_OK';
 else if(kind==='echo'&&hasToolResult)content='QJAI_LIVE_TOOL';
 else if(kind==='interrupt'&&hasToolResult)content='QJAI_LIVE_INTERRUPT_DONE';
 else if((kind==='echo'||kind==='interrupt')&&!hasToolResult){
  if(!tool)return json(res,422,{error:{message:'shell tool was not offered to the model',type:'invalid_request_error'}});
  const command=kind==='echo'?'echo QJAI_LIVE_TOOL':'sleep 30';
  toolCalls=[{id:'call_'+randomUUID(),type:'function',function:{name:tool.function.name,arguments:JSON.stringify({command})}}];
  finish='tool_calls';
 } else content='QJAI_LIVE_UNSUPPORTED';
 const model=typeof body.model==='string'?body.model:'hy4-flash-free';
 if(body.stream===true){
  const delta=toolCalls?{role:'assistant',tool_calls:toolCalls.map((t,index)=>({index,...t}))}:{role:'assistant',content};
  return chunks(res,model,delta,finish);
 }
 return json(res,200,{id:'chatcmpl-'+randomUUID(),object:'chat.completion',created:Math.floor(Date.now()/1000),model,choices:[{index:0,message:toolCalls?{role:'assistant',content:null,tool_calls:toolCalls}:{role:'assistant',content},finish_reason:finish}],usage:{prompt_tokens:8,completion_tokens:4,total_tokens:12}});
});
server.listen(port,'127.0.0.1',()=>console.log('mock provider listening on 127.0.0.1:'+port));
