import { clean } from './prompts';
export async function push(key:string,conversationId:string,message:string,idempotencyKey:string){
  const body=JSON.stringify({target:{conversationId},text:clean(message),format:'plain'});
  for(let attempt=0;attempt<3;attempt++){
    let response:Response;
    try{
      response=await fetch('https://onkeiki.com/api/v1/developer/messaging/messages',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(5500),body,
        headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json','Idempotency-Key':idempotencyKey}
      });
    }catch{
      if(attempt===2)throw Error('Keiki unreachable');
      await Bun.sleep(500*(attempt+1));continue;
    }
    await response.body?.cancel();
    if(response.ok)return;
    if(response.status<500&&response.status!==429)throw Error('Keiki rejected delivery');
    const delay=Number(response.headers.get('retry-after')??'1');
    if(!Number.isFinite(delay)||delay>5)break;
    await Bun.sleep(1000*Math.max(delay,1));
  }
  throw Error('Alert delivery not confirmed');
}
