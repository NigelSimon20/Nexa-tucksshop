// Shared by the root layout (a server component) and the theme module. No "use client" here: the
// layout needs the string itself.

export const THEME_KEY = "nexa-theme";

/** Runs in <head> before anything is drawn, so a dark page never flashes white. Keep it tiny. */
export const THEME_BOOT_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_KEY}");var d=t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.theme=d?"dark":"light"}catch(e){}})()`;
