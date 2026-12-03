# LunaPhone

Tienda web de LunaPhone (@lunaphone_cl): AirBuds, accesorios e iPhone reacondicionados, con carrito, pago por transferencia, panel de administración y sección "Vende tu iPhone".

- `docs/`: la tienda (`index.html`) y el panel (`panel.html`). Se publica con GitHub Pages desde la carpeta `docs`.
- `server/`: el servidor que corre en el Acer. Guarda productos, stock, pedidos, cotizaciones y fotos en `server/datos/` (fuera de GitHub). Solo usa Node.js, sin dependencias.

## Instalar o actualizar en el Acer

En el **Símbolo del sistema (CMD)**:

```
curl -fL -o "%TEMP%\instalar-luna.cmd" https://raw.githubusercontent.com/proyectsVicho/lunaphone/main/server/instalar.cmd && "%TEMP%\instalar-luna.cmd"
```

El instalador crea tu usuario del panel, deja el servidor encendido siempre (puerto 8790) y lo publica con Tailscale Funnel en la ruta `/luna`, sin tocar la ruta `/mc` del Panel MC.

La dirección del servidor está en `docs/config.js`.

## Cómo funciona un pedido

1. El cliente agrega productos al carrito y confirma sus datos.
2. El stock se reserva al instante y el cliente ve los datos de transferencia.
3. En el panel marcas el pedido como pagado, enviado y entregado.
4. Si no paga dentro de las horas de reserva (48 por defecto, se cambia en Ajustes), el pedido se cancela solo y el stock vuelve.

## Respaldos

Cada día se guarda una copia en `server\datos\respaldos` (se conservan 60 días).
