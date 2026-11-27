# F-Droid Web

Cliente web estático, sin framework ni proceso de compilación, para explorar F-Droid. Incluye PWA, inventario local, seguimiento de versiones y un backend opcional mediante Netlify Functions + Netlify Blobs.

## Qué se conserva

- Catálogo basado en `repo/index-v2.json`.
- Proxy CORS existente en `netlify/functions/fdroid.mjs`.
- Favoritos, tema, búsqueda, filtros y descargas.
- IndexedDB `fdroid-web-client` (mismo nombre y almacén `state`) para conservar datos existentes.

## Funciones añadidas

- PWA instalable y caché offline del shell.
- Pestañas Explorar, Instaladas, Actualizaciones y Favoritas.
- Estados `installed`, `pending_install` y `unknown`.
- Comparación de versiones por `versionCode`.
- Registro pendiente al pulsar Descargar, después de comprobar que el APK responde a HEAD a través del proxy.
- Confirmación manual de instalación y edición manual de versión.
- Sincronización por dispositivo mediante token aleatorio.
- Web Push real con VAPID y Service Worker.
- Datos de inventario y suscripciones cifrados en reposo con AES-256-GCM en Netlify Blobs.
- Scheduled Function cada seis horas.

## Despliegue en Netlify

1. Sube el contenido de este directorio al repositorio conectado a Netlify.
2. En Netlify, comprueba que el directorio de publicación sea `.` y que las Functions estén en `netlify/functions`.
3. Netlify instalará las dependencias de `package.json`.
4. Genera un par de claves VAPID. En un entorno con `web-push` instalado:
   ```bash
   npx web-push generate-vapid-keys
   ```
5. Genera una clave AES-256 de 32 bytes codificada en Base64:
   ```bash
   openssl rand -base64 32
   ```
6. Configura estas variables en **Site configuration → Environment variables** (no las añadas al repositorio):
   - `VAPID_PUBLIC_KEY`: clave pública generada.
   - `VAPID_PRIVATE_KEY`: clave privada generada.
   - `VAPID_SUBJECT`: `mailto:tu-correo@ejemplo.com` o una URL HTTPS de contacto.
   - `DATA_ENCRYPTION_KEY`: clave Base64 de 32 bytes generada con OpenSSL.
7. Publica el sitio. Las Scheduled Functions se ejecutan en deploys publicados; `check-updates.mjs` está programada para `0 */6 * * *` UTC.
8. Si el backend está en otro sitio Netlify, ajusta `backendBase` en `config.js` al dominio donde has desplegado las Functions. El frontend puede permanecer en GitHub Pages; la Function incluye CORS para peticiones con token Bearer.
9. Entra en la PWA desde HTTPS y activa las notificaciones desde el icono de campana.

## Límites y decisiones de privacidad

- El plan gratuito de Netlify incluye Scheduled Functions, pero cada ejecución programada tiene un límite de 30 segundos y el plan Free tiene un presupuesto mensual de 300 créditos. El trabajo consulta los paquetes en lotes y reutiliza resultados por paquete dentro de cada ejecución; debe vigilarse el uso real en el panel de Netlify.
- Netlify Blobs se utiliza como almacenamiento de dispositivos. El inventario y la suscripción Push se cifran en el servidor con AES-256-GCM; la clave de cifrado solo existe como variable secreta de Netlify.
- El backend necesita descifrar temporalmente los package IDs y `versionCode` para comprobar actualizaciones. Por tanto, esto no es cifrado de extremo a extremo con una clave exclusiva del navegador. La información sincronizada se limita al package ID, nombre, versión y estado.
- Cada dispositivo tiene un UUID y un token secreto aleatorios. El servidor guarda el hash del token, no el token original.
- La clave privada VAPID nunca se entrega al navegador.
- No se puede detectar automáticamente si Android terminó de instalar un APK. La aplicación registra la descarga como pendiente y exige confirmación manual.
- La comprobación de HEAD reduce los falsos registros de descargas fallidas, pero no puede garantizar que la transferencia posterior del archivo se complete: los navegadores no exponen un evento fiable de finalización de descargas a una PWA.
- No hay lectura automática del inventario Android real sin integración nativa.
- El proxy de catálogo sigue apuntando al sitio existente `fdroidcorsproxy.netlify.app`. Si despliegas tu propio proxy, actualiza `PROXY_BASE` en `app.js`.

## Pruebas recomendadas

- Abrir la web, añadir una app y recargar: debe permanecer en IndexedDB.
- Descargar un APK disponible: debe aparecer como `pending_install`.
- Confirmar instalación: debe pasar a `installed`.
- Cambiar manualmente `versionCode`: debe cambiar el estado respecto a `latestCode`.
- Forzar comprobación desde Actualizaciones.
- Activar Push en HTTPS y comprobar la suscripción.
- Ejecutar `check-updates` manualmente desde Netlify Functions para probar un aviso.
- Desactivar Push y comprobar que la suscripción se elimina del registro.
- Abrir la PWA offline después de una primera carga.

## Desarrollo local

Las funciones requieren el entorno Netlify. Instala dependencias y usa:

```bash
npm install
npx netlify dev
```

No abras `index.html` directamente como `file://`: PWA, Service Worker, IndexedDB y Push requieren un origen HTTP(S).
