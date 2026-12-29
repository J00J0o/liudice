// Four-digit rooms never use the camera or download the decoder.
let decodeQR;
async function ensureDecoder(){
  if(!decodeQR)({decodeQR}=await import('./decoder.js'));
}
// Files, camera frames and codes never leave this browser.
function scanPixels(source,w,h,max=1100){
  const scale=Math.min(max/Math.max(w,h),2);
  const canvas=document.createElement('canvas');
  canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
  if(!canvas.width||!canvas.height)return null;
  const c=canvas.getContext('2d',{willReadFrequently:true});
  c.imageSmoothingEnabled=scale<1;
  c.drawImage(source,0,0,canvas.width,canvas.height);
  const pix=c.getImageData(0,0,canvas.width,canvas.height);
  return decodeQR(pix.data,pix.width,pix.height,{inversionAttempts:'dontInvert'})?.data||null;
}
export async function scanFile(file){
  if(!file||file.size>18*1024*1024)throw Error('请选择小于 18 MB 的二维码照片或截屏');
  await ensureDecoder();
  const img=new Image();
  const src=URL.createObjectURL(file);
  try{
    await new Promise((resolve,reject)=>{
      img.onload=resolve;
      img.onerror=()=>reject(Error('无法读取图片，请尝试直接截屏或粘贴连接码'));
      img.src=src;
    });
    for(const max of [Math.min(1280,Math.max(img.naturalWidth,img.naturalHeight)),820,1580,640]){
      const code=scanPixels(img,img.naturalWidth,img.naturalHeight,max);
      if(code)return code;
    }
    throw Error('没有识别出二维码，请用清晰、完整的截图重试');
  }finally{URL.revokeObjectURL(src);}
}
export function cameraReader(video,done,error){
  let stream,closed=false,timer;
  const stop=()=>{
    closed=true;clearTimeout(timer);
    if(stream)stream.getTracks().forEach(t=>t.stop());
    video.srcObject=null;
  };
  const scan=()=>{
    if(closed||!video.isConnected)return stop();
    try{
      if(video.readyState>=2){
        const code=scanPixels(video,video.videoWidth,video.videoHeight,858);
        if(code){stop();done(code);return;}
      }
      timer=setTimeout(scan,200);
    }catch{stop();error('无法识别画面，请改用二维码照片或粘贴连接码');}
  };
  (async()=>{
    try{
      await ensureDecoder();
      if(closed)return;
      stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:960}},audio:false});
      if(closed||!video.isConnected)return stop();
      video.srcObject=stream;
      await video.play();
      scan();
    }catch{
      if(!closed){stop();error('当前窗口无法使用摄像头，可拍照识别、选取截图或粘贴连接码。');}
    }
  })();
  return stop;
}

