# Publicar MonchiHub Spedup sin debugging

## Chrome / Edge (un clic)
1. Cuenta en Chrome Web Store Developer Dashboard, verificacion en dos pasos y cuota unica de registro (5 USD).
2. New item: sube el zip que descarga el boton Chrome de MonchiHub (manifest.json en la raiz).
3. Ficha: nombre "MonchiHub Spedup para SoundCloud", descripcion corta del manifest, categoria Productividad, icono 128 y captura 1280x800 (preview en el hub).
4. Privacidad: proposito unico, cambiar la velocidad de reproduccion en SoundCloud. No recoge datos; solo guarda ajustes con storage. Permisos: storage y soundcloud.com.
5. Enviar a revision. Al aprobarse, cambiar el boton del hub por el enlace de la tienda.

## Firefox / Zen (un clic, gratis)
1. Cuenta en addons.mozilla.org (AMO).
2. Developer Hub > Submit a New Add-on > On this site (listed) o self-distribution (unlisted, firmado pero no publico).
3. Sube el mismo zip. AMO lo firma; el .xpi firmado se instala permanente desde el hub o about:addons.
4. Cada version nueva debe subir el numero en manifest.json.

Sin tienda/firma: Chrome exige modo desarrollador y Firefox/Zen instalacion temporal; no hay forma legitima de saltarlo desde una web.
