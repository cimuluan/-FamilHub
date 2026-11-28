/**
 * 平台识别（App.vue / 版本推送共用）
 * tv    —— 电视/电视盒子（UA 特征，或安卓大屏：短边 >= 900px）
 * mobile —— 手机 / 平板
 * pc    —— 桌面浏览器
 */
export function detectPlatform() {
  const ua = navigator.userAgent
  if (/TV|SmartTV|Tizen|Web0S|WebOS|CrKey|BRAVIA|AFT|HbbTV|GoogleTV/i.test(ua)
    || (/Android/i.test(ua) && Math.min(screen.width, screen.height) >= 900)) return 'tv'
  if (/Mobi|Android|iPhone|iPad/i.test(ua)) return 'mobile'
  return 'pc'
}

/** 是否 TV 环境（遥控器导航在 TV 上最常用，鼠标用户尽量不受打扰） */
export function isTvPlatform() {
  return detectPlatform() === 'tv'
}
