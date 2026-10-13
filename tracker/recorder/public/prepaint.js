// Appearance pre-paint. index.html loads this file as a plain (blocking) script in <head>,
// so it runs before the stylesheet applies and a dark-mode launch never flashes the light
// look. A file, not an inline <script>, as in DeetsPics, so a later Content-Security-Policy
// with no inline script does not break it.
//
// look-ids.ts owns the same ids, retired maps and defaults (DeetsMusic's, copied whole):
// keep this in step with it (one map: theme and skin ids never collide).
(function () {
  var RETIRED = {
    fairy: "lilac", glade: "green", hornet: "black-yellow", viper: "black-red",
    desk: "press", cyberstorm: "cyber", "retro-future": "cyber",
  };
  var dark = false;
  try {
    dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch (e) {}
  [
    ["deets.theme", "data-theme", dark ? "black-red" : "lilac"],
    ["deets.skin", "data-skin", dark ? "cyber" : "press"],
  ].forEach(function (a) {
    var saved = null;
    try {
      saved = localStorage.getItem(a[0]);
    } catch (e) {}
    document.documentElement.setAttribute(a[1], saved ? RETIRED[saved] || saved : a[2]);
  });
})();
