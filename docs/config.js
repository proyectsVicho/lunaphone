// Dirección del servidor de la tienda en el Acer (Tailscale Funnel, ruta /luna).
// Si cambias de computador o de dirección, solo cambia esta línea.
window.LUNA_SERVIDOR = /^(localhost|127\.0\.0\.1)$/.test(location.hostname)
  ? location.origin
  : 'https://desktop-m632tga.tail3b77e3.ts.net/luna';
