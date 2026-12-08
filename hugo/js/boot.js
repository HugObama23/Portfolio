(function () {
  var d = document.documentElement;
  d.classList.remove('no-js');
  var t = 'navy';
  d.setAttribute('data-theme', t);
  var rm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var gl = false;
  if (!rm) {
    try {
      var c = document.createElement('canvas');
      gl = !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
    } catch (e) { gl = false; }
  }
  d.classList.add(gl ? 'gl' : 'static');
  if (gl) d.classList.add('loading');
})();
