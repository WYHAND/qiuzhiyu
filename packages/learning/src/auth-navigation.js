export function isDeepSeekWechatCallback(value) {
  try { const u=new URL(value); return u.protocol==='https:'&&u.hostname==='chat.deepseek.com'&&u.pathname==='/api/v0/users/oauth/wechat/callback'; } catch { return false; }
}

export function wechatFrameAdapterScript() {
  // WeChat's cross-origin QR frame cannot reliably navigate its ancestor in an
  // embedded Chromium view. Let the frame navigate itself, then promote only the
  // official DeepSeek callback via will-frame-navigate in the main process.
  return `(() => {
    if(window.__qzyWechatFrameAdapter)return;
    window.__qzyWechatFrameAdapter=true;
    const adapt=()=>{
      for(const frame of document.querySelectorAll('iframe')){
        try{
          const u=new URL(frame.src);
          if(u.protocol!=='https:'||u.hostname!=='open.weixin.qq.com'||u.pathname!=='/connect/qrconnect')continue;
          const callback=new URL(u.searchParams.get('redirect_uri'));
          if(callback.hostname!=='chat.deepseek.com'||callback.pathname!=='/api/v0/users/oauth/wechat/callback')continue;
          if(u.searchParams.get('self_redirect')==='true')continue;
          u.searchParams.set('self_redirect','true');frame.src=u.href;
        }catch{}
      }
    };
    new MutationObserver(adapt).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['src']});
    adapt();
  })()`;
}
