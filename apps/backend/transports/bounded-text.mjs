// The one size limit for untrusted request and upstream bodies in the public gateways.
export async function boundedText(body,max=65536){
 const reader=body?.getReader();if(!reader)throw Error('EMPTY');const parts=[];let size=0;
 for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error('SIZE');}parts.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
 return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
}
