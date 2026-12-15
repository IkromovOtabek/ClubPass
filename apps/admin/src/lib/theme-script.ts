export const THEME_KEY = 'clubpass.theme';

/**
 * Birinchi chizishdan oldin `<head>`da ishlaydi — oq "miltillash" bo'lmasin.
 * Mantiq `components/theme.tsx` `apply()` bilan bir xil.
 */
export const themeInitScript = `(function(){try{var m=localStorage.getItem('${THEME_KEY}');var d=m==='dark'||m==='arena'||(m!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches);var c=document.documentElement.classList;if(d)c.add('dark');if(m==='arena')c.add('arena');}catch(e){}})();`;
